/**
 * @module
 * The vault I/O worker's messages from the core, read field by field before anything acts on
 * them, and run against the open vault. Every request is answered with
 * `{ type: "vault.reply", id, value }`, or an error reply naming what was wrong.
 *
 * | Message | Fields | Answer |
 * | --- | --- | --- |
 * | `vault.start` | `folder`, `replica`, `create`, `journal`, `key` (an encrypted vault's 32 bytes), `vaultId` (the id a new vault is given, so its key can be kept first) | the manifest, whether the vault is `encryption` plain, converting or encrypted and `resumable`, whether a newer Notorious wrote it (`newer`, open read-only), the tree, the retention, the brand colors and the style presets |
 * | `vault.project.create` | `name`, `parent` | the tree, and the new entry |
 * | `vault.board.create` | `name`, `parent` | the tree, the new entry and its board |
 * | `vault.entry.rename` | `entry`, `name` | the tree |
 * | `vault.entry.look` | `entry`, `icon`, `tone` | the tree |
 * | `vault.entry.star` | `entry`, `starred` | the tree |
 * | `vault.entry.move` | `entry`, `parent` | the tree |
 * | `vault.retention.set` | `retention` (7d, 30d, 90d or forever) | the retention as it now is |
 * | `vault.rail.layout.set`, `vault.brand.color.add`, `.rename`, `.remove`, `.reorder` | see `settingMessages.ts` | the setting as it now is |
 * | `vault.template.add` | `template` (its id), `name`, `description`, `blocks`, `fragment` (JSON text), `preview` (PNG bytes, or null) | the templates as they now are |
 * | `vault.template.rename` | `template`, `name`, `description` (or left out) | the templates as they now are |
 * | `vault.template.remove` | `template` | the templates as they now are |
 * | `vault.template.read` | `template` | its fragment, as the JSON text it was saved as |
 * | `vault.style.preset.save` | `preset` (its id), `name`, `kind`, `style` | the style presets as they now are |
 * | `vault.style.preset.rename` | `preset`, `name` | the style presets as they now are |
 * | `vault.style.preset.remove` | `preset` | the style presets as they now are |
 * | `vault.encrypt.begin` | `key` (32 bytes) | how many files there are to seal, once the staged manifest is written (#1484) |
 * | `vault.encrypt.step` | `limit` (files at most) | how far sealing has got: files done, files in all, and whether the manifest is swapped in |
 * | `vault.health` | nothing | whether saves go through, and the files skipped as damaged |
 * | `vault.settings` | nothing | the tree's settings as they are now, after another device may have changed them (#2290) |
 * | `vault.device.list` | nothing | the vault's devices: admitted, revoked and waiting (ADR-0404) |
 * | `vault.floors` | nothing | the plugin floors that count in the ledger, as `{ plugin, version, window }`, after this device raised its own and acknowledged each (ADR-0408) |
 * | `vault.held` | nothing | the ids of the documents with chunks held back on this device, sorted, at most 1,000 (#3564) |
 * | `vault.device.admit` | `device` (a waiting device's replica), `role` (owner or member) | the devices as they now are |
 * | `vault.device.revoke` | `device` (an admitted device's replica) | the devices as they now are |
 * | `vault.save.retry` | nothing | the health, after trying every failing save again |
 * | `vault.unsaved` | nothing | every edit not yet saved, per board (the tree as null) |
 * | `vault.merge` | `board` (or null), `update` | null, once the edits are saved here |
 * | `vault.entry.remove` | `entry` | the tree |
 * | `vault.entry.restore` | `entries`, `parent` | the tree |
 * | `vault.board.load` | `board`, and a port | the board's state; the port then takes its changes, answering `{ kept: n }` as each batch reaches the crash journal and `{ saved: n }` as a chunk holds it |
 * | `vault.board.retire` | `board` | null, once every port the board's changes arrive on is closed: its board worker failed, so a batch it sent that arrives later is never taken in and a load asked for after reads what the vault keeps (ADR-0032, #3900) |
 * | `vault.board.flush` | `board` | null, once its changes are on disk |
 * | `vault.board.sync` | `board` | the document version in each other device's newest mark, a list of bytes (#943) |
 * | `vault.board.stamp` | `board` | a fingerprint of the files that hold the board's edits, read without loading the board (#160) |
 * | `vault.board.history` | `board` | a copy of the board's whole history, for a replay, with a thinned board's archive; a loaded board's holds every batch its board worker sent before the request (`boardFence.ts`) |
 * | `vault.board.unload` | `board` | null, once its last changes (up to the end marker, or what came in within 5 s; later ones are saved as they arrive) are saved |
 * | `vault.threads.record` | `records` (1 to 1,000 changes made in threads) | null, once kept; saved after a short pause |
 * | `vault.threads.list` | `board` (or null for every board), `limit` | the threads, latest first |
 * | `vault.threads.get` | `thread` | the thread as the index holds it, or null |
 * | `vault.threads.decide` | `thread`, `decision` (accepted or discarded), `at` | the thread as it now stands; saved after a short pause |
 * | `vault.thread.post` | `thread` (a vault id), `message` | the message as kept; saved after a short pause |
 * | `vault.thread.read` | `thread`, `before` (a message id, or null), `limit` | a page of messages, oldest first |
 * | `vault.image.put` | `bytes` (a picture file, at most 30 MB) | its blob and size in pixels, once stored |
 * | `vault.image.get` | `asset` (an image's blob name) | the picture file's bytes, checked against its name |
 * | `vault.close` | none | null, once the thread index and every board are saved |
 */
