/**
 * @module
 * What this device trusts in a vault, and how it signs (ADR-0404 §4): its own device key, the
 * vault's ledger as last read, and the checks every chunk and snapshot passes before it reaches the
 * CRDT. A storage that the vault worker opens for a device carries its trust (`trustOf`), so every
 * document opened over it signs what it writes and checks what it reads; there is no switch in the
 * vault's files that turns the checks off.
 *
 * ```mermaid
 * flowchart LR
 *   FILE["changes/R/000007.chg"] --> SIG{"signed by R's<br/>ledger key?"}
 *   SIG -->|no| REFUSE["refused by code,<br/>the rest opens"]
 *   SIG -->|yes| CUT{"R admitted, and<br/>before any cut?"}
 *   CUT -->|no| REFUSE
 *   CUT -->|yes| PEERS{"every change's peer<br/>carries R's tag?"}
 *   PEERS -->|no| REFUSE
 *   PEERS -->|yes| CRDT["imported"]
 * ```
 */
import {
  type ChangeReach,
  CrdtDocument,
  CrdtError,
  isPeerOf,
  writerTag,
  writerTagText,
} from "@notorious/model";
import { StorageExistsError, StorageMissingError, type VaultStorage } from "@notorious/storage";
import {
  type DeviceKey,
  DeviceKeyError,
  deviceKeyFrom,
  publicKeyText,
  signWith,
  verifyWith,
} from "./deviceKeys.ts";
import {
  type ChunkFile,
  chunkSignedBytes,
  type ChunkSigner,
  equalBytes,
  type FileProblem,
  snapshotSignatureName,
  snapshotSignedBytes,
} from "./files.ts";
import { type Ledger, type LedgerRoot, readLedger } from "./ledger.ts";
import {
  type DecisionFields,
  type DeviceFields,
  type DeviceRole,
  encodeLedgerRecord,
  MAX_RECORD_NUMBER,
  RecordError,
  type RecordFolder,
  recordName,
} from "./ledgerRecords.ts";
import { isReadOnlyStorage } from "./readOnlyStorage.ts";

/**
 * Who this device is in a vault: its replica id, the 32 bytes its key is made from (from the OS key
 * store, `Notorious/device/<vault id>`), the name the ledger shows for it and the plugin data
 * versions it runs.
 */
export interface DeviceIdentity {
  readonly replica: string;
  readonly seed: Uint8Array;
  readonly name?: string;
  readonly plugins?: Readonly<Record<string, number>>;
}

/**
 * What a device that was given no name signs as its name. A device's record must hold a name, and
 * every computer without one signs these same words, so they never tell which device it is.
 */
export const UNNAMED_DEVICE = "This device";

/**
 * The trust each storage the vault worker opened for a device carries.
 */
const TRUSTS = new WeakMap<VaultStorage, VaultTrust>();

/**
 * The trust `storage` carries, or null for a storage opened without a device.
 */
export function trustOf(storage: VaultStorage): VaultTrust | null {
  return TRUSTS.get(storage) ?? null;
}

/**
 * This device's trust in one vault.
 */
export class VaultTrust {
  readonly storage: VaultStorage;
  readonly root: LedgerRoot;
  readonly replica: string;
  readonly key: DeviceKey;
  readonly #identity: DeviceIdentity;
  #ledger: Ledger;
  /**
   * The record files the ledger was last read from, so a refresh with nothing new reads nothing.
   */
  #seen = "";

  private constructor(
    storage: VaultStorage,
    root: LedgerRoot,
    identity: DeviceIdentity,
    key: DeviceKey,
    ledger: Ledger,
  ) {
    this.storage = storage;
    this.root = root;
    this.replica = identity.replica;
    this.#identity = identity;
    this.key = key;
    this.#ledger = ledger;
    TRUSTS.set(storage, this);
  }

  /**
   * The key a new vault's manifest names for its first device, made from `identity`.
   */
  static async ownerKey(identity: DeviceIdentity): Promise<Uint8Array> {
    return (await deviceKeyFrom(identity.seed)).publicKey;
  }

  /**
   * Opens this device's trust in the vault whose first device is `root`. A device new to the vault
   * writes its own record, which joins it as a member (ADR-0666); in a vault this build only reads
   * (a newer format, ADR-0408) it writes not even that.
   */
  static async open(
    storage: VaultStorage,
    root: LedgerRoot,
    identity: DeviceIdentity,
  ): Promise<VaultTrust> {
    const trust = await VaultTrust.start(storage, root, identity);
    await trust.introduce();
    return trust;
  }

