/**
 * @module
 * An agent's content reads through the gateway (#1677, ADR-0406 §7, ADR-0437 §9):
 * `vault_content_read` and an owning plugin's own reads (`board_table_rows_read`,
 * `board_table_rows_query`). The agent names a board and a block, never an asset. The gateway
 * reads the block over the agent's own connection, so the board's scope, lock and thread rules
 * hold and the document is always the one the block points at; the core reads one window of it,
 * refusing an owner outside the agent's groups before anything opens. The rows go back with
 * their provenance, and the text form puts them between DATA and END DATA lines, a line that
 * imitates either marker indented, so a cell cannot close the data and speak as the person.
 *
 * Every refusal for a block that is not there, points at nothing, or points at content no plugin
 * here owns reads the same, so none says which.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Agent
 *   participant Gateway
 *   participant Board
 *   participant Core
 *   Agent->>Gateway: vault_content_read (board, block, window)
 *   Gateway->>Board: read the block as the agent
 *   Board-->>Gateway: its kind and its pointer
 *   Gateway->>Core: one window (kind, asset, request, groups)
 *   Core-->>Gateway: owner, type, window
 *   Gateway-->>Agent: provenance and rows between data markers
 * ```
 */
import { cutText } from "@notorious/mcp-code-mode";
import {
  AGENT_CONTENT_WINDOW,
  AGENT_CONTENT_WINDOW_ANSWER,
  type AgentContentWindowAnswer,
  commandGroup,
  CONTENT_READ_INPUT,
  type ContentReadInput,
  type VaultCommand,
} from "@notorious/commands";
import type { ContentQueryRefusal, ContentWindow } from "@notorious/plugins";
import { messageText, type RefusalCode } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { UnexpectedError } from "@notorious/validation/errors";
import { ConnectionError } from "./boardConnection.ts";
import type { AgentSession } from "./session.ts";

/**
 * The generic read's name, whose owner is whichever plugin owns the content.
 */
export const GENERIC_CONTENT_READ = "vault.content.read";

/**
 * The most characters of rows the text form carries; the rest is cut and said to be.
 */
export const MAX_DATA_TEXT = 200_000;

/**
 * Where a content answer came from, which every answer carries.
 */
export interface ContentProvenance {
  readonly board: string;
  readonly block: string;
  readonly kind: string;
  readonly type: string;
  readonly owner: string;
  /**
   * Whether the owning plugin is on: off, only the window's plain values are answered.
   */
  readonly ownerOn: boolean;
}

/**
 * How a content read ended: the answer and its text form, or a refusal.
 */
export type ContentReadOutcome =
  | {
    readonly ok: true;
    readonly value: { readonly provenance: ContentProvenance; readonly window: ContentWindow };
    readonly text: string;
  }
  | { readonly ok: false; readonly code: RefusalCode; readonly message: string };

/**
 * Asks the core for one window, in the vault the agent works in.
 */
export type ContentWindowAsk = (command: string, input: unknown) => Promise<unknown>;

/**
 * The block as the agent read it: its kind and the asset its pointer names.
 */
export interface PointedBlock {
  readonly kind: string;
  readonly asset: string;
  /**
   * Whether the block is locked in place, which an agent's change to its content respects.
   */
  readonly locked: boolean;
}

/**
 * A refusal of the read.
 */
export interface Refusal {
  readonly ok: false;
  readonly code: RefusalCode;
  readonly message: string;
}

/**
 * The refusal for a block that is not there, points at nothing or at content no plugin here
 * owns: the same words for each.
 */
function noContent(block: string): Refusal {
  return {
    ok: false,
    code: "missing",
    message: `block ${cutText(block, 64)} shows no content you can read`,
  };
}

/**
 * The words for each way the content worker refuses a window.
 */
const WINDOW_REFUSALS: Readonly<Record<ContentQueryRefusal, string>> = Object.freeze({
  bad_request: "the window was refused: check start, count, fields, sort and filter",
  unknown_field: "the window names a field this content does not have",
  no_query: "this content has no rows to read",
  too_deep: "this content is embedded too deep to read",
  unreadable: "this content cannot be read now; try again shortly",
  update_required: "update Notorious to read this content; it was made by a newer version and " +
    "is kept as it is",
  arriving: "this content has not synced to this device yet; try again once it arrives",
  trashed: "this content is in the trash; a person can restore it from there",
  plugin_off: "the plugin that shows this content is turned off on this device; a person can " +
    "turn it on in Labs",
  unreleased: "the plugin that shows this content is not released yet and cannot be turned on " +
    "here; the content is kept as it is",
  newer: "this content was made by a newer version of Notorious that this one cannot read; it " +
    "is kept as it is",
});

/**
 * The code each window refusal reaches the agent with: its own for content newer than this
 * device reads or not synced yet (ADR-0408 §6), `invalid` for the rest.
 */
function windowRefusalCode(reason: ContentQueryRefusal): RefusalCode {
  return reason === "update_required" || reason === "arriving" ? reason : "invalid";
}

/**
 * Reads block `block` of `board` as the agent: its kind and pointer, or why it cannot be.
 */
export async function pointedBlock(
  session: AgentSession,
  board: string,
  block: string,
): Promise<PointedBlock | Refusal> {
  try {
    const reply = await session.request(board, { type: "read", board, blocks: [block] });
    if (reply.type === "refused") return { ok: false, code: reply.code, message: reply.message };
    if (reply.type !== "blocks") return noContent(block);
    const found = reply.blocks.find((item) => item.id === block);
    const asset = found?.content?.asset;
    return found === undefined || asset === undefined
      ? noContent(block)
      : { kind: found.kind, asset, locked: found.locked === true };
  } catch (error) {
    if (error instanceof ConnectionError) {
      return { ok: false, code: error.reason, message: error.message };
    }
    return loggedFallback(error, {
      ok: false,
      code: "no_board",
      message: `board ${board} is not available to you`,
    }, "agent");
  }
}