import { attachVerdictsIn } from "./snapshotVerdictFile.ts";
import { InvalidOperationError } from "@notorious/validation/errors";
import {
  boolean,
  bytes,
  check,
  dictionary,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  ownField,
  refine,
  text,
  unknownValue,
  variant,
} from "@notorious/validation";
import {
  BLOCK_STYLE,
  errorReply,
  IMAGE_ASSET_PATTERN,
  MAX_ROW_FILE_BYTES,
  MAX_TEMPLATE_FRAGMENT,
  MAX_THREAD_PAGE,
  MAX_THREAD_RECORDS,
  MAX_THREAD_SUMMARIES,
  RETENTION_CHOICES,
  ROW_FILE_ASSET_PATTERN,
  ROW_FILE_GIVEN_NAME,
  STYLE_PRESET_ID,
  STYLE_PRESET_KIND,
  STYLE_PRESET_NAME,
  TEMPLATE_DESCRIPTION,
  TEMPLATE_ID,
  TEMPLATE_NAME,
  THREAD_ID_PATTERN,
  THREAD_MESSAGE,
  THREAD_RECORD,
} from "@notorious/protocol";
import { BoardFence, FENCE_WAIT_MS } from "./boardFence.ts";
import { contentRequest } from "./contentPort.ts";
import { CONTENT_MESSAGE_TYPES, CONTENT_MESSAGES, isContentMessage } from "./contentMessages.ts";
import { DocumentError } from "./document.ts";
import { ID_PATTERN } from "./ids.ts";
import type { RestoreEntry } from "./boards.ts";
import { SETTING_MESSAGES } from "./settingMessages.ts";
import {
  isRecipeMessage,
  RECIPE_EDIT_TYPES,
  RECIPE_MESSAGE_TYPES,
  RECIPE_MESSAGES,
  recipeRequest,
} from "./recipeMessages.ts";
import { VaultService } from "./vaultService.ts";
import { VaultError } from "./vault.ts";
import { rebuildOverPort } from "./compactionRemote.ts";
import { healthWithSettings, settingsOf, settingsSignature } from "./settingsSignature.ts";
import { heldDocumentsOf } from "./heldDocuments.ts";
import { END_WAIT_MS, load, retire, unload } from "./boardPort.ts";
import { SchemaError, ThreadIndexError, ThreadMessagesError, TreeError } from "@notorious/model";
import { MAX_IMAGE_FILE } from "@notorious/model/blocks";

/**
 * What the worker answers a request with.
 */
export type VaultReply =
  | { readonly type: "vault.reply"; readonly id: number; readonly value: unknown }
  | ReturnType<typeof errorReply>;

/**
 * Where an answer goes.
 */
export type Post = (reply: VaultReply) => void;

/**
 * The longest folder path the worker takes.
 */
const MAX_FOLDER = 4_096;

/**
 * The most bytes one `vault.merge` carries: every edit not yet saved in a vault's old place.
 */
const MAX_MERGE_BYTES = 1024 * 1024 * 1024;

/**
 * The most entries one restore puts back.
 */
export const MAX_RESTORE_ENTRIES = 5_000;

/**
 * Loro's form of a tree entry id: a counter and a peer, `12@345`.
 */
const TREE_ID_PATTERN = /^\d{1,10}@\d{1,20}$/;

/**
 * A request id: a whole number from 0 to 2^53 - 1, chosen by the core.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * An id of an entry in the vault's tree.
 */
const TREE_ID = refine(
  text({ max: 32 }),
  (id) => TREE_ID_PATTERN.test(id),
  "must be a tree entry id",
);

/**
 * A parent in the tree: an entry id, or null for the top.
 */
const PARENT = nullable(TREE_ID);

/**
 * A board's document id, or a replica's id: the vault's 26-character ids.
 */
