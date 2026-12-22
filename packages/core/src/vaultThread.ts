/**
 * @module
 * The core's side of the vault I/O worker: one vault, fenced to its folder. Each method sends
 * one vault message and reads the reply's fields, so the rest of the core works with typed
 * values. The worker is trusted code, but its replies are still read field by field, so a
 * fault there shows up as a clear error rather than a wrong value further on.
 */
import { readHealth, readProblem } from "./vaultHealthRead.ts";
import { installedDataVersions } from "@notorious/plugins";
import { FLOORS, HELD_DOCUMENTS, VaultFloors } from "./vaultFloors.ts";
import { DEVICE_ROWS, type DeviceRowView } from "./vaultDeviceRows.ts";
import {
  ArgumentError,
  type ExpectedError,
  FormatError,
  InvalidOperationError,
} from "@notorious/validation/errors";
import type { TreeEntry } from "@notorious/model";
import {
  BRAND_COLORS_ANSWER,
  type BrandColor,
  IMAGE_ASSET,
  type ImageAsset,
  ProtocolError,
  type RailLayoutSetting,
  REPLAY_ARCHIVE,
  type Retention,
  RETENTION_CHOICES,
  ROW_FILE,
  type RowFile,
  type StylePreset,
  type Template,
  TEMPLATE_FRAGMENT_ANSWER,
  THREAD_MESSAGE,
  THREAD_PAGE,
  THREAD_SUMMARIES,
  THREAD_SUMMARY,
  type ThreadMessageView,
  type ThreadPageView,
  type ThreadRecordView,
  type ThreadSummaryView,
  TREE_CHANGE,
  type TreeChangeView,
  type WorkerChannel,
} from "@notorious/protocol";
import { check, nullable, object, oneOf, ownField, type Schema } from "@notorious/validation";
import type { BoardHistoryCopy } from "./replayService.ts";
import type { AssetMessage } from "./vaultAssetCalls.ts";
import type { RestoreEntry, UnsavedChanges, VaultHealth, VaultProblem } from "@notorious/vault";
import { serveCompactions } from "./compactionHost.ts";
import { ENCRYPT_PROGRESS, STYLE_PRESETS_ANSWER, TEMPLATES_ANSWER } from "./vaultAnswerSchemas.ts";
import { movable } from "./vaultTransfer.ts";
import { VaultAnswerError } from "./vaultAnswerError.ts";

/**
 * Why a vault was not opened: a problem the vault worker names, or `key_unreachable`, which the
 * core names itself when the key store holding an encrypted vault's key cannot be reached.
 */
export type VaultRefusalProblem = VaultProblem | "key_unreachable";

/**
 * A vault folder the worker would not open, with the reason by name.
 */
export class VaultRefusal extends InvalidOperationError {
  readonly problem: VaultRefusalProblem;

  constructor(problem: VaultRefusalProblem, message: string) {
    super({ code: "vault.refused", message: message.slice(0, 500), context: { problem } });
    this.name = "VaultRefusal";
    this.problem = problem;
  }
}

/**
 * A request the worker never answered because it was stopped and started again while it ran
 * (ADR-0032, ADR-0601). Whether it did the work is not known, so the caller may try again.
 */
export class VaultRestarted extends InvalidOperationError {
  constructor(options: { cause?: unknown } = {}) {
    super({
      code: "vault.restarted",
      message: "The vault restarted before it answered. Try again.",
      ...options,
    });
    this.name = "VaultRestarted";
  }
}

/**
 * The failures of a call that the worker's supervisor hears of already (a ProtocolError, or
 * VaultRestarted): a call with a fallback passes these over, so they are logged once.
 */
export const VAULT_WORKER_GONE: readonly ExpectedError[] = [ProtocolError, VaultRestarted];

import { CONTENT_STATE_ANSWER, CONTENT_VERSIONS_ANSWER } from "./contentReadAnswers.ts";
import { VaultSpawn } from "./vaultSpawn.ts";
import { readStart, type VaultStart } from "./vaultStart.ts";
import { holdSignature } from "./settingsRefresh.ts";

/**
 * How long a vault message may take: opening a large vault reads many files.
 */
const VAULT_TIMEOUT_MS = 60_000;

/**
 * What a tree edit answers: the tree, the entry made, and for a new board its document id,
 * the Core API's `TREE_CHANGE`.
 */
