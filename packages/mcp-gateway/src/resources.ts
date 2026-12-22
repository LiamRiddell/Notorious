/**
 * @module
 * The gateway's MCP resources, what an agent reads and subscribes to:
 *
 * - `notorious://boards`: the boards the agent may use.
 * - `notorious://boards/{board}`: a board's blocks and connectors.
 * - `notorious://boards/{board}/locks`: who holds which blocks, and until when.
 * - `notorious://boards/{board}/activity`: the board's recent changes, each with its author,
 *   the blocks it touched and its note of intent, from the vault's activity log, so a board
 *   that changed before the agent connected shows its history (#617). A change the session's own
 *   write made is always in it: the read waits, briefly, for that write's batch (#2135).
 * - `notorious://boards/{board}/connections`: what happened to the board's connectors, each event
 *   numbered: added, reconnected, removed, restyled, relabelled or refused with a reason (#531,
 *   ADR-0201), read by `readConnections`.
 * - `notorious://boards/{board}/comments`: the board's comment threads, each with its pin and its
 *   messages, oldest first (#208, ADR-0192). Message text is plain text, never markup.
 * - `notorious://boards/{board}/people`: who else is on the board, the part of it each person
 *   has on screen, whom each follows, and who is bringing the agent to their view (#1254), read
 *   by `boardPeople`; its notifications come only when who is here or who brings the agent
 *   changes.
 * - `notorious://boards/{board}/blocks/{ids}`: some blocks of a board, by the link Copy link
 *   writes (#225, ADR-0118), read by `readBlockLink`.
 *
 * An agent that subscribes to a board's resources is sent `notifications/resources/updated`
 * for each batch of changes, carrying the change counter and the blocks the batch touched,
 * so it rereads only those blocks instead of the whole board.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import { type ActivityEntry, BOARD_ID_PATTERN, readBlockLink } from "@notorious/protocol";
import {
  type Activity,
  ACTIVITY_LENGTH,
  type BoardConnection,
  ConnectionError,
} from "./boardConnection.ts";
import type { ConnectionsRunner } from "./connectionsResource.ts";
import { boardPeople } from "./peopleResource.ts";
import { type AgentSession, scopeVault } from "./session.ts";
import type { ThreadRunner } from "./threadTools.ts";
import { refused, type ToolResult } from "./tools.ts";
import type { BoardDirectory } from "./boardDirectory.ts";

/**
 * The address of the list of boards.
 */
export const BOARDS_URI = "notorious://boards";

/**
 * The address of a board, and of its parts.
 */
export function boardUri(
  board: string,
  part?: "locks" | "activity" | "connections" | "comments" | "people",
): string {
  return part === undefined ? `${BOARDS_URI}/${board}` : `${BOARDS_URI}/${board}/${part}`;
}

/**
 * What a board resource address names.
 */
export interface ResourceAddress {
  readonly board: string | null;
  readonly part:
    | "board"
    | "locks"
    | "activity"
    | "connections"
    | "comments"
    | "people"
    | "list"
    | "blocks";
  /**
   * The blocks a `blocks` address names (#225).
   */
  readonly blocks?: readonly string[];
}

/**
 * The form of a resource address.
 */
const ADDRESS =
  /^notorious:\/\/boards(?:\/([0-9A-HJKMNP-TV-Z]{26})(?:\/(locks|activity|connections|comments|people))?)?$/;

/**
 * Reads a resource address, or answers undefined for one the gateway does not serve.
 */
export function readAddress(uri: unknown): ResourceAddress | undefined {
  // Blocks of a board, by the address Copy link writes, with nothing around it.
  const link = typeof uri === "string" && uri === uri.trim() ? readBlockLink(uri) : undefined;
  if (link !== undefined) return { board: link.board, part: "blocks", blocks: link.blocks };
  if (typeof uri !== "string" || uri.length > 128) return undefined;
  const match = ADDRESS.exec(uri);
  if (match === null) return undefined;
  const board = match[1] ?? null;
  if (board === null) return { board: null, part: "list" };
  if (!BOARD_ID_PATTERN.test(board)) return undefined;
  const part = match[2];
  const named = part === "locks" || part === "activity" || part === "connections" ||
    part === "comments" || part === "people";
  return { board, part: named ? part : "board" };
}

/**
 * Whether a batch on `board` touching `touched` changes what the block link `uri` reads (#793):
 * it names a block the batch touched, or the batch's blocks are not known (none are given, as
 * after a reconnect that found the board moved on). False for any other address.
 */