  /**
   * The first half of `open`: reads the ledger and makes the trust the storage carries, which signs
   * chunks, and writes nothing. A new vault starts its trust, then writes this device's record
   * (`introduce`) beside its other first files, since the owner the manifest names is admitted
   * without the record (ADR-0502).
   */
  static async start(
    storage: VaultStorage,
    root: LedgerRoot,
    identity: DeviceIdentity,
  ): Promise<VaultTrust> {
    const key = await deviceKeyFrom(identity.seed);
    const ledger = await readLedger(storage, root);
    return new VaultTrust(storage, root, identity, key, ledger);
  }

  /**
   * Writes this device's own record when the ledger has none of its, or when its name or plugin
   * versions changed, and nothing in a vault this build only reads.
   */
  async introduce(): Promise<void> {
    if (!isReadOnlyStorage(this.storage)) await this.#introduce();
  }

  /**
   * The ledger as last read.
   */
  get ledger(): Ledger {
    return this.#ledger;
  }

  /**
   * True when the ledger admits this device under its key, unrevoked: only then does it write.
   */
  get admitted(): boolean {
    const own = this.#ledger.device(this.replica);
    return own !== undefined && own.revoked === null && equalBytes(own.key, this.key.publicKey);
  }

  /**
   * The ledger's role for this device, or null when it is not one of the vault's devices.
   */
  get role(): DeviceRole | null {
    return this.admitted ? this.#ledger.device(this.replica)?.role ?? null : null;
  }

  /**
   * Reads the ledger again when its files changed. Answers whether it was read.
   */
  async refresh(): Promise<boolean> {
    const files = await this.#listing();
    if (files === this.#seen) return false;
    this.#ledger = await readLedger(this.storage, this.root);
    this.#seen = files;
    return true;
  }

  /**
   * Signs a chunk's header for this device. A device the ledger does not admit cannot sign: every
   * other device would refuse what it wrote.
   */
  readonly signChunk: ChunkSigner = async (signed) => {
    if (!this.admitted) {
      throw new DeviceKeyError(
        "this device may not change the vault, so it writes nothing",
      );
    }
    return await signWith(this.key, signed);
  };

  /**
   * Why a chunk read from `changes/<replica>/` of `folder` is refused, or null when it counts,
   * with what its changes reach once the signature let them be read.
   */
  async chunkProblem(
    folder: string,
    replica: string,
    number: number,
    chunk: ChunkFile,
  ): Promise<{ readonly problem: FileProblem | null; readonly reach: ChangeReach | null }> {
    const device = this.#ledger.device(replica);
    if (device === undefined) return { problem: "unknown_signer", reach: null };
    const signed = chunkSignedBytes(folder, chunk.header);
    if (!(await verifyWith(device.key, signed, chunk.signature))) {
      return { problem: "bad_signature", reach: null };
    }
    if (!this.#ledger.acceptsChunk(replica, folder, number)) {
      return { problem: "revoked_signer", reach: null };
    }
    let reach: ChangeReach;
    try {
      reach = CrdtDocument.reachOf(chunk.payload);
    } catch (error) {
      if (!(error instanceof CrdtError)) throw error;
      return { problem: null, reach: null };
    }
    const own = reach.peers.every((peer) => isPeerOf(peer, replica));
    return { problem: own ? null : "foreign_peer", reach };
  }

  /**
   * Writes this device's signature beside a snapshot it wrote or holds. A signature already there
   * is left as it is.
   */
  async signSnapshot(folder: string, snapshotName: string): Promise<void> {
    if (!this.admitted) return;
    const signature = await signWith(this.key, snapshotSignedBytes(folder, snapshotName));
    const path = `${folder}/snapshots/${snapshotSignatureName(snapshotName, this.replica)}`;
    await this.storage.create(path, signature).catch((error: unknown) => {
      if (!(error instanceof StorageExistsError)) throw error;
    });
  }

  /**
   * True when a device the ledger admits, unrevoked, signed the snapshot `snapshotName`, given the
   * signature files beside it by device.
   */
  async snapshotSigned(
    folder: string,
    snapshotName: string,
    signatures: ReadonlyMap<string, Uint8Array>,
  ): Promise<boolean> {
    const signed = snapshotSignedBytes(folder, snapshotName);
    for (const [replica, signature] of signatures) {
      const device = this.#ledger.device(replica);
      if (device === undefined || device.revoked !== null) continue;
      if (await verifyWith(device.key, signed, signature)) return true;
    }
    return false;
  }

  /**
   * Admits a device under `key` with `role`: an owner's signed decision. Refused for a
   * device that is not an owner, and for a device whose peers' tag an admitted device has.
   */
  async admit(replica: string, key: Uint8Array, role: DeviceRole): Promise<string> {
    if (this.role !== "owner") {
      throw new RecordError("not_allowed", "only an owner admits a device");
    }
    const tag = writerTag(replica);
    const taken = [...this.#ledger.devices.keys()].some((other) =>
      other !== replica && writerTag(other) === tag
    );
    if (taken) throw new RecordError("tag_taken", "another device of this vault has its tag");
    return await this.decide({ kind: "admit", device: replica, key: publicKeyText(key), role });
  }

  /**
   * Revokes a device, naming its last chunk in each document this device accepted and its last
   * decision: an owner's signed decision.
   */
  async revoke(replica: string, lastChunks: Readonly<Record<string, number>>): Promise<string> {
    if (this.role !== "owner") {
      throw new RecordError("not_allowed", "only an owner revokes a device");
    }
    const lastDecision = this.#ledger.last.get(`decisions/${replica}`)?.number ?? 0;
    return await this.decide({ kind: "revoke", device: replica, lastChunks, lastDecision });
  }

  /**
   * Writes a signed decision as this device's next, then reads the ledger again. Answers its path.
   * The file is written whole or not at all, so quitting partway leaves the ledger as it was.
   */
  async decide(fields: DecisionFields): Promise<string> {
    if (!this.admitted) throw new RecordError("not_allowed", "this device is not admitted");
    const path = await this.#write("decisions", fields);
    await this.refresh();
    return path;
  }

  /**
   * Writes this device's own record when the ledger has none of its, or when its name or plugin
   * versions changed, which joins it to the vault, and lets its floors count.
   */
  async #introduce(): Promise<void> {
    const own = this.#ledger.device(this.replica);
    const waiting = this.#ledger.waiting.some((device) => device.replica === this.replica);
    const plugins = this.#identity.plugins ?? {};
    const name = this.#identity.name ?? UNNAMED_DEVICE;
    const fresh = own === undefined
      ? !waiting
      : own.name !== name || !samePlugins(own.plugins, plugins);
    if (!fresh) return;
    const role: DeviceRole = own?.role ?? "member";
    const fields: DeviceFields = {
      kind: "device",
      key: publicKeyText(this.key.publicKey),
      peers: writerTagText(this.replica),
      role,
      name,
      plugins,
    };
    await this.#write("devices", fields);
    this.#ledger = await readLedger(this.storage, this.root);
  }

