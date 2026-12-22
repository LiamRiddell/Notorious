/**
 * @module
 * `vault_search` through the gateway (#1482): the agent's tool for the vault-wide search index.
 * The core asks the index, and the gateway does what only it can: it narrows the boards to the
 * ones the agent's scope reaches before the index is asked, so a hit from a board the agent may
 * not read is never produced, and it reads each hit's block from its board over the agent's own
 * connection, so the title and snippet come under the same scope, lock and thread rules as any
 * other read. A board that cannot be read leaves its hits without a snippet and is counted; a
 * session that has ended is refused. A match in a content document (#1675, ADR-0414 §8) comes once,
 * under `pointed`, with the blocks that show it: each block is held to the scope again here, so a
 * match no block in the scope shows is never answered, and each block's title is read with the
 * hits'. The row's own text is in the content document, so a pointed match names its asset and
 * entry rather than a snippet.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Agent
 *   participant Gateway
 *   participant Core
 *   participant Board
 *   Agent->>Gateway: vault_search (query, boards, kinds, limit)
 *   Gateway->>Gateway: boards narrowed to the agent's scope
 *   Gateway->>Core: vault.search with the narrowed boards
 *   Core-->>Gateway: the best blocks, total, reading, matched words
 *   Gateway->>Board: read the hit blocks (a few boards at a time)
 *   Board-->>Gateway: the blocks
 *   Gateway-->>Agent: hits with title and snippet, pointed matches with their blocks, total, reading
 * ```
 */
import {
  describeHit,
  matchedWords,
  titleOf,
  unreadHit,
  VAULT_SEARCH_FOUND,
  type VaultSearchFound,
  type VaultSearchHit,
  type VaultSearchInput,
  type VaultSearchPointed,
} from "@notorious/commands";
import type { BlocksMessage, RefusalCode } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { UnexpectedError } from "@notorious/validation/errors";
import { ConnectionError } from "./boardConnection.ts";
import type { AgentSession } from "./session.ts";

/**
 * How many boards are read at once for their hits' snippets.
 */
export const SNIPPET_READS_AT_ONCE = 8;

/**
 * What the gateway asks of the host for a search: the boards of the vault the agent works in, and
 * the core's answer for a search narrowed to some of them.
 */
export interface VaultSearchHost {
  /**
   * The ids of the boards of the vault the agent works in, for narrowing a scope that names some
   * boards.
   */
  boards(): Promise<readonly string[]>;
  /**
   * Runs `vault.search` in the core, in the vault the agent works in.
   */
  search(input: VaultSearchInput): Promise<unknown>;
}

/**
 * How a search ended: the answer, or the refusal with its code.
 */
export type VaultSearchOutcome =
  | { readonly ok: true; readonly value: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly code: RefusalCode; readonly message: string };

/**
 * The answer of a search that has nothing to look in.
 */
const NOTHING: VaultSearchOutcome = Object.freeze({
  ok: true,
  value: Object.freeze({
    total: 0,
    reading: 0,
    hits: Object.freeze([]),
    pointedTotal: 0,
    pointed: Object.freeze([]),
  }),
});

/**
 * The input with `boards` set to the ones the agent may read, or a refusal naming a board it
 * named and may not use. With the whole vault in its scope, or boards named, the input stands (the
 * core searches every board, or the ones named); with a scope of some boards and none named, only
 * those. Null when the scope reaches no board at all.
 */
async function narrowed(
  session: AgentSession,
  host: VaultSearchHost,
  input: VaultSearchInput,
): Promise<VaultSearchInput | VaultSearchOutcome | null> {
  const outside = input.boards?.find((board) => !session.mayUse(board));
  if (outside !== undefined) {
    return { ok: false, code: "not_allowed", message: `you may not use board ${outside}` };
  }
  if (session.scope.boards === "all" || input.boards !== undefined) return input;
  const reachable = (await host.boards()).filter((board) => session.mayUse(board));
  return reachable.length === 0 ? null : { ...input, boards: reachable };
}

/**
 * Whether `value` is an outcome rather than an input.
 */