const VAULT_ID = refine(
  text({ max: 26 }),
  (id) => ID_PATTERN.test(id),
  "must be a 26-character id",
);

/**
 * A name; the tree cleans and checks it further.
 */
const NAME = text({ max: 1_000 });

/**
 * An icon or a tone: short text, or null for the default. The tree checks its form.
 */
const LOOK_PART = nullable(text({ max: 64 }));

/**
 * A folder path on this machine.
 */
const PATH = text({ max: MAX_FOLDER, min: 1 });

/**
 * The fields every entry of a restore carries, whatever its kind. A removal kept before icons
 * existed has no look, and one kept before stars existed has no star.
 */
const RESTORED_FIELDS = {
  key: TREE_ID,
  name: NAME,
  parent: PARENT,
  icon: optional(LOOK_PART),
  tone: optional(LOOK_PART),
  starred: optional(literal(true)),
} as const;

/**
 * One entry of a restore: a project, whose document id is not read, or a board with its own.
 * An entry with a look carries both its icon and its tone.
 */
const RESTORED_ENTRY = refine(
  variant("kind", [
    object({ kind: literal("project"), documentId: unknownValue(), ...RESTORED_FIELDS }),
    object({ kind: literal("board"), documentId: VAULT_ID, ...RESTORED_FIELDS }),
  ]),
  (entry) => (entry.icon === undefined) === (entry.tone === undefined),
  "must give both an icon and a tone, or neither",
);

/**
 * True when every entry's parent is the top or an entry that comes before it.
 */
export function parentsComeFirst(
  entries: readonly { readonly key: string; readonly parent: string | null }[],
): boolean {
  const keys = new Set<string>();
  for (const entry of entries) {
    if (entry.parent !== null && !keys.has(entry.parent)) return false;
    keys.add(entry.key);
  }
  return true;
}

/**
 * The entries of a restore, each parent before its children so the tree is rebuilt in order.
 */
const RESTORED_ENTRIES = refine(
  list(RESTORED_ENTRY, { max: MAX_RESTORE_ENTRIES, min: 1 }),
  parentsComeFirst,
  "must list each parent before its entries",
);

/**
 * Every message the worker takes, told apart by its `type`.
 */
