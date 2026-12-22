/**
 * @module
 * The vault's device ledger read whole (ADR-0404 §4, ADR-0408): which devices may write, under
 * which keys and roles, which are revoked and from where, and the floors set for plugins. It is
 * read from the signed record files of `ledgerRecords.ts` alone, by the same rules on every device,
 * so two devices holding the same files reach the same ledger whatever order they arrived in.
 *
 * ```mermaid
 * flowchart TD
 *   MAN["notorious.json: the vault's<br/>first device and its key"] --> OWNERS["admitted: the owner"]
 *   OWNERS -->|"checks the signature of"| DEC["decisions/: admit, revoke,<br/>erase, floor, acknowledge"]
 *   DEC -->|"admit by an owner"| OWNERS
 *   DEV -->|"a device's own signed record<br/>joins it as a member"| OWNERS
 *   DEC -->|"revoke by an owner"| CUT["the device's chunks and decisions<br/>after its cut stop counting"]
 *   CUT -->|"read again without them"| OWNERS
 *   OWNERS -->|"checks"| DEV["devices/: each device's own<br/>name and plugin versions"]
 *   DEV --> FLOOR["a floor counts only when its<br/>signer runs that version"]
 * ```
 *
 * The rules:
 * - The vault's first device, named with its key in `notorious.json`, is an owner and is never
 *   revoked by another device.
 * - A decision counts only when its signature verifies under the key its signer was admitted
 *   with, and its signer holds the role it needs (admit, revoke and erase need an owner).
 * - Decisions are taken in rounds, each in order of signer and number, until a round admits no
 *   one new. A revocation cuts the revoked device's decisions after `lastDecision`, so the whole
 *   ledger is read again without them until no revocation changes; the result does not depend on
 *   the order files were found in.
 * - A device joins by its own record, signed with the key it names, as a member (ADR-0666): whoever
 *   can write in the vault's folder, and in an encrypted vault holds its key, can open and edit it
 *   on another computer. An owner's admission is taken first, so its key and role stand, and a
 *   device an owner revoked never joins again under that id.
 * - A device whose peers' tag an admitted device already has is not admitted (`tag_taken`), so
 *   no two admitted devices' changes can be mistaken for each other's.
 * - Everything refused is named in `problems`, for the vault's health, and changes nothing.
 */
import { writerTag } from "@notorious/model";
import type { VaultStorage } from "@notorious/storage";
import { StorageMissingError } from "@notorious/storage";
import { readPublicKey } from "./deviceKeys.ts";
import { sha256Hex } from "./files.ts";
import { ID_PATTERN } from "./ids.ts";
import {
  type Decision,
  decodeLedgerRecord,
  type DeviceRecord,
  type DeviceRole,
  type ReadRecord,
  readRecordName,
  RecordError,
  type RecordFolder,
  type RecordProblem,
  recordSignedBy,
} from "./ledgerRecords.ts";

/**
 * The most record files the ledger reads from one folder of records; a vault never holds more.
 */
export const MAX_LEDGER_FILES = 100_000;

/**
 * The vault's first device, as its manifest names it.
 */
export interface LedgerRoot {
  readonly vault: string;
  readonly owner: string;
  readonly key: Uint8Array;
}

/**
 * A device the ledger admits.
 */
export interface LedgerDevice {
  readonly replica: string;
  readonly key: Uint8Array;
  readonly role: DeviceRole;
  /**
   * The name its own latest record gives, or null when it has written none.
   */
  readonly name: string | null;
  /**
   * The plugin data versions its own latest record reports.
   */
  readonly plugins: Readonly<Record<string, number>>;
  /**
   * Its cut, once revoked: its last accepted chunk in each document, and its last decision.
   */
  readonly revoked: Revocation | null;
}

/**
 * Where a revocation cuts a device off.
 */
export interface Revocation {
  readonly lastChunks: ReadonlyMap<string, number>;
  readonly lastDecision: number;
}

/**
 * A record the ledger did not take, and why.
 */
export interface LedgerProblem {
  readonly path: string;
  readonly problem: RecordProblem;
}

/**
 * A device that wrote its own record and did not join: another device has its peers' tag.
 */
