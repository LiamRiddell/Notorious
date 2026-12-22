/**
 * @module
 * Fixtures for the chat context's tests: a vault, a board with blocks of several kinds and a
 * selection, and helpers that derive the chips from them. Ids are plain and valid unless a test
 * makes them hostile.
 */
import { BLOCK_KINDS } from "@notorious/protocol";
import {
  type ContextBlock,
  type ContextBoard,
  type ContextInput,
  deriveContext,
  type DerivedContext,
} from "../src/chatContext.ts";
import { type ContextState, INITIAL_CONTEXT } from "../src/chatContextState.ts";

/**
 * The known kinds, as the page passes them.
 */
export const KNOWN: ReadonlySet<string> = new Set<string>(BLOCK_KINDS);

/**
 * The id of the fixture board.
 */
export const BOARD_ID = "01JB8Q0000000000000000BRD1";

/**
 * The id of another board in the fixture vault.
 */
export const OTHER_BOARD_ID = "01JB8Q0000000000000000BRD2";

/**
 * A block at (x, y) of 100 by 100, of `kind`.
 */
export function block(id: string, kind: string, x = 0, y = 0, w = 100, h = 100): ContextBlock {
  return { id, kind, x, y, w, h };
}

/**
 * A board named Planning with `blocks` and `selection`, in a project named Trips.
 */
export function board(
  blocks: readonly ContextBlock[],
  selection: readonly string[] = [],
): ContextBoard {
  return {
    id: BOARD_ID,
    name: "Planning",
    blocks,
    selection,
    project: { id: "1@1", name: "Trips" },
  };
}

/**
 * The window's context for `board`, in a vault named My vault with one other board.
 */
export function input(open: ContextBoard | null): ContextInput {
  return {
    vault: { id: "01JB8Q00000000000000000VLT", name: "My vault" },
    board: open,
    boards: new Map([[BOARD_ID, "Planning"], [OTHER_BOARD_ID, "Roadmap"]]),
  };
}

/**
 * `count` stickies named `s0`, `s1` and so on, laid out in a row.
 */
export function stickies(count: number): ContextBlock[] {
  return Array.from({ length: count }, (_, at) => block(`s${at}`, "sticky", at * 120, 0));
}

/**
 * The chips and send context for `open` under `state`.
 */
export function derive(
  open: ContextBoard | null,
  state: ContextState = INITIAL_CONTEXT,
): DerivedContext {
  return deriveContext(input(open), state, KNOWN);
}