const VAULT_MESSAGE = variant("type", [
  object({
    type: literal("vault.start"),
    id: REQUEST_ID,
    folder: PATH,
    replica: VAULT_ID,
    create: boolean(),
    journal: nullable(PATH),
    // The vault's 32-byte key, given only for an encrypted vault; it is never answered or logged.
    key: optional(nullable(bytes({ min: 32, max: 32 }))),
    // The id a new vault is given, made by the core so the key can be kept before any file exists.
    vaultId: optional(nullable(VAULT_ID)),
    // The 32 bytes this device's key for the vault is made from, from the OS key store (ADR-0404
    // section 4); it is never answered or logged.
    device: bytes({ min: 32, max: 32 }),
    // The name the vault's ledger shows for this device.
    deviceName: optional(text({ max: 100 })),
    // The data version this build runs of each plugin, which this device's ledger record reports.
    plugins: optional(dictionary(number({ min: 1, max: 1_000_000, whole: true }), {
      max: 200,
      names: /^[a-z][A-Za-z]{0,39}$/,
    })),
  }),
  object({ type: literal("vault.project.create"), id: REQUEST_ID, name: NAME, parent: PARENT }),
  object({ type: literal("vault.board.create"), id: REQUEST_ID, name: NAME, parent: TREE_ID }),
  object({ type: literal("vault.entry.rename"), id: REQUEST_ID, entry: TREE_ID, name: NAME }),
  object({
    type: literal("vault.entry.look"),
    id: REQUEST_ID,
    entry: TREE_ID,
    icon: LOOK_PART,
    tone: LOOK_PART,
  }),
  object({ type: literal("vault.entry.star"), id: REQUEST_ID, entry: TREE_ID, starred: boolean() }),
  object({ type: literal("vault.entry.move"), id: REQUEST_ID, entry: TREE_ID, parent: PARENT }),
  object({
    type: literal("vault.retention.set"),
    id: REQUEST_ID,
    retention: oneOf(RETENTION_CHOICES),
  }),
  ...SETTING_MESSAGES,
  object({
    type: literal("vault.style.preset.save"),
    id: REQUEST_ID,
    preset: STYLE_PRESET_ID,
    name: STYLE_PRESET_NAME,
    kind: STYLE_PRESET_KIND,
    style: BLOCK_STYLE,
  }),
  object({
    type: literal("vault.style.preset.rename"),
    id: REQUEST_ID,
    preset: STYLE_PRESET_ID,
    name: STYLE_PRESET_NAME,
  }),
  object({ type: literal("vault.style.preset.remove"), id: REQUEST_ID, preset: STYLE_PRESET_ID }),
  object({
    type: literal("vault.template.add"),
    id: REQUEST_ID,
    template: TEMPLATE_ID,
    name: TEMPLATE_NAME,
    description: TEMPLATE_DESCRIPTION,
    blocks: number({ min: 1, max: 1e6, whole: true }),
    fragment: text({ max: MAX_TEMPLATE_FRAGMENT }),
    preview: nullable(bytes({ max: MAX_IMAGE_FILE })),
  }),
  object({
    type: literal("vault.template.rename"),
    id: REQUEST_ID,
    template: TEMPLATE_ID,
    name: TEMPLATE_NAME,
    description: optional(TEMPLATE_DESCRIPTION),
  }),
  object({ type: literal("vault.template.remove"), id: REQUEST_ID, template: TEMPLATE_ID }),
  object({ type: literal("vault.template.read"), id: REQUEST_ID, template: TEMPLATE_ID }),
  object({ type: literal("vault.entry.remove"), id: REQUEST_ID, entry: TREE_ID }),
  object({
    type: literal("vault.entry.restore"),
    id: REQUEST_ID,
    entries: RESTORED_ENTRIES,
    parent: PARENT,
  }),
  object({ type: literal("vault.board.load"), id: REQUEST_ID, board: VAULT_ID }),
  object({ type: literal("vault.board.retire"), id: REQUEST_ID, board: VAULT_ID }),
  object({ type: literal("vault.board.flush"), id: REQUEST_ID, board: VAULT_ID }),
  object({ type: literal("vault.board.history"), id: REQUEST_ID, board: VAULT_ID }),
  object({ type: literal("vault.board.sync"), id: REQUEST_ID, board: VAULT_ID }),
  object({ type: literal("vault.board.stamp"), id: REQUEST_ID, board: VAULT_ID }),
  object({ type: literal("vault.board.unload"), id: REQUEST_ID, board: VAULT_ID }),
  ...CONTENT_MESSAGES,
  ...RECIPE_MESSAGES,
  // Turning a vault encrypted (#1484, ADR-0340): the key travels in this message alone, and is
  // never answered or logged.
  object({
    type: literal("vault.encrypt.begin"),
    id: REQUEST_ID,
    key: bytes({ min: 32, max: 32 }),
  }),
  object({
    type: literal("vault.encrypt.step"),
    id: REQUEST_ID,
    limit: number({ min: 1, max: 1_000, whole: true }),
  }),
  object({ type: literal("vault.health"), id: REQUEST_ID }),
  object({ type: literal("vault.settings"), id: REQUEST_ID }),
  object({ type: literal("vault.device.list"), id: REQUEST_ID }),
  object({ type: literal("vault.floors"), id: REQUEST_ID }),
  object({ type: literal("vault.held"), id: REQUEST_ID }),
  object({
    type: literal("vault.device.admit"),
    id: REQUEST_ID,
    device: VAULT_ID,
    role: oneOf(["owner", "member"]),
  }),
  object({ type: literal("vault.device.revoke"), id: REQUEST_ID, device: VAULT_ID }),
  object({ type: literal("vault.save.retry"), id: REQUEST_ID }),
  object({ type: literal("vault.unsaved"), id: REQUEST_ID }),
  object({
    type: literal("vault.merge"),
    id: REQUEST_ID,
    board: nullable(VAULT_ID),
    update: bytes({ max: MAX_MERGE_BYTES }),
  }),
  object({
    type: literal("vault.threads.record"),
    id: REQUEST_ID,
    records: list(THREAD_RECORD, { max: MAX_THREAD_RECORDS, min: 1 }),
  }),
  object({
    type: literal("vault.threads.list"),
    id: REQUEST_ID,
    board: nullable(VAULT_ID),
    limit: number({ min: 1, max: MAX_THREAD_SUMMARIES, whole: true }),
  }),
  object({
    type: literal("vault.threads.get"),
    id: REQUEST_ID,
    thread: text({ max: 64, pattern: THREAD_ID_PATTERN }),
  }),
  object({
    type: literal("vault.threads.decide"),
    id: REQUEST_ID,
    thread: text({ max: 64, pattern: THREAD_ID_PATTERN }),
    decision: oneOf(["accepted", "discarded"]),
    at: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  }),
  object({
    type: literal("vault.thread.post"),
    id: REQUEST_ID,
    thread: VAULT_ID,
    message: THREAD_MESSAGE,
  }),
  object({
    type: literal("vault.thread.read"),
    id: REQUEST_ID,
    thread: VAULT_ID,
    before: nullable(VAULT_ID),
    limit: number({ min: 1, max: MAX_THREAD_PAGE, whole: true }),
  }),
  object({
    type: literal("vault.image.put"),
    id: REQUEST_ID,
    bytes: bytes({ max: MAX_IMAGE_FILE }),
  }),
  object({
    type: literal("vault.image.get"),
    id: REQUEST_ID,
    asset: text({ max: 69, pattern: IMAGE_ASSET_PATTERN }),
  }),
  object({
    type: literal("vault.file.put"),
    id: REQUEST_ID,
    bytes: bytes({ max: MAX_ROW_FILE_BYTES }),
    name: ROW_FILE_GIVEN_NAME,
  }),
  object({
    type: literal("vault.file.get"),
    id: REQUEST_ID,
    asset: text({ max: 69, pattern: ROW_FILE_ASSET_PATTERN }),
  }),
  object({ type: literal("vault.close"), id: REQUEST_ID }),
]);