  /**
   * Writes the next record of this device's folder of `folder`.
   */
  async #write(folder: RecordFolder, fields: DeviceFields | DecisionFields): Promise<string> {
    const last = this.#ledger.last.get(`${folder}/${this.replica}`);
    const number = (last?.number ?? 0) + 1;
    if (number > MAX_RECORD_NUMBER) {
      throw new RecordError("bad_record", "the device's folder is full");
    }
    const head = {
      vault: this.root.vault,
      replica: this.replica,
      number,
      follows: last?.hash ?? null,
    };
    const body = { ...fields, ...head };
    const path = `${folder}/${this.replica}/${recordName(folder, number)}`;
    await this.storage.create(path, await encodeLedgerRecord(folder, body, this.key));
    return path;
  }

  /**
   * The names of every record file, as one text, to tell whether the ledger changed.
   */
  async #listing(): Promise<string> {
    const names: string[] = [];
    for (const folder of ["devices", "decisions"]) {
      for (const replica of await safeList(this.storage, folder, true)) {
        for (const name of await safeList(this.storage, `${folder}/${replica}`, false)) {
          names.push(`${folder}/${replica}/${name}`);
        }
      }
    }
    return names.sort().join("\n");
  }
}

/**
 * A folder's folders or files, none when it is not there.
 */
async function safeList(
  storage: VaultStorage,
  folder: string,
  folders: boolean,
): Promise<string[]> {
  return (await storage.list(folder).catch((error: unknown) => {
    if (error instanceof StorageMissingError) return [];
    throw error;
  })).filter((entry) => entry.isFolder === folders).map((entry) => entry.name);
}

function samePlugins(
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && right[key] === left[key]);
}