function isOutcome(value: VaultSearchInput | VaultSearchOutcome): value is VaultSearchOutcome {
  return "ok" in value;
}

/**
 * Why a board could not be read for its hits: the refusal an agent would be given for it.
 */
interface ReadFailure {
  readonly code: RefusalCode;
  readonly message: string;
}

/**
 * Reads the blocks `ids` of `board` for the agent, or says why the board cannot be read now. A
 * refusal from the board, or a connection that cannot open, is not an error of the search: those
 * hits are answered without a snippet. A connection the host refused gives its own reason; any
 * other failure is logged and told as a board that is not available, as a board read tells it.
 */
async function readBlocks(
  session: AgentSession,
  board: string,
  ids: readonly string[],
): Promise<BlocksMessage | ReadFailure> {
  try {
    const reply = await session.request(board, { type: "read", board, blocks: [...ids] });
    if (reply.type === "blocks") return reply;
    if (reply.type === "refused") return { code: reply.code, message: reply.message };
    return { code: "no_board", message: `board ${board} is not available to you` };
  } catch (error) {
    if (error instanceof ConnectionError) return { code: error.reason, message: error.message };
    return loggedFallback(error, {
      code: "no_board",
      message: `board ${board} is not available to you`,
    }, "agent");
  }
}

/**
 * Whether a read ended in a failure rather than in blocks.
 */
function failed(read: BlocksMessage | ReadFailure): read is ReadFailure {
  return !("blocks" in read);
}

/**
 * A block to read: its board and id.
 */
interface BlockPlace {
  readonly board: string;
  readonly id: string;
}

/**
 * The blocks of every board `places` are on, read a few boards at a time, each block once. A
 * board that cannot be read is left out of the map, and the first failure is reported.
 */
async function readHitBoards(
  session: AgentSession,
  places: readonly BlockPlace[],
): Promise<{ replies: Map<string, BlocksMessage>; failure: ReadFailure | null }> {
  const byBoard = new Map<string, Set<string>>();
  for (const place of places) {
    byBoard.set(place.board, (byBoard.get(place.board) ?? new Set()).add(place.id));
  }
  const boards = [...byBoard.entries()];
  const replies = new Map<string, BlocksMessage>();
  let failure: ReadFailure | null = null;
  for (let start = 0; start < boards.length; start += SNIPPET_READS_AT_ONCE) {
    const batch = boards.slice(start, start + SNIPPET_READS_AT_ONCE);
    const read = await Promise.all(
      batch.map(([board, ids]) => readBlocks(session, board, [...ids])),
    );
    batch.forEach(([board], at) => {
      const reply = read[at];
      if (reply === undefined) return;
      if (failed(reply)) failure ??= reply;
      else replies.set(board, reply);
    });
  }
  return { replies, failure };
}

/**
 * The hits as an agent reads them: each with its title and snippet from its block, a hit whose
 * block the board no longer holds left out, and a hit whose board could not be read kept without
 * either. Also how many boards could not be read.
 */
function describedHits(
  found: VaultSearchFound,
  replies: ReadonlyMap<string, BlocksMessage>,
): { hits: VaultSearchHit[]; unread: number } {
  const words = matchedWords(found.words);
  const unread = new Set<string>();
  const hits = found.hits.flatMap((hit) => {
    const reply = replies.get(hit.board);
    if (reply === undefined) {
      unread.add(hit.board);
      return [unreadHit(hit)];
    }
    const described = describeHit(hit, reply, words);
    return described === null ? [] : [described];
  });
  return { hits, unread: unread.size };
}

/**
 * One block that shows a pointed match, as an agent reads it.
 */
export interface PointingBlockForAgent {
  readonly board: string;
  readonly boardName: string;
  readonly block: string;
  readonly kind: string;
  readonly title: string;
}

/**
 * One match in a content document, as an agent reads it.
 */
export interface PointedForAgent {
  readonly asset: string;
  readonly entry: string;
  readonly score: number;
  readonly blocks: readonly PointingBlockForAgent[];
}