export interface WaitingDevice {
  readonly replica: string;
  readonly key: Uint8Array;
  readonly name: string;
}

/**
 * A plugin's floor that counts (ADR-0408 §1).
 */
export interface PluginFloor {
  readonly plugin: string;
  readonly version: number;
  readonly signer: string;
}

/**
 * The ledger as read: every admitted device, those waiting, the floors and what was refused.
 */
export class Ledger {
  readonly root: LedgerRoot;
  readonly devices: ReadonlyMap<string, LedgerDevice>;
  readonly waiting: readonly WaitingDevice[];
  readonly floors: ReadonlyMap<string, PluginFloor>;
  readonly decisions: readonly Decision[];
  readonly problems: readonly LedgerProblem[];
  /**
   * Each device's last record number, per folder, so its next record takes the one after.
   */
  readonly last: ReadonlyMap<string, { readonly number: number; readonly hash: string }>;

  constructor(parts: {
    root: LedgerRoot;
    devices: ReadonlyMap<string, LedgerDevice>;
    waiting: readonly WaitingDevice[];
    floors: ReadonlyMap<string, PluginFloor>;
    decisions: readonly Decision[];
    problems: readonly LedgerProblem[];
    last: ReadonlyMap<string, { readonly number: number; readonly hash: string }>;
  }) {
    this.root = parts.root;
    this.devices = parts.devices;
    this.waiting = parts.waiting;
    this.floors = parts.floors;
    this.decisions = parts.decisions;
    this.problems = parts.problems;
    this.last = parts.last;
  }

  /**
   * The admitted device `replica`, revoked or not, or undefined.
   */
  device(replica: string): LedgerDevice | undefined {
    return this.devices.get(replica);
  }

  /**
   * True when `replica` is admitted and not revoked.
   */
  writes(replica: string): boolean {
    const device = this.devices.get(replica);
    return device !== undefined && device.revoked === null;
  }

  /**
   * True when chunk `number` of `replica` in `folder` counts: its device is admitted, and either
   * not revoked or revoked after it.
   */
  acceptsChunk(replica: string, folder: string, number: number): boolean {
    const device = this.devices.get(replica);
    if (device === undefined) return false;
    if (device.revoked === null) return true;
    return number <= (device.revoked.lastChunks.get(folder) ?? 0);
  }

  /**
   * The vault's floor for `plugin`, or 0 when none counts.
   */
  floorOf(plugin: string): number {
    return this.floors.get(plugin)?.version ?? 0;
  }
}

/**
 * One record file found, read and checked for its place, its signature still to check.
 */
type Found<Body> = ReadRecord<Body> & { readonly hash: string };

/**
 * Reads the ledger of the vault whose first device is `root`.
 */
export async function readLedger(storage: VaultStorage, root: LedgerRoot): Promise<Ledger> {
  const problems: LedgerProblem[] = [];
  const last = new Map<string, { number: number; hash: string }>();
  const decisions = await readFolder(storage, "decisions", root.vault, problems, last);
  const records = await readFolder(storage, "devices", root.vault, problems, last);
  const joining = await joiningDevices(onlyDevices(records));
  const decided = await settle(root, onlyDecisions(decisions), joining, problems);
  const devices = await withOwnRecords(decided.devices, onlyDevices(records), problems);
  const waiting = joining.filter((device) => !devices.has(device.replica));
  const floors = readFloors(devices, decided.taken, problems);
  return new Ledger({
    root,
    devices,
    waiting,
    floors,
    decisions: decided.taken.map((found) => found.body),
    problems,
    last,
  });
}

/**
 * Every record in one folder of records, read and placed; files that are not records are named in
 * `problems`. Each device's last number and file hash go into `last`, keyed `<folder>/<replica>`.
 */
