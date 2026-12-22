/**
 * @module
 * What each dot-vote command does to a board's vote (#1010, ADR-0243): the checks (is a vote open,
 * is this block one the vote takes, may this writer end it) and the answer, apart from the actor
 * that sends messages and writes the counts. Every refusal names its code and says why in words.
 */
import type { Board } from "@notorious/model";
import { blockDefinition } from "@notorious/model/blocks";
import { type BlockKind, ITEM_ID_PATTERN, type RefusalCode } from "@notorious/protocol";
import type { VoteRequest } from "@notorious/commands";
import { type Facilitator, VoteTable } from "./voteTable.ts";

/**
 * How far up a block's frames a scope check looks; frames nest no deeper than this.
 */
const MAX_FRAME_DEPTH = 32;

/**
 * What a vote command did: a note for the writer, or a refusal. `write` holds the block counts to
 * save as one change, `null` for a block whose count is taken away; `changed` says everyone's
 * view of the vote changed.
 */
export type VoteOutcome =
  | {
    readonly ok: true;
    readonly note: string;
    readonly write: ReadonlyMap<string, number | null> | null;
  }
  | { readonly ok: false; readonly code: RefusalCode; readonly message: string };

/**
 * The writer that sent a vote command, and who else is on the board.
 */
export interface VoteWriter extends Facilitator {
  /**
   * Whether the writer that started the open vote is still on the board.
   */
  readonly facilitatorPresent: boolean;
}

/**
 * A refusal.
 */
function refuse(code: RefusalCode, message: string): VoteOutcome {
  return { ok: false, code, message };
}

/**
 * Whether `block` is `scope`, or inside it: the whole board takes every block, a frame takes what
 * it holds at any depth.
 */
export function inScope(board: Board, scope: string, block: string): boolean {
  if (scope === "board") return true;
  let at: string | null = block;
  for (let depth = 0; at !== null && depth < MAX_FRAME_DEPTH; depth++) {
    at = board.parentOf(at);
    if (at === scope) return true;
  }
  return false;
}

/**
 * Whether `kind` is one the vote takes.
 */
function takes(kinds: readonly BlockKind[], kind: string): boolean {
  return kinds.some((each) => each === kind);
}

/**
 * Starts a vote, clearing the counts the last one left in its scope.
 */
function start(
  board: Board,
  table: VoteTable,
  writer: VoteWriter,
  request: Extract<VoteRequest, { action: "start" }>,
): VoteOutcome {
  if (table.isOpen) return refuse("conflict", "a vote is already open on this board");
  if (request.scope !== "board") {
    const frame = board.block(request.scope);
    if (frame === undefined) return refuse("missing", `no block ${request.scope} to hold a vote`);
    if (blockDefinition(frame.kind)?.canContain !== true) {
      return refuse("invalid", `${request.scope} is not a frame, so it cannot hold a vote`);
    }
  }
  // The last vote's counts in this scope go: a new vote starts from none.
  const clear = new Map<string, number | null>();
  for (const [id, block] of board.blocks()) {
    if (block.votes !== undefined && inScope(board, request.scope, id)) clear.set(id, null);
  }
  table.start(writer, request.scope, request.kinds, request.dots);
  const where = request.scope === "board" ? "on the board" : "in the frame";
  return {
    ok: true,
    note: `vote started ${where}: ${request.dots} dots each`,
    write: clear.size === 0 ? null : clear,
  };
}

/**
 * Puts a dot on a block or takes one back.
 */
function dot(
  board: Board,
  table: VoteTable,
  writer: VoteWriter,
  request: Extract<VoteRequest, { action: "place" | "take" }>,
): VoteOutcome {
  const settings = table.settings;
  if (settings === null) return refuse("missing", "no vote is open on this board");
  const block = ITEM_ID_PATTERN.test(request.block) ? board.block(request.block) : undefined;
  if (block === undefined) return refuse("missing", `no block ${request.block} on this board`);
  if (request.action === "take") {
    if (table.take(writer.session, request.block) !== "ok") {
      return refuse("conflict", "you have no dot on that block");
    }
    return { ok: true, note: `${table.left(writer.session)} dots left`, write: null };
  }
  if (!takes(settings.kinds, block.kind) || !inScope(board, settings.scope, request.block)) {
    return refuse("invalid", `${request.block} is not something this vote takes dots on`);
  }
  if (table.place(writer.session, request.block) !== "ok") {
    return refuse("conflict", "you have no dots left");
  }
  return { ok: true, note: `${table.left(writer.session)} dots left`, write: null };
}

/**
 * Whether `writer` may end or cancel the open vote: the writer that started it, or any person
 * once that writer has left the board.
 */
function mayClose(table: VoteTable, writer: VoteWriter): boolean {
  const by = table.facilitator;
  if (by === null) return false;
  return by.session === writer.session || (!writer.facilitatorPresent && writer.kind === "person");
}

/**
 * Ends the vote with its counts, or cancels it with none.
 */
function close(
  board: Board,
  table: VoteTable,
  writer: VoteWriter,
  request: Extract<VoteRequest, { action: "end" | "cancel" }>,
): VoteOutcome {
  if (!table.isOpen) return refuse("missing", "no vote is open on this board");
  if (!mayClose(table, writer)) {
    return refuse(
      "not_allowed",
      `${table.facilitator?.name ?? "the facilitator"} started this vote`,
    );
  }
  if (request.action === "cancel") {
    table.close();
    return { ok: true, note: "vote canceled, no counts shown", write: null };
  }
  // Dots on blocks that were removed since are not counted.
  table.forget((id) => board.block(id) !== undefined);
  const totals = table.tally();
  table.close();
  let dots = 0;
  for (const count of totals.values()) dots += count;
  return {
    ok: true,
    note: `vote ended: ${dots} dots on ${totals.size} blocks`,
    write: totals.size === 0 ? null : totals,
  };
}

/**
 * Carries out one vote request for `writer` against the board's vote.
 */
export function runVote(
  board: Board,
  table: VoteTable,
  writer: VoteWriter,
  request: VoteRequest,
): VoteOutcome {
  switch (request.action) {
    case "start":
      return start(board, table, writer, request);
    case "place":
    case "take":
      return dot(board, table, writer, request);
    case "end":
    case "cancel":
      return close(board, table, writer, request);
  }
}