/**
 * The pointed matches the agent may see: each block on a board its scope reaches, showing content
 * whose owner its command groups reach (#1677, as `vault_content_read` is gated), a match with no
 * such block dropped. A session without groups reaches every owner; one with groups reaches no
 * block whose owner is unknown. The worker was asked only the scope's boards, so the board check
 * drops nothing unless the scope changed in between; it is held here too, since the gateway is
 * where a scope is kept.
 */
export function scopedPointed(
  session: Pick<AgentSession, "mayUse" | "scope">,
  pointed: readonly VaultSearchPointed[],
): VaultSearchPointed[] {
  const groups = session.scope.groups;
  const reaches = (owner: string | null | undefined): boolean =>
    groups === undefined || (typeof owner === "string" && groups.includes(owner));
  return pointed.flatMap((hit) => {
    const blocks = hit.blocks.filter((block) =>
      session.mayUse(block.board) && reaches(block.owner)
    );
    return blocks.length === 0 ? [] : [{ ...hit, blocks }];
  });
}

/**
 * The pointed matches with each block's title read from its board, empty when its board could not
 * be read or no longer holds the block.
 */
function describedPointed(
  pointed: readonly VaultSearchPointed[],
  replies: ReadonlyMap<string, BlocksMessage>,
): PointedForAgent[] {
  return pointed.map((hit) => ({
    asset: hit.asset,
    entry: hit.entry,
    score: hit.score,
    blocks: hit.blocks.map((block) => {
      const read = replies.get(block.board)?.blocks.find((each) => each.id === block.id);
      return {
        board: block.board,
        boardName: block.boardName,
        block: block.id,
        kind: block.kind,
        title: read === undefined ? "" : titleOf(read.title),
      };
    }),
  }));
}

/**
 * Runs `vault_search` for `session`: the boards narrowed to its scope, the core's search, and each
 * hit's snippet read from its board. Refuses a board named outside the scope (`not_allowed`), an
 * answer the gateway cannot read (`invalid`), and, when no board could be read at all, with the
 * reason the connection gave (as a session that has ended is).
 */
export async function searchForAgent(
  session: AgentSession,
  host: VaultSearchHost,
  input: VaultSearchInput,
): Promise<VaultSearchOutcome> {
  const limited = await narrowed(session, host, input);
  if (limited === null) return NOTHING;
  if (isOutcome(limited)) return limited;
  let made: unknown;
  try {
    made = await host.search(limited);
  } catch (error) {
    // The core says why in words an agent may read (no folders of the person's); it is logged too.
    loggedFallback(error, null, "agent");
    return {
      ok: false,
      code: "invalid",
      message: error instanceof Error ? error.message : "the search was refused",
    };
  }
  const read = check(VAULT_SEARCH_FOUND, made, "answer");
  if (!read.ok) {
    // A host that answers what the schema refuses is a fault to log, never to hand to the agent.
    loggedFallback(
      new UnexpectedError({
        message: `the search answer did not read, ${read.problem.path}: ${read.problem.message}`,
        part: "agent",
      }),
      null,
      "agent",
    );
    return {
      ok: false,
      code: "invalid",
      message: "the search answered something this gateway could not read",
    };
  }
  const found = read.value;
  const pointed = scopedPointed(session, found.pointed ?? []);
  const places = [...found.hits, ...pointed.flatMap((hit) => hit.blocks)];
  const { replies, failure } = await readHitBoards(session, places);
  // Not one board could be read: the agent is told why, as a session that has ended is.
  if (failure !== null && replies.size === 0) {
    return { ok: false, code: failure.code, message: failure.message };
  }
  const { hits, unread } = describedHits(found, replies);
  return {
    ok: true,
    value: {
      total: found.total,
      reading: found.reading,
      hits,
      pointedTotal: Math.max(
        0,
        (found.pointedTotal ?? 0) - ((found.pointed?.length ?? 0) - pointed.length),
      ),
      pointed: describedPointed(pointed, replies),
      ...(unread > 0 ? { unreadBoards: unread } : {}),
    },
  };
}