export function linkTouched(uri: string, board: string, touched: readonly string[]): boolean {
  // Only this board's block links are read; every other address is passed by on its prefix.
  if (!uri.startsWith(`${boardUri(board)}/blocks/`)) return false;
  const link = readAddress(uri);
  if (link?.part !== "blocks" || link.board !== board) return false;
  if (touched.length === 0) return true;
  const named = new Set(link.blocks);
  return touched.some((block) => named.has(block));
}

/**
 * A resource as `resources/list` and `resources/templates/list` describe it.
 */
export interface ResourceDescription {
  readonly uri?: string;
  readonly uriTemplate?: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: "application/json";
}

/**
 * The fixed resources and, for each board the agent may use, the board's own.
 */
export async function listResources(
  boards: BoardDirectory,
  session: AgentSession,
): Promise<ResourceDescription[]> {
  const out: ResourceDescription[] = [{
    uri: BOARDS_URI,
    name: "boards",
    title: "Boards",
    description: "The boards you may use, with their ids and names.",
    mimeType: "application/json",
  }];
  for (const board of await boards.list(scopeVault(session.scope))) {
    if (!session.mayUse(board.id)) continue;
    out.push({
      uri: boardUri(board.id),
      name: `board ${board.id}`,
      title: board.name,
      description: `The blocks and connectors on ${board.name}.`,
      mimeType: "application/json",
    });
  }
  return out;
}

/**
 * The resource templates: a board, its locks and its activity, by board id.
 */
export const RESOURCE_TEMPLATES: readonly ResourceDescription[] = Object.freeze([
  {
    uriTemplate: `${BOARDS_URI}/{board}`,
    name: "board",
    title: "A board",
    description: "A board's blocks and connectors.",
    mimeType: "application/json",
  },
  {
    uriTemplate: `${BOARDS_URI}/{board}/locks`,
    name: "board locks",
    title: "A board's locks",
    description: "Who holds which blocks on a board, and until when.",
    mimeType: "application/json",
  },
  {
    uriTemplate: `${BOARDS_URI}/{board}/activity`,
    name: "board activity",
    title: "A board's activity",
    description:
      "A board's recent changes: who made each, the blocks it touched, and why. A change your " +
      "own write made is always in it.",
    mimeType: "application/json",
  },
  {
    uriTemplate: `${BOARDS_URI}/{board}/connections`,
    name: "board connections",
    title: "A board's connector events",
    description: "What happened to a board's connectors: added, reconnected, removed, " +
      "restyled, relabelled or refused with a reason (self, repeat, loop, locked, missing).",
    mimeType: "application/json",
  },
  {
    uriTemplate: `${BOARDS_URI}/{board}/comments`,
    name: "board comments",
    title: "A board's comments",
    description: "A board's comment threads: where each is pinned and what was said, oldest first.",
    mimeType: "application/json",
  },
  {
    uriTemplate: `${BOARDS_URI}/{board}/people`,
    name: "board people",
    title: "Who is on a board",
    description: "Who else is on a board: each one's session, name and kind, the part of the " +
      "board a person has on screen, whom they follow, and who is bringing you to their view " +
      "(bringingYou). Subscribed, it tells you when someone joins, leaves or starts or stops " +
      "bringing you, at most once a second.",
    mimeType: "application/json",
  },
  {
    uriTemplate: `${BOARDS_URI}/{board}/blocks/{blocks}`,
    name: "board blocks",
    title: "Blocks on a board",
    description:
      "Some blocks of a board, by a block link: their ids joined by commas, at most 100.",
    mimeType: "application/json",
  },
]);

/**
 * The name a change no writer made (a migration) is credited to.
 */
export const NO_WRITER_NAME = "Notorious";

/**
 * A board's recent changes as the activity resource shows them, oldest first and at most
 * `limit`: those the vault's activity log holds (`logged`, newest first, as the log answers),
 * then those the agent's connection saw that the log does not hold yet (`seen`, oldest first),
 * since the connection hears of a batch before the core has logged it. A change is the same in
 * both when its number, its blocks and its note agree.
 */
export function boardActivity(
  logged: readonly ActivityEntry[],
  seen: readonly Activity[],
  limit: number = ACTIVITY_LENGTH,
): Activity[] {
  const out: Activity[] = [];
  const known = new Set<string>();
  for (let index = logged.length - 1; index >= 0; index--) {
    const entry = logged[index];
    if (entry === undefined) continue;
    const change = {
      seq: entry.seq,
      author: entry.author?.name ?? NO_WRITER_NAME,
      blocks: entry.blocks,
      note: entry.note,
    };
    known.add(changeKey(change));
    out.push(change);
  }
  for (const change of seen) {
    if (!known.has(changeKey(change))) out.push(change);
  }
  // A limit that is no count keeps the usual length; zero keeps nothing.
  const keep = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : ACTIVITY_LENGTH;
  return keep === 0 ? [] : out.slice(-keep);
}