/**
 * A message the worker takes, read.
 */
export type VaultMessage = Infer<typeof VAULT_MESSAGE>;

/**
 * The message types the worker takes.
 */
export const VAULT_MESSAGES: ReadonlySet<string> = new Set([
  "vault.start",
  "vault.project.create",
  "vault.board.create",
  "vault.entry.rename",
  "vault.entry.look",
  "vault.entry.star",
  "vault.entry.move",
  "vault.retention.set",
  "vault.rail.layout.set",
  "vault.brand.color.add",
  "vault.brand.color.rename",
  "vault.brand.color.remove",
  "vault.brand.color.reorder",
  "vault.template.add",
  "vault.template.rename",
  "vault.template.remove",
  "vault.template.read",
  "vault.style.preset.save",
  "vault.style.preset.rename",
  "vault.style.preset.remove",
  "vault.entry.remove",
  "vault.entry.restore",
  "vault.board.load",
  "vault.board.retire",
  "vault.board.flush",
  "vault.board.history",
  "vault.board.sync",
  "vault.board.stamp",
  "vault.board.unload",
  ...CONTENT_MESSAGE_TYPES,
  ...RECIPE_MESSAGE_TYPES,
  "vault.encrypt.begin",
  "vault.encrypt.step",
  "vault.health",
  "vault.settings",
  "vault.device.list",
  "vault.floors",
  "vault.held",
  "vault.device.admit",
  "vault.device.revoke",
  "vault.save.retry",
  "vault.unsaved",
  "vault.merge",
  "vault.threads.record",
  "vault.threads.list",
  "vault.threads.get",
  "vault.threads.decide",
  "vault.thread.post",
  "vault.thread.read",
  "vault.image.put",
  "vault.image.get",
  "vault.file.put",
  "vault.file.get",
  "vault.close",
]);

/**
 * A message type the worker takes.
 */
const MESSAGE_TYPE = oneOf([...VAULT_MESSAGES]);

/**
 * The entries of a restore as the vault takes them: a project keeps no document id.
 */
function restoreEntries(entries: readonly Infer<typeof RESTORED_ENTRY>[]): RestoreEntry[] {
  return entries.map((entry) => ({
    ...entry,
    documentId: entry.kind === "board" ? entry.documentId : null,
  }));
}

/**
 * The worker's state: the vault, once started.
 */
export class VaultWorkerState {
  service: VaultService | null = null;
  /**
   * For each loaded board, settles once the board worker has sent its last changes.
   */
  readonly ends = new Map<string, Promise<void>>();
  /**
   * For each loaded board, the fence on its port that a history copy waits on.
   */
  readonly fences = new Map<string, BoardFence>();
  /**
   * For each loaded board, how to retire each port its changes still arrive on (boardPort.ts
   * `load`): a load that retires ends every one of them.
   */
  readonly retirements = new Map<string, Set<() => void>>();
  /**
   * How long unloading a board waits for the board worker's end marker before it saves what
   * has come in and leaves the board loaded until the marker arrives.
   */
  endWaitMs = END_WAIT_MS;
  /**
   * How long a history copy of a loaded board waits for its board worker's fence answer.
   */
  fenceWaitMs = FENCE_WAIT_MS;

  /**
   * The open vault, or a thrown error when none is started.
   */
  vault(): VaultService {
    if (this.service === null) {
      throw new InvalidOperationError({ message: "no vault is open; start one first" });
    }
    return this.service;
  }
}

/**
 * A message of one type.
 */
type MessageOf<Type extends VaultMessage["type"]> = Extract<VaultMessage, { type: Type }>;

/**
 * Starts the vault named in a `vault.start`.
 */