async function readFolder(
  storage: VaultStorage,
  folder: RecordFolder,
  vault: string,
  problems: LedgerProblem[],
  last: Map<string, { number: number; hash: string }>,
): Promise<Found<DeviceRecord | Decision>[]> {
  const found: Found<DeviceRecord | Decision>[] = [];
  for (const replica of await listNames(storage, folder, true)) {
    if (!ID_PATTERN.test(replica)) {
      problems.push({ path: `${folder}/${replica}`, problem: "wrong_place" });
      continue;
    }
    const numbers = (await listNames(storage, `${folder}/${replica}`, false))
      .map((name) => readRecordName(folder, name))
      .filter((number) => number !== undefined)
      .sort((left, right) => left - right);
    for (const number of numbers.slice(0, MAX_LEDGER_FILES)) {
      const path = `${folder}/${replica}/${String(number).padStart(6, "0")}.${
        folder === "devices" ? "dev" : "dec"
      }`;
      const read = await readOne(storage, folder, { path, vault, replica, number }, problems);
      if (read === null) continue;
      found.push(read);
      last.set(`${folder}/${replica}`, { number, hash: read.hash });
    }
  }
  return found;
}

/**
 * One record file, or null when it is not one (named in `problems`).
 */
async function readOne(
  storage: VaultStorage,
  folder: RecordFolder,
  place: { path: string; vault: string; replica: string; number: number },
  problems: LedgerProblem[],
): Promise<Found<DeviceRecord | Decision> | null> {
  try {
    const bytes = await storage.read(place.path);
    const record = decodeLedgerRecord(folder, bytes, place);
    return { ...record, hash: await sha256Hex(bytes) };
  } catch (error) {
    if (error instanceof RecordError) {
      problems.push({ path: place.path, problem: error.problem });
      return null;
    }
    if (error instanceof StorageMissingError) return null;
    throw error;
  }
}

/**
 * The names in a folder: its folders, or its files. A folder not there yet holds none.
 */
async function listNames(
  storage: VaultStorage,
  folder: string,
  folders: boolean,
): Promise<string[]> {
  try {
    return (await storage.list(folder))
      .filter((entry) => entry.isFolder === folders)
      .map((entry) => entry.name);
  } catch (error) {
    if (error instanceof StorageMissingError) return [];
    throw error;
  }
}

function onlyDecisions(found: readonly Found<DeviceRecord | Decision>[]): Found<Decision>[] {
  const out: Found<Decision>[] = [];
  for (const record of found) {
    if (record.body.kind !== "device") out.push({ ...record, body: record.body });
  }
  return out;
}

function onlyDevices(found: readonly Found<DeviceRecord | Decision>[]): Found<DeviceRecord>[] {
  const out: Found<DeviceRecord>[] = [];
  for (const record of found) {
    if (record.body.kind === "device") out.push({ ...record, body: record.body });
  }
  return out;
}

/**
 * The devices admitted, and the decisions that count, once the revocations settle. Cuts only grow:
 * a revocation taken in one reading stays, even when a later reading refuses it because its own
 * signer was cut (two owners that revoke each other both end revoked), so the readings end.
 */
async function settle(
  root: LedgerRoot,
  decisions: readonly Found<Decision>[],
  joining: readonly WaitingDevice[],
  problems: LedgerProblem[],
): Promise<{ devices: Map<string, AdmittedDevice>; taken: Found<Decision>[] }> {
  let cuts = new Map<string, Revocation>();
  // At most one new or lower cut per device per reading, so this ends.
  for (let pass = 0; pass <= decisions.length + 1; pass++) {
    const round = await admitAll(root, decisions, joining, cuts);
    const merged = mergeCuts(cuts, round.cuts);
    if (sameCuts(merged, cuts)) {
      problems.push(...round.problems);
      return { devices: round.devices, taken: round.taken };
    }
    cuts = merged;
  }
  throw new RecordError("bad_record", "the ledger's revocations did not settle");
}

/**
 * A device the decisions admitted, before its own records are read.
 */
interface AdmittedDevice {
  readonly replica: string;
  readonly key: Uint8Array;
  readonly role: DeviceRole;
  readonly revoked: Revocation | null;
}

/**
 * The lower cut of the two for each device.
 */
function mergeCuts(
  before: ReadonlyMap<string, Revocation>,
  found: ReadonlyMap<string, Revocation>,
): Map<string, Revocation> {
  const merged = new Map(before);
  for (const [replica, cut] of found) {
    const held = merged.get(replica);
    if (held === undefined || cut.lastDecision < held.lastDecision) merged.set(replica, cut);
  }
  return merged;
}

