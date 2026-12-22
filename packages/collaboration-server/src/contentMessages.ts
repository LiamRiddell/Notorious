/**
 * @module
 * The messages a content worker takes from the core (ADR-0436), each read through its schema
 * before anything is done, and the answers it gives. A message that does not read is refused by
 * name and changes nothing.
 *
 * - `content.open { document, contentType, state, installed, floor, saved, writer }`, with the
 *   port its changes go out on to the vault worker (`saved` the version its chunks hold, or null;
 *   `writer` this device's replica id, whose own changes alone its chunks hold, or null): hosts
 *   the document, and cuts the chunks of what only the journal held. Answered `content.opened`
 *   with its version.
 * - `content.close { document }`: lets it go; its tokens are revoked and its sink ends.
 * - `content.grant { document, board, writer, agent, block }`: an edit token for one writer on
 *   behalf of one board, while it edits `block` when one is named. Answered `content.granted`.
 * - `content.revoke { board, block }`: revokes every token granted on behalf of a board that
 *   closed, or with `block`, those for editing that block.
 * - `content.edit { token, document, planner, edits }` and `content.undo { token, document }`:
 *   answered `content.edited`, once the change is kept, with how many edits it made or the
 *   refusal by name. An edit with `link` (ADR-0404 §5) is the content half of a command that
 *   writes several documents, and its answer carries the document's `frontiers` after it.
 * - `content.undo.group { token, document, group }` and `content.redo.group`: undoes, or makes
 *   again, that writer's half of `group`, answered `content.edited`.
 * - `content.save { document }`: saves the document's edits now, answered `content.saved` with
 *   whether every one is in a written chunk, which a group's index half waits for.
 * - `content.floor { document, floor }`: the vault's floor for the document's plugin now.
 * - `content.memory {}`: what each hosted document has decoded, in bytes (#1667), answered
 *   `content.memory` with `documents` and the worker's WebAssembly `highWater` in bytes (null when
 *   unknown).
 * - `content.reattach { document, state }`, with a new vault worker's port: sends it every change
 *   past the state it loaded.
 * - `content.window.subscribe { subscription, document, board, block, depth, self, request }`,
 *   posted with no reply: a block view's window of the document (ADR-0437), its request read
 *   again by the document's queries as untrusted. Every window, patch, refusal and close for it is
 *   posted as the notice `content.window { subscription, message }`, which carries no request id.
 * - `content.window.close { subscription }`: ends that subscription.
 */
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "@notorious/protocol";
import { DOCUMENT_GROUP, GROUP_LINK } from "@notorious/protocol/documentGroup";
import {
  boolean,
  bytes,
  check,
  type Infer,
  literal,
  nullable,
  number,
  object,
  optional,
  ownField,
  refine,
  text,
  unknownValue,
  variant,
} from "@notorious/validation";

/**
 * The largest state a content document may be opened from: Loro's own blob limit.
 */
export const MAX_CONTENT_STATE = 256 * 1024 * 1024;

const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A document or board id: a 26-character vault id.
 */
const DOCUMENT_ID = refine(text({ max: 26 }), (id) => BOARD_ID_PATTERN.test(id), "is not an id");

/**
 * A plugin's plan on its documents, by name: dotted words such as `row.add`.
 */
const PLAN_NAME = refine(
  text({ max: 130 }),
  (name) => /^[a-z][A-Za-z0-9]{0,31}(\.[a-z][A-Za-z0-9]{0,31}){0,3}$/.test(name),
  "is not a plan name",
);

/**
 * A content type or plugin name: a short name of letters and digits.
 */
const NAME = refine(
  text({ max: 64 }),
  (name) => /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name),
  "is not a name",
);

/**
 * A block id, as the board names it.
 */
const BLOCK_ID = text({ min: 1, max: 64, pattern: ITEM_ID_PATTERN });

/**
 * An edit token: 32 lower-case hex digits.
 */
const TOKEN = refine(text({ max: 32 }), (token) => /^[0-9a-f]{32}$/.test(token), "is no token");

const VERSION = number({ min: 0, max: 1_000_000, whole: true });

/**
 * Every message a content worker takes.
 */