async function start(
  state: VaultWorkerState,
  message: MessageOf<"vault.start">,
  ports: readonly MessagePort[],
): Promise<unknown> {
  // The vault open before is closed first, then this one opens as this device.
  await state.service?.close();
  state.service = null;
  try {
    state.service = await VaultService.start(
      message.folder,
      message.replica,
      message.create,
      message.journal,
      message.key ?? null,
      message.vaultId ?? null,
      {
        replica: message.replica,
        seed: message.device,
        ...(message.deviceName === undefined ? {} : { name: message.deviceName }),
        ...(message.plugins === undefined ? {} : { plugins: message.plugins }),
      },
    );
    // The verdicts on other devices' snapshots are kept beside the journals, never in the vault.
    attachVerdictsIn(state.service.storage, message.journal);
  } catch (error) {
    // A vault that cannot be opened says why by name, so the app can show that vault's state.
    if (error instanceof VaultError) {
      return { refused: { problem: error.problem, message: error.message } };
    }
    throw error;
  }
  // The core starts the compaction worker, since this worker's fence cannot (ADR-0414 addendum):
  // a compaction is asked of it over the port it handed over with this message, when it did.
  const asked = ports[0];
  if (asked !== undefined) state.service.compaction.rebuild = rebuildOverPort(asked);
  return {
    manifest: state.service.manifest,
    encryption: state.service.encryptionState(),
    resumable: state.service.resumable,
    newer: state.service.newer,
    ...settingsOf(state.service),
    settingsSignature: settingsSignature(state.service),
  };
}
/**
 * The requests that change the vault tree (ADR-0308): refused, before they change anything, while
 * another device has updated the tree past what this build reads.
 */
const TREE_EDITS: ReadonlySet<string> = new Set([
  "vault.project.create",
  "vault.board.create",
  "vault.entry.rename",
  "vault.entry.look",
  "vault.entry.star",
  "vault.entry.move",
  "vault.entry.remove",
  "vault.entry.restore",
  "vault.retention.set",
  "vault.rail.layout.set",
  "vault.brand.color.add",
  "vault.brand.color.rename",
  "vault.brand.color.remove",
  "vault.brand.color.reorder",
  "vault.template.add",
  "vault.template.rename",
  "vault.template.remove",
  "vault.style.preset.save",
  "vault.style.preset.rename",
  "vault.style.preset.remove",
  ...RECIPE_EDIT_TYPES,
]);

/**
 * True when `message` changes the vault tree: an edit above, or carried edits of the tree.
 */
function editsTree(message: VaultMessage): boolean {
  return TREE_EDITS.has(message.type) ||
    (message.type === "vault.merge" && message.board === null);
}

/**
 * Runs one request after the check that a tree edit needs: a tree another device updated past
 * this build is not edited, and the edit is refused by name before it changes anything.
 */
async function guarded(
  state: VaultWorkerState,
  message: VaultMessage,
  ports: readonly MessagePort[],
): Promise<unknown> {
  if (editsTree(message)) await state.vault().assertTreeWritable();
  return await run(state, message, ports);
}

/**
 * Runs one request and answers what it produced.
 */
async function run(
  state: VaultWorkerState,
  message: VaultMessage,
  ports: readonly MessagePort[],
): Promise<unknown> {
  if (isContentMessage(message)) return await contentRequest(state.vault(), message, ports);
  if (isRecipeMessage(message)) return await recipeRequest(state.vault(), message);
  switch (message.type) {
    case "vault.start":
      return await start(state, message, ports);
    case "vault.project.create":
      return await state.vault().createProject(message.name, message.parent);
    case "vault.board.create":
      return await state.vault().createBoard(message.name, message.parent);
    case "vault.entry.rename":
      return await state.vault().rename(message.entry, message.name);
    case "vault.entry.look":
      return await state.vault().setLook(message.entry, message.icon, message.tone);
    case "vault.entry.star":
      return await state.vault().setStar(message.entry, message.starred);
    case "vault.entry.move":
      return await state.vault().move(message.entry, message.parent);
    case "vault.entry.remove":
      return await state.vault().remove(message.entry);
    case "vault.entry.restore":
      return await state.vault().restore(restoreEntries(message.entries), message.parent);
    // Boards: loading one connects the port its changes arrive on.
    case "vault.board.load":
      return await load(state, message.board, ports);
    case "vault.board.retire":
      return retire(state, message.board);
    case "vault.board.unload":
      return await unload(state, message.board);
    case "vault.board.flush":
      return await state.vault().flush(message.board);
    case "vault.board.history":
      // Every batch the board worker sent before this request is taken in first.
      await state.fences.get(message.board)?.ask();
      return await state.vault().boardHistory(message.board);
    case "vault.board.sync":
      return await state.vault().boardSync(message.board);
    case "vault.board.stamp":
      return await state.vault().boardStamp(message.board);
    // Threads: the vault's index of the threads that changed its boards (ADR-0053).
    case "vault.threads.record":
      await state.vault().recordThreads(message.records);
      return null;
    case "vault.threads.list":
      return await state.vault().listThreads(message.board, message.limit);
    case "vault.threads.get":
      return await state.vault().getThread(message.thread);
    case "vault.threads.decide":
      return await state.vault().decideThread(message.thread, message.decision, message.at);
    // Each thread's messages, in a document of its own (ADR-0056).
    case "vault.thread.post":
      return await state.vault().postMessage(message.thread, message.message);
    case "vault.thread.read":
      return await state.vault().readMessages(message.thread, message.before, message.limit);
    default:
      return await blobsOrSettings(state, message);
  }
}