function sameCuts(
  left: ReadonlyMap<string, Revocation>,
  right: ReadonlyMap<string, Revocation>,
): boolean {
  return left.size === right.size &&
    [...left].every(([key, value]) => right.get(key)?.lastDecision === value.lastDecision);
}

/**
 * What one reading of the decisions builds.
 */
interface Reading {
  readonly devices: Map<string, AdmittedDevice>;
  readonly cuts: Map<string, Revocation>;
  readonly taken: Found<Decision>[];
  readonly problems: LedgerProblem[];
}

/**
 * One reading of the decisions given each revoked device's cut: rounds in order of signer and
 * number until no one new is admitted, then the devices that join by their own record, then the
 * decisions those signed.
 */
async function admitAll(
  root: LedgerRoot,
  decisions: readonly Found<Decision>[],
  joining: readonly WaitingDevice[],
  cuts: ReadonlyMap<string, Revocation>,
): Promise<Reading> {
  // The vault's first device is admitted from its manifest, then the decisions are taken in order.
  const state: Reading = {
    devices: new Map([[root.owner, {
      replica: root.owner,
      key: root.key,
      role: "owner",
      revoked: cuts.get(root.owner) ?? null,
    }]]),
    cuts: new Map(),
    taken: [],
    problems: [],
  };
  const ordered = [...decisions].sort((left, right) =>
    compareText(left.body.replica, right.body.replica) || left.body.number - right.body.number
  );
  const open = new Set(ordered);
  await takeRounds(root, ordered, open, cuts, state);
  // A member may set a floor or acknowledge one, so its decisions are read once it has joined. It
  // can admit no one, so one more reading takes them all.
  joinAll(joining, cuts, state);
  await takeRounds(root, ordered, open, cuts, state);
  for (const found of open) state.problems.push({ path: found.path, problem: "unknown_signer" });
  return state;
}

/**
 * Takes the decisions still `open` whose signers are admitted, in rounds, until no one new is.
 */
async function takeRounds(
  root: LedgerRoot,
  ordered: readonly Found<Decision>[],
  open: Set<Found<Decision>>,
  cuts: ReadonlyMap<string, Revocation>,
  state: Reading,
): Promise<void> {
  for (let progress = true; progress;) {
    progress = false;
    for (const found of ordered) {
      if (!open.has(found) || !state.devices.has(found.body.replica)) continue;
      open.delete(found);
      if (await take(root, found, cuts, state) === "admitted") progress = true;
    }
  }
}

/**
 * Joins every device that wrote its own record and is not admitted yet, as a member, in order of
 * its id so every device reads the same (ADR-0666). One whose peers' tag is taken stays out.
 */
function joinAll(
  joining: readonly WaitingDevice[],
  cuts: ReadonlyMap<string, Revocation>,
  state: Reading,
): void {
  const tags = new Set([...state.devices.keys()].map(writerTag));
  for (const { replica, key } of joining) {
    const tag = writerTag(replica);
    if (state.devices.has(replica) || tags.has(tag)) continue;
    tags.add(tag);
    state.devices.set(replica, {
      replica,
      key,
      role: "member",
      revoked: cuts.get(replica) ?? null,
    });
  }
}

/**
 * Takes one decision whose signer is admitted: checks its cut, signature and role, then applies it.
 */
async function take(
  root: LedgerRoot,
  found: Found<Decision>,
  cuts: ReadonlyMap<string, Revocation>,
  state: Reading,
): Promise<"admitted" | "taken" | "refused"> {
  // Its signer's cut, its signature and its role are checked before it changes anything.
  const body = found.body;
  const signer = state.devices.get(body.replica);
  const refuse = (problem: RecordProblem) => {
    state.problems.push({ path: found.path, problem });
    return "refused" as const;
  };
  if (signer === undefined) return refuse("unknown_signer");
  const cut = cuts.get(body.replica);
  if (cut !== undefined && body.number > cut.lastDecision) return refuse("revoked_signer");
  if (!(await recordSignedBy(found, signer.key))) return refuse("bad_signature");
  const ownerOnly = body.kind === "admit" || body.kind === "revoke" || body.kind === "erase";
  if (ownerOnly && signer.role !== "owner") return refuse("not_allowed");
  if (body.kind === "admit") {
    return admit(body, found, cuts, state) ? "admitted" : refuse("tag_taken");
  }
  if (body.kind === "revoke") {
    if (body.device === root.owner && body.replica !== root.owner) return refuse("not_allowed");
    state.cuts.set(body.device, {
      lastChunks: new Map(Object.entries(body.lastChunks)),
      lastDecision: body.lastDecision,
    });
  }
  state.taken.push(found);
  return "taken";
}