export const CONTENT_MESSAGE = variant("type", [
  object({
    type: literal("content.open"),
    id: REQUEST_ID,
    document: DOCUMENT_ID,
    contentType: NAME,
    state: bytes({ max: MAX_CONTENT_STATE }),
    installed: VERSION,
    floor: VERSION,
    window: optional(boolean()),
    saved: nullable(bytes({ max: 1_000_000 })),
    writer: nullable(DOCUMENT_ID),
  }),
  object({ type: literal("content.close"), id: REQUEST_ID, document: DOCUMENT_ID }),
  object({
    type: literal("content.grant"),
    id: REQUEST_ID,
    document: DOCUMENT_ID,
    board: DOCUMENT_ID,
    writer: text({ min: 1, max: 128 }),
    agent: boolean(),
    block: nullable(BLOCK_ID),
  }),
  object({
    type: literal("content.revoke"),
    id: REQUEST_ID,
    board: DOCUMENT_ID,
    block: nullable(BLOCK_ID),
  }),
  object({
    type: literal("content.edit"),
    id: REQUEST_ID,
    token: TOKEN,
    document: DOCUMENT_ID,
    planner: nullable(NAME),
    edits: unknownValue(),
    link: optional(GROUP_LINK),
  }),
  // The plugin's own command on the document, run inside its actor (#1668): `plan` names one of
  // the type's `plans`, `input` is what that plan reads and checks itself.
  object({
    type: literal("content.run"),
    id: REQUEST_ID,
    token: TOKEN,
    document: DOCUMENT_ID,
    planner: nullable(NAME),
    plan: PLAN_NAME,
    input: unknownValue(),
    // The person's edit step: plans of one writer that name the same step, with nothing between,
    // are one undo step, which the group's undo and redo take by this id (#1668).
    step: optional(DOCUMENT_GROUP),
  }),
  object({
    type: literal("content.undo.group"),
    id: REQUEST_ID,
    token: TOKEN,
    document: DOCUMENT_ID,
    group: DOCUMENT_GROUP,
  }),
  object({
    type: literal("content.redo.group"),
    id: REQUEST_ID,
    token: TOKEN,
    document: DOCUMENT_ID,
    group: DOCUMENT_GROUP,
  }),
  object({ type: literal("content.save"), id: REQUEST_ID, document: DOCUMENT_ID }),
  object({ type: literal("content.undo"), id: REQUEST_ID, token: TOKEN, document: DOCUMENT_ID }),
  object({
    type: literal("content.floor"),
    id: REQUEST_ID,
    document: DOCUMENT_ID,
    floor: VERSION,
    window: optional(boolean()),
  }),
  object({ type: literal("content.memory"), id: REQUEST_ID }),
  object({
    type: literal("content.reattach"),
    id: REQUEST_ID,
    document: DOCUMENT_ID,
    state: bytes({ max: MAX_CONTENT_STATE }),
  }),
  object({
    type: literal("content.window.subscribe"),
    subscription: REQUEST_ID,
    document: DOCUMENT_ID,
    board: DOCUMENT_ID,
    block: text({ min: 1, max: 64, pattern: ITEM_ID_PATTERN }),
    depth: number({ min: 0, max: 8, whole: true }),
    self: boolean(),
    request: unknownValue(),
  }),
  object({ type: literal("content.window.close"), subscription: REQUEST_ID }),
]);

/**
 * One message a content worker takes, as read.
 */
export type ContentMessage = Infer<typeof CONTENT_MESSAGE>;

/**
 * The type of every message a content worker takes.
 */
export const CONTENT_MESSAGE_TYPES: readonly string[] = [
  "content.open",
  "content.close",
  "content.grant",
  "content.revoke",
  "content.edit",
  "content.run",
  "content.undo",
  "content.undo.group",
  "content.redo.group",
  "content.save",
  "content.floor",
  "content.memory",
  "content.reattach",
  "content.window.subscribe",
  "content.window.close",
];

/**
 * Whether `data` claims to be a content worker's message, by its type alone.
 */
export function isContentMessage(data: unknown): boolean {
  const type = ownField(data, "type");
  return typeof type === "string" && CONTENT_MESSAGE_TYPES.includes(type);
}

/**
 * Reads a content worker's message, or answers why it does not read.
 */
export function readContentMessage(
  data: unknown,
): { readonly ok: true; readonly value: ContentMessage } | {
  readonly ok: false;
  readonly message: string;
} {
  const read = check(CONTENT_MESSAGE, data, "message");
  if (read.ok) return read;
  return { ok: false, message: `${read.problem.path} ${read.problem.message}` };
}

/**
 * What an edit or an undo answered, as it crosses back to the core: how many edits it made, or
 * the refusal by its reason (`token` for an edit token that grants nothing) and its words.
 */
export type EditAnswer =
  | { readonly ok: true; readonly edits: number; readonly frontiers?: readonly string[] }
  | { readonly ok: false; readonly reason: string; readonly message: string };