export type TreeChange = TreeChangeView;

/**
 * How long a vault keeps every change, as the vault worker answers it.
 */
const RETENTION = oneOf(RETENTION_CHOICES);

/**
 * Reads one of the vault worker's answers through `schema`, throwing an error that names the
 * field at fault and what was being read. The worker is trusted code, so a fault there is a
 * bug, shown as a clear error rather than a wrong value further on.
 */
export function readVaultAnswer<Value>(schema: Schema<Value>, value: unknown, what: string): Value {
  const read = check(schema, value, what);
  if (!read.ok) {
    throw new VaultAnswerError(
      `the vault answered with a malformed ${read.problem.path}: ${read.problem.message}`,
    );
  }
  return read.value;
}

/**
 * Where a vault stands on being encrypted.
 */
export type EncryptionState = "plain" | "converting" | "encrypted";

/**
 * How far sealing a vault's files has got.
 */
export type EncryptProgress = {
  readonly done: number;
  readonly total: number;
  readonly finished: boolean;
};

/**
 * One open vault, in its own fenced worker.
 */
export class VaultThread {
  readonly folder: string;
  readonly manifestId: string;
  /**
   * Where the vault stands on being encrypted, as it was when it opened or was last changed here.
   */
  encryption: EncryptionState;
  /**
   * True when the vault opened half way through being encrypted: the core carries the conversion
   * on with the vault's key (#1484).
   */
  readonly resumable: boolean;
  /**
   * True when a newer Notorious wrote the vault: it is open read-only, nothing in it is written,
   * and the core keeps no crash journal and starts no sync for it (ADR-0408).
   */
  readonly newer: boolean;
  /**
   * The vault's format, as its manifest says, for this device's record of it.
   */
  readonly format: number;
  entries: readonly TreeEntry[];
  /**
   * How long the vault keeps every change, as it was when it opened or was last set here.
   */
  retention: Retention;
  railLayout: RailLayoutSetting;
  /**
   * The vault's brand colors in their order, as they were when it opened or were last changed
   * here (ADR-0182).
   */
  brandColors: readonly BrandColor[];
  /**
   * The vault's templates by name, as they were when it opened or were last changed here (#228).
   */
  templates: readonly Template[];

  /**
   * The vault's style presets by name, as they were when it opened or were last changed here
   * (ADR-0233).
   */
  stylePresets: readonly StylePreset[];
  readonly #channel: WorkerChannel;
  /**
   * Stops serving the compactions the worker asks for, once the worker ends.
   */
  readonly #stopServing: () => void;
  /**
   * True once `kill` stopped the worker, so every request it had not answered, and every one
   * made after, is refused as a restart rather than as a closed channel.
   */
  #killed = false;

  private constructor(
    folder: string,
    manifest: { readonly id: string; readonly format: number },
    tree: VaultStart,
    channel: WorkerChannel,
    stopServing: () => void,
  ) {
    this.#stopServing = stopServing;
    this.folder = folder;
    this.manifestId = manifest.id;
    this.format = manifest.format;
    this.newer = tree.newer;
    this.encryption = tree.encryption;
    this.resumable = tree.resumable;
    this.entries = tree.entries;
    this.retention = tree.retention;
    this.railLayout = tree.railLayout;
    this.brandColors = tree.brandColors;
    this.templates = tree.templates;
    this.stylePresets = tree.stylePresets;
    holdSignature(this, tree.settingsSignature);
    this.#channel = channel;
  }