/**
 * The requests for a blob, by message type.
 */
type BlobMessage = "vault.image.put" | "vault.image.get" | "vault.file.put" | "vault.file.get";

/**
 * Runs a request for a blob (a picture's, ADR-0117, or a table row's file, #1411, each stored
 * once by content hash), or else one of the settings or the keeping of the vault.
 */
async function blobsOrSettings(
  state: VaultWorkerState,
  message: MessageOf<BlobMessage | SettingMessage | TemplateMessage | KeepingMessage>,
): Promise<unknown> {
  switch (message.type) {
    case "vault.image.put":
      return await state.vault().putImage(message.bytes);
    case "vault.image.get":
      return await state.vault().getImage(message.asset);
    case "vault.file.put":
      return await state.vault().putFile(message.bytes, message.name);
    case "vault.file.get":
      return await state.vault().getFile(message.asset);
    default:
      return await settingsOrKeeping(state, message);
  }
}

/**
 * The settings that change the vault's tree, by message type.
 */
type SettingMessage =
  | "vault.retention.set"
  | "vault.rail.layout.set"
  | "vault.brand.color.add"
  | "vault.brand.color.rename"
  | "vault.brand.color.remove"
  | "vault.brand.color.reorder"
  | PresetMessage;

/**
 * The changes to the vault's style presets, by message type.
 */
type PresetMessage =
  | "vault.style.preset.save"
  | "vault.style.preset.rename"
  | "vault.style.preset.remove";

/**
 * The requests about the vault's templates (#228), by message type.
 */
type TemplateMessage =
  | "vault.template.add"
  | "vault.template.rename"
  | "vault.template.remove"
  | "vault.template.read";

/**
 * The requests about how the vault is keeping, by message type.
 */
type KeepingMessage =
  | "vault.encrypt.begin"
  | "vault.encrypt.step"
  | "vault.health"
  | "vault.settings"
  | "vault.device.list"
  | "vault.floors"
  | "vault.held"
  | "vault.device.admit"
  | "vault.device.revoke"
  | "vault.save.retry"
  | "vault.unsaved"
  | "vault.merge"
  | "vault.close";

/**
 * Runs a change to the vault's settings, or a request about how it is keeping.
 */
async function settingsOrKeeping(
  state: VaultWorkerState,
  message: MessageOf<SettingMessage | TemplateMessage | KeepingMessage>,
): Promise<unknown> {
  switch (message.type) {
    case "vault.retention.set":
    case "vault.rail.layout.set":
    case "vault.brand.color.add":
    case "vault.brand.color.rename":
    case "vault.brand.color.remove":
    case "vault.brand.color.reorder":
    case "vault.style.preset.save":
    case "vault.style.preset.rename":
    case "vault.style.preset.remove":
      return await settings(state.vault(), message);
    case "vault.template.add":
    case "vault.template.rename":
    case "vault.template.remove":
    case "vault.template.read":
      return await templates(state.vault(), message);
    default:
      return await keeping(state, message);
  }
}

/**
 * Runs a change to the vault's templates (#228, ADR-0232), answered as they now are, or reads one
 * template's fragment.
 */
async function templates(
  vault: VaultService,
  message: MessageOf<TemplateMessage>,
): Promise<unknown> {
  switch (message.type) {
    case "vault.template.add":
      return {
        templates: await vault.addTemplate(
          message.template,
          message.name,
          message.description,
          message.blocks,
          message.fragment,
          message.preview,
        ),
      };
    case "vault.template.rename":
      return {
        templates: await vault.renameTemplate(message.template, message.name, message.description),
      };
    case "vault.template.remove":
      return { templates: await vault.removeTemplate(message.template) };
    default:
      return { fragment: await vault.readTemplate(message.template) };
  }
}

/**
 * Runs a change to the vault's settings: how long it keeps every change, its brand colors
 * (ADR-0182) or its style presets (ADR-0233), each answered as it now is.
 */