/**
 * What tells one change from another in both lists: its number on the board, its blocks and its
 * note. JSON keeps a block id holding a separator from running into the next.
 */
function changeKey(change: Activity): string {
  return JSON.stringify([change.seq, change.blocks, change.note]);
}

/**
 * The activity resource of `connection`'s board: the vault's activity log for the board with
 * what the connection saw since, or only what the connection saw when there is no log or it
 * fails to answer.
 */
async function readActivity(
  connection: BoardConnection,
  session: AgentSession,
  log: ThreadRunner | undefined,
): Promise<{ readonly json: unknown }> {
  // What the session itself just wrote is in the answer: its batch of changes is waited for.
  await connection.caughtUp();
  const query = { board: connection.board, thread: null, before: null, limit: ACTIVITY_LENGTH };
  // The log is asked for this board alone; an entry for another board is left out all the same.
  const logged = log === undefined ? [] : await log.activity(query, scopeVault(session.scope)).then(
    (answer) => answer.entries.filter((entry) => entry.board === connection.board),
    // A log that refuses leaves what the connection saw; any other failure is logged too.
    (error) => loggedFallback(error, [], "agent"),
  );
  return { json: { seq: connection.seq, changes: boardActivity(logged, connection.activity) } };
}

/**
 * The connections resource of `board`: the core's numbered connector events for the vault the
 * session's scope names, or a refusal when the core serves none or the board is not in that
 * vault.
 */
async function readConnections(
  connections: ConnectionsRunner | undefined,
  board: string,
  session: AgentSession,
): Promise<{ readonly json: unknown } | ToolResult> {
  if (connections === undefined) return refused("invalid", "connector events are not available");
  // A core that refuses the board is answered with the refusal below; anything else is logged.
  const read = await connections.read(board, scopeVault(session.scope)).catch((error) =>
    loggedFallback(error, null, "agent")
  );
  if (read === null) return refused("no_board", `board ${board} is not available to you`);
  return { json: { seq: read.seq, last: read.last, events: read.events } };
}

/**
 * The comments resource of `board`: its threads, read through the session like any other read.
 */
async function readComments(
  session: AgentSession,
  board: string,
): Promise<{ readonly json: unknown } | ToolResult> {
  const reply = await session.request(board, { type: "read", board, blocks: [], comments: true });
  if (reply.type === "blocks") return { json: { seq: reply.seq, comments: reply.comments ?? [] } };
  return reply.type === "refused"
    ? refused(reply.code, reply.message)
    : refused("invalid", `the board answered with ${reply.type}`);
}

/**
 * The contents of a resource, or the refusal a read gets, as a tool result carries it. `log`
 * reads the vault's activity log for the activity resource.
 */
export async function readResource(
  boards: BoardDirectory,
  session: AgentSession,
  address: ResourceAddress,
  log?: ThreadRunner,
  connections?: ConnectionsRunner,
): Promise<{ readonly json: unknown } | ToolResult> {
  // The list of boards needs no connection, only the scope.
  if (address.board === null) {
    const all = await boards.list(scopeVault(session.scope));
    return { json: { boards: all.filter((board) => session.mayUse(board.id)) } };
  }
  if (!session.mayUse(address.board)) {
    return refused("not_allowed", `you may not use board ${address.board}`);
  }
  let connection: BoardConnection;
  try {
    connection = await session.connection(address.board);
  } catch (error) {
    if (error instanceof ConnectionError) return refused(error.reason, error.message);
    throw error;
  }
  // Locks are what the connection already holds; activity and the board itself are read.
  if (address.part === "locks") return { json: { seq: connection.seq, locks: connection.locks } };
  // Who is here is what the connection last heard, never a read of the board (#1254).
  if (address.part === "people") {
    return { json: boardPeople(connection.presence, connection.session) };
  }
  if (address.part === "activity") return await readActivity(connection, session, log);
  if (address.part === "connections") {
    return await readConnections(connections, address.board, session);
  }
  if (address.part === "comments") return await readComments(session, address.board);
  const blocks = address.part === "blocks" ? [...(address.blocks ?? [])] : null;
  // Sent through the session, so a connection retired by a thread move meanwhile is passed over.
  const reply = await session.request(address.board, {
    type: "read",
    board: address.board,
    blocks,
  });
  if (reply.type === "blocks") {
    return { json: { seq: reply.seq, blocks: reply.blocks, connectors: reply.connectors } };
  }
  return reply.type === "refused"
    ? refused(reply.code, reply.message)
    : refused("invalid", `the board answered with ${reply.type}`);
}