  /**
   * Starts a vault worker fenced to `folder` as `device` (this device's key, ADR-0404), and opens
   * the vault there, or with `create` makes one. An encrypted vault gets its 32-byte `key` to seal
   * every file but the manifest (#1483); a new vault its `vaultId`, its keys kept first (#1484).
   * A worker begun ahead for the same folder and journal (`spawn`, ADR-0434 §19) is used when given.
   */
  static async start(
    folder: string,
    replica: string,
    device: Uint8Array,
    create: boolean,
    journal: string | null = null,
    key: Uint8Array | null = null,
    vaultId: string | null = null,
    spawn: VaultSpawn = VaultSpawn.begin(folder, journal),
  ): Promise<VaultThread> {
    if (spawn.folder !== folder || spawn.journal !== journal) {
      await spawn.discard();
      throw new ArgumentError({
        code: "worker.setup",
        message: "the vault worker was begun for another folder",
      });
    }
    const thread = await spawn.thread();
    // The vault worker's compactions are asked of the core on this port, which the core serves
    // until the thread ends (ADR-0414 addendum).
    const compactions = new MessageChannel();
    const stopServing = serveCompactions(compactions.port1);
    try {
      const reply = await thread.channel.call(
        // An encrypted vault's key travels in this one message and is kept nowhere in the core.
        {
          type: "vault.start",
          folder,
          replica,
          create,
          journal,
          device,
          // What this device's ledger record reports it runs, so the floors it raises count.
          plugins: installedDataVersions(),
          ...(key === null ? {} : { key }),
          ...(vaultId === null ? {} : { vaultId }),
        },
        [compactions.port2],
        VAULT_TIMEOUT_MS,
      );
      const value = reply["value"];
      const refused = ownField(value, "refused");
      if (refused !== undefined) {
        const message = ownField(refused, "message");
        throw new VaultRefusal(
          readProblem(ownField(refused, "problem")),
          typeof message === "string" ? message : "",
        );
      }
      const id = ownField(ownField(value, "manifest"), "id");
      const format = ownField(ownField(value, "manifest"), "format");
      if (typeof id !== "string" || typeof format !== "number") {
        throw new VaultAnswerError("the vault answered without its manifest");
      }
      return new VaultThread(
        folder,
        { id, format },
        readStart(value),
        thread.channel,
        stopServing,
      );
    } catch (error) {
      stopServing();
      thread.channel.close();
      throw error;
    }
  }