/**
 * Admits the device an admission names, unless it is admitted already (the first admission in
 * order stands) or another admitted device has its peers' tag. Answers false for a taken tag.
 */
function admit(
  body: Extract<Decision, { kind: "admit" }>,
  found: Found<Decision>,
  cuts: ReadonlyMap<string, Revocation>,
  state: Reading,
): boolean {
  const key = readPublicKey(body.key);
  if (key === null || state.devices.has(body.device)) {
    state.taken.push(found);
    return true;
  }
  const tag = writerTag(body.device);
  for (const other of state.devices.keys()) {
    if (writerTag(other) === tag) return false;
  }
  state.devices.set(body.device, {
    replica: body.device,
    key,
    role: body.role,
    revoked: cuts.get(body.device) ?? null,
  });
  state.taken.push(found);
  return true;
}

/**
 * The admitted devices with the name and plugin versions of each one's latest own record that its
 * admitted key signed. A record under another key is named and left out.
 */
async function withOwnRecords(
  admitted: ReadonlyMap<string, AdmittedDevice>,
  records: readonly Found<DeviceRecord>[],
  problems: LedgerProblem[],
): Promise<Map<string, LedgerDevice>> {
  const latest = new Map<string, DeviceRecord>();
  for (const found of records) {
    const device = admitted.get(found.body.replica);
    if (device === undefined) continue;
    if (!(await recordSignedBy(found, device.key))) {
      problems.push({ path: found.path, problem: "bad_signature" });
      continue;
    }
    latest.set(found.body.replica, found.body);
  }
  const devices = new Map<string, LedgerDevice>();
  for (const [replica, device] of admitted) {
    const own = latest.get(replica);
    devices.set(replica, {
      replica,
      key: device.key,
      role: device.role,
      name: own?.name ?? null,
      plugins: own?.plugins ?? {},
      revoked: device.revoked,
    });
  }
  return devices;
}

/**
 * The devices whose own record is signed with the key it names, in order of their ids. The first
 * such record's key is the device's: a later one under another key is not its word.
 */
async function joiningDevices(
  records: readonly Found<DeviceRecord>[],
): Promise<WaitingDevice[]> {
  const joining = new Map<string, WaitingDevice>();
  for (const found of records) {
    const { replica, name } = found.body;
    const known = joining.get(replica);
    const key = known?.key ?? readPublicKey(found.body.key);
    if (key === null || !(await recordSignedBy(found, key))) continue;
    joining.set(replica, { replica, key, name });
  }
  return [...joining.values()].sort((left, right) => compareText(left.replica, right.replica));
}

/**
 * The floors that count, highest per plugin: signed by a device whose own record runs at least
 * that version. A floor no admitted device's record runs (`999`) is named and ignored.
 */
function readFloors(
  devices: ReadonlyMap<string, LedgerDevice>,
  taken: readonly Found<Decision>[],
  problems: LedgerProblem[],
): Map<string, PluginFloor> {
  const floors = new Map<string, PluginFloor>();
  for (const found of taken) {
    const body = found.body;
    if (body.kind !== "floor") continue;
    const signer = devices.get(body.replica);
    const runs = signer === undefined || signer.revoked !== null
      ? 0
      : (Object.hasOwn(signer.plugins, body.plugin) ? signer.plugins[body.plugin] ?? 0 : 0);
    if (runs < body.version) {
      problems.push({ path: found.path, problem: "forged_floor" });
      continue;
    }
    const before = floors.get(body.plugin);
    if (before === undefined || body.version > before.version) {
      floors.set(body.plugin, { plugin: body.plugin, version: body.version, signer: body.replica });
    }
  }
  return floors;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