/**
 * The core's answer, read; a host that answers what the schema refuses is logged as a fault.
 */
async function askWindow(
  ask: ContentWindowAsk,
  input: Readonly<Record<string, unknown>>,
): Promise<AgentContentWindowAnswer | Refusal> {
  let made: unknown;
  try {
    made = await ask(AGENT_CONTENT_WINDOW, input);
  } catch (error) {
    return loggedFallback(error, {
      ok: false,
      code: "invalid",
      message: "this content cannot be read now",
    }, "agent");
  }
  const read = check(AGENT_CONTENT_WINDOW_ANSWER, made, "answer");
  if (read.ok) return read.value;
  return loggedFallback(
    new UnexpectedError({
      message: `the content answer did not read, ${read.problem.path}: ${read.problem.message}`,
      part: "agent",
    }),
    { ok: false, code: "invalid", message: "this content cannot be read now" },
    "agent",
  );
}

/**
 * Whether a value is a refusal.
 */
export function isRefusal(value: object): value is Refusal {
  return "ok" in value && value.ok === false;
}

/**
 * The rows as text between data markers: a provenance line, the fields, then one line a row
 * (its id and its values as JSON, so no value breaks a line). A line that imitates a marker is
 * indented, and past MAX_DATA_TEXT the rows are cut and said to be.
 */
export function dataText(provenance: ContentProvenance, window: ContentWindow): string {
  const lines = [
    `from board ${provenance.board}, block ${provenance.block} (${provenance.kind}), ` +
    `${provenance.type} of ${provenance.owner}`,
    `rows ${window.start} to ${window.start + window.rows.length} of ${window.total}`,
    `fields ${JSON.stringify(window.fields)}`,
    ...window.rows.map((row) => `${row.id} ${JSON.stringify(row.values)}`),
  ];
  const body = messageText(lines.join("\n"), MAX_DATA_TEXT + 1);
  const cut = body.length > MAX_DATA_TEXT;
  const shown = (cut ? cutText(body, MAX_DATA_TEXT) : body)
    .split("\n")
    .map((line) => /^\s*(END )?DATA\b/i.test(line) ? `  ${line}` : line)
    .join("\n");
  return `DATA\n${shown}${cut ? "\n(cut)" : ""}\nEND DATA`;
}

/**
 * The window from the core's answer, or the refusal it stands for. A plugin's own read refuses
 * content another plugin owns, in the same words as no content.
 */
function windowOf(
  command: VaultCommand,
  input: ContentReadInput,
  answer: AgentContentWindowAnswer,
): ContentWindow | Refusal {
  const owned = command.name === GENERIC_CONTENT_READ ||
    answer.owner === commandGroup(command.name);
  if (answer.owner === null || answer.type === null || !owned) return noContent(input.block);
  if (!answer.allowed) {
    return {
      ok: false,
      code: "not_allowed",
      message: `you may not read content of the ${answer.owner} plugin`,
    };
  }
  const message = answer.message;
  if (message?.kind === "window") return message.window;
  const reason = message?.kind === "refused" ? message.reason : "unreadable";
  return { ok: false, code: windowRefusalCode(reason), message: WINDOW_REFUSALS[reason] };
}

/**
 * Runs a content read for `session`: `command` is `vault.content.read` or a plugin's own read,
 * and `args` its arguments as the agent gave them.
 */
export async function readContentForAgent(
  session: AgentSession,
  ask: ContentWindowAsk,
  command: VaultCommand,
  args: unknown,
): Promise<ContentReadOutcome> {
  const input = CONTENT_READ_INPUT.read(command.input.read(args, "arguments"), "arguments");
  const { board, block } = input;
  if (!session.mayUse(board)) {
    return { ok: false, code: "not_allowed", message: `you may not use board ${board}` };
  }
  // The block is read as the agent, so its pointer, never an id the agent gave, names the asset.
  const pointed = await pointedBlock(session, board, block);
  if (isRefusal(pointed)) return pointed;
  // The window goes on as the agent asked it, for the content worker to read again.
  const request = {
    start: input.start,
    count: input.count,
    fields: input.fields,
    ...(input.sort === undefined ? {} : { sort: input.sort }),
    ...(input.filter === undefined ? {} : { filter: input.filter }),
  };
  const groups = session.scope.groups === undefined ? null : [...session.scope.groups];
  // The agent's groups go with the question, so the core refuses before it opens anything.
  const { kind, asset } = pointed;
  const answer = await askWindow(ask, { board, block, kind, asset, request, groups });
  if (isRefusal(answer)) return answer;
  // The rows leave only to a session that still may have them: the scope can narrow, and the
  // session can end, while the core reads (a key revoked mid-call).
  if (session.ended || !session.mayUse(board)) {
    return { ok: false, code: "not_allowed", message: `you may not use board ${board}` };
  }
  const window = windowOf(command, input, answer);
  if (isRefusal(window)) return window;
  const provenance: ContentProvenance = {
    board,
    block,
    kind: pointed.kind,
    type: answer.type ?? "",
    owner: answer.owner ?? "",
    ownerOn: answer.on,
  };
  return { ok: true, value: { provenance, window }, text: dataText(provenance, window) };
}