  /**
   * Sends one vault message and resolves with its reply. A request the worker never answered
   * because `kill` stopped it is refused with VaultRestarted, the same once for every request
   * that was waiting, so each caller is told by name and none is left without an answer.
   */
  async #call(
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    transfer: readonly Transferable[],
    timeoutMs: number,
  ): Promise<Readonly<Record<string, unknown>>> {
    if (this.#killed) throw new VaultRestarted();
    try {
      return await this.#channel.call(message, transfer, timeoutMs);
    } catch (error) {
      throw this.#killed && error instanceof ProtocolError && error.reason === "closed"
        ? new VaultRestarted({ cause: error })
        : error;
    }
  }

  /**
   * Sends a `vault.assets.*` message (ADR-0435), the rail layout's or a content document's
   * (`vaultContentCarry.ts`); its caller reads the answer.
   */
  async assetRequest(message: AssetMessage): Promise<unknown> {
    return (await this.#call(message, [], VAULT_TIMEOUT_MS))["value"];
  }

  /**
   * Sends a tree edit and keeps the tree it answers with.
   */
  async #change(message: Record<string, unknown> & { type: string }): Promise<TreeChange> {
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    const change = readVaultAnswer(TREE_CHANGE, reply["value"], "tree change");
    this.entries = change.entries;
    return change;
  }

  createProject(name: string, parent: string | null): Promise<TreeChange> {
    return this.#change({ type: "vault.project.create", name, parent });
  }

  createBoard(name: string, parent: string | null): Promise<TreeChange> {
    return this.#change({ type: "vault.board.create", name, parent });
  }

  rename(entry: string, name: string): Promise<TreeChange> {
    return this.#change({ type: "vault.entry.rename", entry, name });
  }

  /**
   * Starts turning the vault encrypted with `key`, or carries a conversion on, and answers how many
   * files there are to seal (#1484). The key travels in this message alone.
   */
  async beginEncryption(key: Uint8Array): Promise<EncryptProgress> {
    const reply = await this.#call({ type: "vault.encrypt.begin", key }, [], VAULT_TIMEOUT_MS);
    this.encryption = "converting";
    return readVaultAnswer(ENCRYPT_PROGRESS, reply["value"], "encryption progress");
  }

  /**
   * Seals up to `limit` files and answers how far it has got; the vault is encrypted once it
   * answers finished.
   */
  async stepEncryption(limit: number): Promise<EncryptProgress> {
    const reply = await this.#call({ type: "vault.encrypt.step", limit }, [], VAULT_TIMEOUT_MS);
    const progress = readVaultAnswer(ENCRYPT_PROGRESS, reply["value"], "encryption progress");
    if (progress.finished) this.encryption = "encrypted";
    return progress;
  }

  /**
   * The plugin floors that count in the vault's signed ledger (ADR-0408 §1), by plugin, with the
   * plugins whose window is open; the vault worker raises this device's own floors and
   * acknowledges each floor it reads first, the ledger read again when its files changed.
   */
  async floors(): Promise<VaultFloors> {
    const reply = await this.#call({ type: "vault.floors" }, [], VAULT_TIMEOUT_MS);
    return new VaultFloors(readVaultAnswer(FLOORS, reply["value"], "the vault's floors"));
  }

  /**
   * The documents whose chunks wait on this device for a plugin update (#3564).
   */
  async heldDocuments(): Promise<readonly string[]> {
    const reply = await this.#call({ type: "vault.held" }, [], VAULT_TIMEOUT_MS);
    return readVaultAnswer(HELD_DOCUMENTS, reply["value"], "the held documents");
  }

  /**
   * A new port to the vault worker's sync warden (ADR-0444): the vault worker answers on one end,
   * and the other is for a sync worker of this vault, which asks there which removals the vault's
   * rules made. Neither the core nor the host reads what passes on it.
   */
  async wardenPort(): Promise<MessagePort> {
    const channel = new MessageChannel();
    try {
      await this.#call({ type: "vault.sync.warden" }, [channel.port1], VAULT_TIMEOUT_MS);
    } catch (error) {
      channel.port2.close();
      throw error;
    }
    return channel.port2;
  }

  /**
   * The vault's devices as its ledger lists them: admitted, revoked and waiting (ADR-0404 §4).
   */
  async devices(): Promise<DeviceRowView[]> {
    const reply = await this.#call({ type: "vault.device.list" }, [], VAULT_TIMEOUT_MS);
    return readVaultAnswer(DEVICE_ROWS, reply["value"], "the vault's devices");
  }

  /**
   * Whether saves are going through, and the files skipped as damaged.
   */
  async health(): Promise<VaultHealth> {
    const reply = await this.#call({ type: "vault.health" }, [], VAULT_TIMEOUT_MS);
    return readHealth(reply["value"]);
  }

  /**
   * Tries every failing save again now, and answers the health after.
   */
  async retrySaves(): Promise<VaultHealth> {
    const reply = await this.#call({ type: "vault.save.retry" }, [], VAULT_TIMEOUT_MS);
    return readHealth(reply["value"]);
  }

  /**
   * Sets an entry's icon and color.
   */
  setLook(entry: string, icon: string | null, tone: string | null): Promise<TreeChange> {
    return this.#change({ type: "vault.entry.look", entry, icon, tone });
  }

  /**
   * Sets how long the vault keeps every change, and keeps the setting it answers with.
   */
  async setRetention(retention: Retention): Promise<Retention> {
    const reply = await this.#call(
      { type: "vault.retention.set", retention },
      [],
      VAULT_TIMEOUT_MS,
    );
    const answer = readVaultAnswer(object({ retention: RETENTION }), reply["value"], "retention");
    this.retention = answer.retention;
    return answer.retention;
  }

  /**
   * Sends a change of the brand colors and keeps the colors it answers with.
   */
  async #changeBrandColors(
    message: Record<string, unknown> & { type: string },
  ): Promise<readonly BrandColor[]> {
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    const answer = readVaultAnswer(BRAND_COLORS_ANSWER, reply["value"], "brand colors");
    this.brandColors = answer.brandColors;
    return answer.brandColors;
  }

  /**
   * Adds a brand color with id `color`, before the color `before` or last for null.
   */
  addBrandColor(
    color: string,
    name: string,
    hex: string,
    before: string | null,
  ): Promise<readonly BrandColor[]> {
    return this.#changeBrandColors({ type: "vault.brand.color.add", color, name, hex, before });
  }

  /**
   * Renames a brand color.
   */
  renameBrandColor(color: string, name: string): Promise<readonly BrandColor[]> {
    return this.#changeBrandColors({ type: "vault.brand.color.rename", color, name });
  }

  /**
   * Removes a brand color.
   */
  removeBrandColor(color: string): Promise<readonly BrandColor[]> {
    return this.#changeBrandColors({ type: "vault.brand.color.remove", color });
  }

  /**
   * Moves a brand color to just before the color `before`, or last for null.
   */
  reorderBrandColor(color: string, before: string | null): Promise<readonly BrandColor[]> {
    return this.#changeBrandColors({ type: "vault.brand.color.reorder", color, before });
  }

  /**
   * Sends a change of the templates and keeps the templates it answers with.
   */
  async #changeTemplates(
    message: Record<string, unknown> & { type: string },
  ): Promise<readonly Template[]> {
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    const answer = readVaultAnswer(TEMPLATES_ANSWER, reply["value"], "templates");
    this.templates = answer.templates;
    return answer.templates;
  }

  /**
   * Saves template `template`: its fragment as JSON text, its preview picture as PNG bytes or
   * null, and how many blocks it holds (#228).
   */
  addTemplate(
    template: string,
    name: string,
    description: string,
    blocks: number,
    fragment: string,
    preview: Uint8Array | null,
  ): Promise<readonly Template[]> {
    return this.#changeTemplates({
      type: "vault.template.add",
      template,
      name,
      description,
      blocks,
      fragment,
      preview,
    });
  }

  /**
   * Renames a template and, when given, sets its description.
   */
  renameTemplate(
    template: string,
    name: string,
    description: string | null,
  ): Promise<readonly Template[]> {
    return this.#changeTemplates({
      type: "vault.template.rename",
      template,
      name,
      ...(description === null ? {} : { description }),
    });
  }

  /**
   * Removes a template.
   */
  removeTemplate(template: string): Promise<readonly Template[]> {
    return this.#changeTemplates({ type: "vault.template.remove", template });
  }

  /**
   * A template's fragment, as the JSON text it was saved as.
   */
  async readTemplate(template: string): Promise<string> {
    const reply = await this.#call(
      { type: "vault.template.read", template },
      [],
      VAULT_TIMEOUT_MS,
    );
    return readVaultAnswer(TEMPLATE_FRAGMENT_ANSWER, reply["value"], "template").fragment;
  }

  /**
   * Sends a change of the style presets and keeps the presets it answers with.
   */
  async #changeStylePresets(
    message: Record<string, unknown> & { type: string },
  ): Promise<readonly StylePreset[]> {
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    const answer = readVaultAnswer(STYLE_PRESETS_ANSWER, reply["value"], "style presets");
    this.stylePresets = answer.stylePresets;
    return answer.stylePresets;
  }

  /**
   * Saves a style preset with id `preset`: the style a block of `kind` showed.
   */
  saveStylePreset(
    preset: string,
    name: string,
    kind: string,
    style: unknown,
  ): Promise<readonly StylePreset[]> {
    return this.#changeStylePresets({ type: "vault.style.preset.save", preset, name, kind, style });
  }

  /**
   * Renames a style preset.
   */
  renameStylePreset(preset: string, name: string): Promise<readonly StylePreset[]> {
    return this.#changeStylePresets({ type: "vault.style.preset.rename", preset, name });
  }

  /**
   * Removes a style preset.
   */
  removeStylePreset(preset: string): Promise<readonly StylePreset[]> {
    return this.#changeStylePresets({ type: "vault.style.preset.remove", preset });
  }

  /**
   * Stars an entry, or takes its star away.
   */
  setStar(entry: string, starred: boolean): Promise<TreeChange> {
    return this.#change({ type: "vault.entry.star", entry, starred });
  }

  /**
   * Moves an entry into a project, or to the top of the vault with null.
   */
  move(entry: string, parent: string | null): Promise<TreeChange> {
    return this.#change({ type: "vault.entry.move", entry, parent });
  }

  remove(entry: string): Promise<TreeChange> {
    return this.#change({ type: "vault.entry.remove", entry });
  }

  /**
   * Puts removed entries back, the first under `parent` when it still exists.
   */
  restore(entries: readonly RestoreEntry[], parent: string | null): Promise<TreeChange> {
    return this.#change({ type: "vault.entry.restore", entries: [...entries], parent });
  }

  /**
   * Loads a board's state. `changes` then takes each batch of the board's changes to save.
   */
  async loadBoard(board: string, changes: MessagePort): Promise<Uint8Array> {
    const reply = await this.#call(
      { type: "vault.board.load", board },
      [changes],
      VAULT_TIMEOUT_MS,
    );
    const state = ownField(reply["value"], "state");
    if (!(state instanceof Uint8Array)) {
      throw new VaultAnswerError("the vault answered without the board's state");
    }
    return state;
  }

  /**
   * Makes a new content document of `type` at the owning plugin's data version `version`, and
   * registers its asset (#1668): answers the document's id, the asset a block's pointer names. A
   * type no plugin registers is refused by the worker by name, with nothing written.
   */
  async createContent(
    type: string,
    version: number,
    request: { readonly name: string; readonly addedBy: string; readonly project: string | null },
  ): Promise<string> {
    const reply = await this.#call(
      { type: "vault.content.create", contentType: type, version, ...request },
      [],
      VAULT_TIMEOUT_MS,
    );
    const document = ownField(reply["value"], "document");
    if (typeof document !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(document)) {
      throw new VaultAnswerError("the vault answered without the new document's id");
    }
    return document;
  }

  /**
   * Makes a new content document that is a copy by value of the document `source` and registers
   * its asset (#1674): the worker reads the source's own files and writes the copy, so no value
   * crosses a thread. Answers the copy's id, the asset a pasted block's pointer names, and its
   * type. A source the vault does not hold is refused `vault.unknown-content`, one past the
   * copy's limit `limit.exceeded` with its counts, each with nothing written.
   */
  async copyContent(
    source: string,
    request: { readonly name: string; readonly addedBy: string; readonly project: string | null },
  ): Promise<{ readonly asset: string; readonly type: string }> {
    const reply = await this.#call(
      { type: "vault.content.copy", source, ...request },
      [],
      VAULT_TIMEOUT_MS,
    );
    const document = ownField(reply["value"], "document");
    const type = ownField(reply["value"], "type");
    if (typeof document !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(document)) {
      throw new VaultAnswerError("the vault answered without the copy's id");
    }
    if (typeof type !== "string" || type === "") {
      throw new VaultAnswerError("the vault answered without the copy's type");
    }
    return { asset: document, type };
  }

  /**
   * A content document's whole state, read once and kept by nothing (#1675, #1676).
   */
  async readContent(document: string): Promise<Uint8Array> {
    const reply = await this.#call({ type: "vault.content.read", document }, [], VAULT_TIMEOUT_MS);
    return readVaultAnswer(CONTENT_STATE_ANSWER, reply["value"], "content").state;
  }

  /**
   * Each document's saved version name, from its chunk names alone (#1675).
   */
  async contentVersions(documents: readonly string[]): Promise<Map<string, string>> {
    const message = { type: "vault.content.versions", documents: [...documents] };
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    const read = readVaultAnswer(CONTENT_VERSIONS_ANSWER, reply["value"], "versions").versions;
    return new Map(read.map((entry) => [entry.document, entry.version]));
  }

  /**
   * Loads a content document for its content actor (ADR-0436), with the port its changes arrive
   * on: answers its whole state and the version its chunks alone hold. A document the vault does
   * not hold is refused by the worker.
   */
  async loadContent(
    document: string,
    changes: MessagePort,
  ): Promise<{ readonly state: Uint8Array; readonly saved: Uint8Array }> {
    const reply = await this.#call(
      { type: "vault.content.load", document },
      [changes],
      VAULT_TIMEOUT_MS,
    );
    const state = ownField(reply["value"], "state");
    const saved = ownField(reply["value"], "saved");
    if (!(state instanceof Uint8Array) || !(saved instanceof Uint8Array)) {
      throw new VaultAnswerError("the vault answered without the document's state");
    }
    return { state, saved };
  }

  /**
   * A copy of a board's whole history, loaded or not, for a replay: its state, and for a
   * thinned board the archive of its history before the cut. A board the vault does not hold
   * is refused by the worker.
   */
  async boardHistory(board: string): Promise<BoardHistoryCopy> {
    const message = { type: "vault.board.history", board };
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    const state = ownField(reply["value"], "state");
    if (!(state instanceof Uint8Array)) {
      throw new VaultAnswerError("the vault answered without the board's history");
    }
    const archive = readVaultAnswer(REPLAY_ARCHIVE, ownField(reply["value"], "archive"), "archive");
    return { state, archive };
  }

  /**
   * The versions of a board's history that the vault's other devices last wrote as read (their
   * newest seen marks, ADR-0229), one per device; empty with no other device to compare with.
   */
  async boardSync(board: string): Promise<Uint8Array[]> {
    const reply = await this.#call({ type: "vault.board.sync", board }, [], VAULT_TIMEOUT_MS);
    const value = reply["value"];
    if (!Array.isArray(value) || !value.every((entry) => entry instanceof Uint8Array)) {
      throw new VaultAnswerError("the vault answered without the other devices' versions");
    }
    return value;
  }

  /**
   * A board's stamp: a fingerprint of the files that hold its edits (#160, ADR-0280), read
   * without loading the board.
   */
  async boardStamp(board: string): Promise<string> {
    const reply = await this.#call({ type: "vault.board.stamp", board }, [], VAULT_TIMEOUT_MS);
    const value = reply["value"];
    if (typeof value !== "string" || !/^[0-9a-f]{32}$/.test(value)) {
      throw new VaultAnswerError("the vault answered without a board stamp");
    }
    return value;
  }

  /**
   * Stores a picture's original file in the vault once by its content hash (ADR-0117), answering
   * its blob and its size in pixels. The worker reads the file's header first: a file that is no
   * picture Notorious shows, or is past its limits, is refused with the reason.
   */
  async putImage(bytes: Uint8Array): Promise<ImageAsset> {
    const reply = await this.#call(
      { type: "vault.image.put", bytes },
      movable(bytes),
      VAULT_TIMEOUT_MS,
    );
    return readVaultAnswer(IMAGE_ASSET, reply["value"], "image");
  }

  /**
   * A picture's original file by its blob name, checked against the name by the worker.
   */
  async getImage(asset: string): Promise<Uint8Array> {
    return await this.#bytes({ type: "vault.image.get", asset }, "the picture");
  }

  /**
   * Sends a message the worker answers with a file's bytes, refusing any other answer by name.
   */
  async #bytes(
    message: { readonly type: string; readonly asset: string },
    what: string,
  ): Promise<Uint8Array> {
    const bytes = (await this.#call(message, [], VAULT_TIMEOUT_MS))["value"];
    if (!(bytes instanceof Uint8Array)) {
      throw new VaultAnswerError(`the vault answered without ${what}`);
    }
    return bytes;
  }

  /**
   * Stores a file a table's row is given in the vault once by its content hash (#1411), answering
   * it as a row names it. The worker reads its kind again first: a file the vault does not keep is
   * refused with the reason.
   */
  async putFile(bytes: Uint8Array, name: string): Promise<RowFile> {
    const reply = await this.#call(
      { type: "vault.file.put", bytes, name },
      movable(bytes),
      VAULT_TIMEOUT_MS,
    );
    return readVaultAnswer(ROW_FILE, reply["value"], "file");
  }

  /**
   * A row's file by its blob name, checked against the name by the worker.
   */
  async getFile(asset: string): Promise<Uint8Array> {
    return await this.#bytes({ type: "vault.file.get", asset }, "the file");
  }

  /**
   * Saves a board's last changes once the board worker has sent them all, and lets it go.
   */
  async unsaved(): Promise<UnsavedChanges[]> {
    const reply = await this.#call({ type: "vault.unsaved" }, [], VAULT_TIMEOUT_MS);
    const value = reply["value"];
    return (Array.isArray(value) ? value : []).flatMap((item) => {
      const board = ownField(item, "board");
      const update = ownField(item, "update");
      if (!(update instanceof Uint8Array)) return [];
      return board === null || typeof board === "string" ? [{ board, update }] : [];
    });
  }

  /**
   * Saves edits carried from this vault at its old place.
   */
  async merge(change: UnsavedChanges): Promise<void> {
    await this.#call(
      { type: "vault.merge", board: change.board, update: change.update },
      [],
      VAULT_TIMEOUT_MS,
    );
  }

  /**
   * Saves a board's pending changes now; rejects when the save fails (a full disk, say).
   */
  async flushBoard(board: string): Promise<void> {
    await this.#call({ type: "vault.board.flush", board }, [], VAULT_TIMEOUT_MS);
  }

  /**
   * Keeps changes made in threads in the vault's thread index (ADR-0053); the vault saves them
   * after a short pause.
   */
  async recordThreads(records: readonly ThreadRecordView[]): Promise<void> {
    if (records.length === 0) return;
    await this.#call({ type: "vault.threads.record", records }, [], VAULT_TIMEOUT_MS);
  }

  /**
   * The threads of the vault's index that changed `board` (every thread, with null), the
   * latest first, read through their schema.
   */
  async listThreads(board: string | null, limit: number): Promise<readonly ThreadSummaryView[]> {
    const message = { type: "vault.threads.list", board, limit };
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    return readVaultAnswer(THREAD_SUMMARIES, reply["value"], "threads");
  }

  /**
   * One thread as the vault's index holds it, or null when it holds none, read through its
   * schema.
   */
  async getThread(thread: string): Promise<ThreadSummaryView | null> {
    const reply = await this.#call(
      { type: "vault.threads.get", thread },
      [],
      VAULT_TIMEOUT_MS,
    );
    return readVaultAnswer(nullable(THREAD_SUMMARY), reply["value"], "thread");
  }

  /**
   * Records in the vault's index that someone accepted or discarded `thread`'s work at `at`
   * (ADR-0058), and answers the thread as it now stands, read through its schema.
   */
  async decideThread(
    thread: string,
    decision: "accepted" | "discarded",
    at: number,
  ): Promise<ThreadSummaryView> {
    const message = { type: "vault.threads.decide", thread, decision, at };
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    return readVaultAnswer(THREAD_SUMMARY, reply["value"], "thread");
  }

  /**
   * Keeps `message` in thread `thread`'s messages (ADR-0056) and answers it as the vault kept
   * it, cleaned; a message whose id is already kept is answered as it was first kept.
   */
  async postMessage(thread: string, message: ThreadMessageView): Promise<ThreadMessageView> {
    const reply = await this.#call(
      { type: "vault.thread.post", thread, message },
      [],
      VAULT_TIMEOUT_MS,
    );
    return readVaultAnswer(THREAD_MESSAGE, reply["value"], "thread message");
  }

  /**
   * A page of thread `thread`'s messages, oldest first: the latest, or those just before the
   * message `before`.
   */
  async readMessages(
    thread: string,
    before: string | null,
    limit: number,
  ): Promise<ThreadPageView> {
    const message = { type: "vault.thread.read", thread, before, limit };
    const reply = await this.#call(message, [], VAULT_TIMEOUT_MS);
    return readVaultAnswer(THREAD_PAGE, reply["value"], "thread messages");
  }

  /**
   * Ends every port the board's changes arrive on, because its board worker failed (#3900). The
   * request is sent before this returns, so it comes before any load asked for after it.
   */
  async retireBoard(board: string): Promise<void> {
    await this.#call({ type: "vault.board.retire", board }, [], VAULT_TIMEOUT_MS);
  }

  /**
   * Lets a board go once its last changes are saved.
   */
  async unloadBoard(board: string): Promise<void> {
    await this.#call({ type: "vault.board.unload", board }, [], VAULT_TIMEOUT_MS);
  }

  /**
   * Pings the worker; rejects when silent for `timeoutMs` or answering as another role (#1436).
   */
  async ping(timeoutMs: number): Promise<void> {
    const pong = await this.#channel.alive(timeoutMs);
    if (pong !== null && pong.role !== "vault-io") {
      throw new FormatError({
        code: "worker.answered",
        message: `a ${pong.role} worker answered`,
        part: "vault-worker",
        context: { role: pong.role },
      });
    }
  }

  /**
   * What the worker's life says of it, for the supervisor (ADR-0601).
   */
  vitals(): ReturnType<WorkerChannel["vitals"]> {
    return this.#channel.vitals();
  }

  /**
   * Tells `listener` when the worker stops with an error of its own.
   */
  onFailure(listener: () => void): void {
    this.#channel.onFailure(listener);
  }

  /**
   * Stops the worker at once, saving nothing, as a crash would. Its restart and the tests use
   * it.
   */
  kill(): void {
    this.#killed = true;
    this.#stopServing();
    this.#channel.close();
  }

  /**
   * Saves every board's pending changes, then stops the worker.
   */
  async close(): Promise<void> {
    try {
      await this.#call({ type: "vault.close" }, [], VAULT_TIMEOUT_MS);
    } finally {
      this.#stopServing();
      this.#channel.close();
    }
  }
}