async function settings(
  vault: VaultService,
  message: MessageOf<SettingMessage>,
): Promise<unknown> {
  switch (message.type) {
    case "vault.retention.set":
      return { retention: await vault.setRetention(message.retention) };
    case "vault.rail.layout.set":
      return { railLayout: await vault.setRailLayout(message.pinned) };
    case "vault.brand.color.add":
      return {
        brandColors: await vault.addBrandColor(
          message.color,
          message.name,
          message.hex,
          message.before,
        ),
      };
    case "vault.brand.color.rename":
      return { brandColors: await vault.renameBrandColor(message.color, message.name) };
    case "vault.brand.color.remove":
      return { brandColors: await vault.removeBrandColor(message.color) };
    case "vault.brand.color.reorder":
      return { brandColors: await vault.reorderBrandColor(message.color, message.before) };
    default:
      return { stylePresets: await presets(vault, message) };
  }
}

/**
 * Runs a change to the vault's style presets (ADR-0233) and answers them as they now are.
 */
function presets(vault: VaultService, message: MessageOf<PresetMessage>): Promise<unknown> {
  switch (message.type) {
    case "vault.style.preset.save":
      return vault.saveStylePreset(message.preset, message.name, message.kind, message.style);
    case "vault.style.preset.rename":
      return vault.renameStylePreset(message.preset, message.name);
    default:
      return vault.removeStylePreset(message.preset);
  }
}

/**
 * Runs a request about how the vault is keeping: its health, its unsaved edits, edits carried
 * from its old place and trying failed saves again, or closes the vault.
 */
async function keeping(
  state: VaultWorkerState,
  message: MessageOf<KeepingMessage>,
): Promise<unknown> {
  // Each request goes to the vault service; the devices' requests answer the devices as they are.
  switch (message.type) {
    case "vault.encrypt.begin":
      return await state.vault().beginEncryption(message.key);
    case "vault.encrypt.step":
      return await state.vault().stepEncryption(message.limit);
    case "vault.merge":
      await state.vault().merge({ board: message.board, update: message.update });
      return null;
    case "vault.unsaved":
      return state.vault().unsaved();
    case "vault.save.retry":
      return await state.vault().retrySaves();
    case "vault.health":
      return await healthWithSettings(state.vault());
    case "vault.settings":
      return settingsOf(state.vault());
    case "vault.device.list":
      return state.vault().devices();
    case "vault.floors":
      return await state.vault().floors();
    case "vault.held":
      return heldDocumentsOf(await state.vault().held.paths());
    case "vault.device.admit":
      return await state.vault().admitDevice(message.device, message.role);
    case "vault.device.revoke":
      return await state.vault().revokeDevice(message.device);
    default:
      await state.service?.close();
      state.service = null;
      return null;
  }
}

/**
 * Offers a message to the vault: answers false when it is not one of the vault's, so the
 * worker's own ping handling takes it; otherwise runs it and posts the answer.
 */
export function handleVaultMessage(
  state: VaultWorkerState,
  data: unknown,
  ports: readonly MessagePort[],
  post: Post,
): boolean {
  const envelope = check(MESSAGE_TYPE, ownField(data, "type"));
  if (!envelope.ok) return false;
  const type = envelope.value;
  const request = check(REQUEST_ID, ownField(data, "id"));
  if (!request.ok) {
    post(errorReply(null, "invalid_message", `${type}: id must be a whole number`));
    return true;
  }
  const id = request.value;
  const message = check(VAULT_MESSAGE, data, type);
  if (!message.ok) {
    const { path, message: problem } = message.problem;
    post(errorReply(id, "invalid_message", `${path}: ${problem}`));
    return true;
  }
  guarded(state, message.value, ports).then(
    (value) => post({ type: "vault.reply", id, value }),
    (error) =>
      post(errorReply(id, failureCode(error), error instanceof Error ? error.message : "failed")),
  );
  return true;
}

/**
 * The code a failed message is answered with: `newer_format` for a board made by a newer
 * Notorious, so the core can open it read-only and say why (#237); `handler_failed` otherwise.
 */
export function failureCode(error: unknown): "newer_format" | "handler_failed" {
  // A board, the tree, the thread index or a thread made by a newer Notorious (ADR-0308): the
  // document's own error says `newer_schema`, and a document shut while open says `newer_format`.
  const problem: unknown = error instanceof Error ? Reflect.get(error, "problem") : undefined;
  const newer = error instanceof SchemaError || error instanceof TreeError ||
      error instanceof ThreadIndexError || error instanceof ThreadMessagesError
    ? problem === "newer_schema"
    : error instanceof DocumentError && problem === "newer_format";
  return newer ? "newer_format" : "handler_failed";
}
