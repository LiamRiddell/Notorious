/**
 * @module
 * Where a step meets the board (agent chat step 9, docs/features/agent-chat.md sections 5.11 and
 * 5.27): what the board draws of the blocks a step names when the step is told (their kinds and a
 * few names), the outline a hovered row puts on them, and Show, which opens the step's board when
 * it is not on screen, selects the blocks that are still there, frames them above the chat's
 * inset and rings them with the halo. Every board call goes through the board's own host: the
 * selection is the board's own (`select`, as its other parts set it, never a `board.selection.set`
 * sent to the collaboration server, which has no selection and refuses it), the frame is the
 * registered command `app.view.fit_selection`, and none of it is UI-only. Show answers by name what it could not do and never throws: a board that is not in this
 * vault, or not drawn in time, is `boardGone`; blocks all removed since is `removed`.
 *
 * ```mermaid
 * flowchart TD
 *   SHOW["Show on a step"] --> ENTRY{"Board in this vault?"}
 *   ENTRY -->|"no"| GONE["boardGone"]
 *   ENTRY -->|"yes"| SCREEN{"On screen?"}
 *   SCREEN -->|"no"| OPEN["Open it, wait for its blocks"]
 *   OPEN -->|"not drawn in time"| GONE
 *   SCREEN -->|"yes"| HERE["Which blocks are still there?"]
 *   OPEN --> HERE
 *   HERE -->|"none"| REMOVED["removed: select nothing"]
 *   HERE -->|"some"| SELECT["host.select, app.view.fit_selection, halo"]
 * ```
 */
import { useAppStore } from "@notorious/app/plugin";
import type { KindCount } from "./chatContext.ts";
import { type ChatBoard, chatBoardFor, subscribeChatBoards } from "./chatBoards.ts";
import type { StepLine } from "./chatSession.ts";
import type { StepResolver } from "./chatStream.ts";

/**
 * The most kinds a step lists; more are left out, and the step then says "blocks".
 */
export const MAX_STEP_KINDS = 8;

/**
 * The most ids Show selects at once: the registered selection command's limit.
 */
export const MAX_SHOWN = 1_000;

/**
 * How long Show waits for a board it opened to be drawn, in milliseconds.
 */
export const SHOW_WAIT_MS = 4_000;

/**
 * What Show came to.
 */
export type ShowOutcome = "shown" | "removed" | "boardGone";

/**
 * The part of a board's host the resolver reads.
 */
type Readable = Pick<ChatBoard, "blocks" | "blockText">;

/**
 * Reads what `host` draws of the blocks `ids`: how many of each kind (most first) and the names
 * of the first two. One pass over the board's blocks, so a board of 10,000 costs a step what one
 * frame of its scan costs; null when there is no board to ask.
 */
export function boardResolver(host: Readable | null): StepResolver | undefined {
  const blocks = host?.blocks;
  if (host === null || blocks === undefined) return undefined;
  return (ids) => {
    const wanted = new Set(ids);
    const counts = new Map<string, number>();
    for (const block of blocks()) {
      if (wanted.has(block.id)) counts.set(block.kind, (counts.get(block.kind) ?? 0) + 1);
    }
    const kinds: KindCount[] = [...counts].sort((left, right) => right[1] - left[1]).slice(
      0,
      MAX_STEP_KINDS,
    );
    const names = ids.slice(0, 2).map((id) => host.blockText?.(id)?.title.trim() ?? "");
    return { kinds, names };
  };
}

/**
 * The ids of `step` that the board `host` still draws, in the step's order.
 */
export function idsStillThere(step: StepLine, host: Pick<ChatBoard, "blocks">): readonly string[] {
  const ids = step.about?.ids ?? [];
  if (ids.length === 0 || host.blocks === undefined) return [];
  const present = new Set<string>();
  for (const block of host.blocks()) present.add(block.id);
  return ids.filter((id) => present.has(id));
}

/**
 * Puts the chat's halo on the blocks of `step` while a row is hovered or pressed, or takes it
 * away. At most 200 blocks get a halo each and more are drawn as one outline of their bounds,
 * which the canvas decides; nothing happens for a board that is not on screen.
 */
export function outlineStep(step: StepLine, on: boolean): void {
  const board = step.board;
  if (typeof board !== "string") return;
  const host = chatBoardFor(board);
  if (host === null || host.halo === undefined) return;
  host.halo(on ? step.about?.ids ?? [] : [], "assistant");
}

/**
 * What Show reads of the window: the board shown, the vault's boards, how to open one, and the
 * boards the chat can reach.
 */
export interface ShowDeps {
  readonly host: (board: string) => ChatBoard | null;
  /**
   * Opens the board whose document id is `board`; false when the vault has none.
   */
  readonly open: (board: string) => boolean;
  /**
   * Calls `listener` when the boards the chat can reach change; answers the function that stops it.
   */
  readonly changes: (listener: () => void) => () => void;
  readonly waitMs: number;
}

/**
 * The window's own: the open boards, the app's tree and the app store's way to show a board.
 */
export function windowShowDeps(): ShowDeps {
  return {
    host: chatBoardFor,
    open: (board) => {
      const state = useAppStore.getState();
      const entry = state.app?.entries.find((each) =>
        each.kind === "board" && each.documentId === board
      );
      if (entry === undefined) return false;
      state.openBoard(entry);
      return true;
    },
    changes: subscribeChatBoards,
    waitMs: SHOW_WAIT_MS,
  };
}

/**
 * Waits until the board `board` is drawn with blocks (or `deps.waitMs` passes) and answers its
 * host, or null.
 */
function drawn(board: string, deps: ShowDeps): Promise<ChatBoard | null> {
  return new Promise((resolve) => {
    let stop = () => {};
    // A board that is open but holds nothing when the time is up is one whose blocks are all gone.
    const timer = setTimeout(() => {
      stop();
      resolve(deps.host(board));
    }, deps.waitMs);
    const check = (): void => {
      const host = deps.host(board);
      if (host === null || (host.blocks?.().length ?? 0) === 0) return;
      clearTimeout(timer);
      stop();
      resolve(host);
    };
    stop = deps.changes(check);
    check();
  });
}

/**
 * The host of `board` once it is on screen: at once when it is, else after opening it.
 */
async function hostFor(board: string, deps: ShowDeps): Promise<ChatBoard | null> {
  const here = deps.host(board);
  // A board that is open answers at once, even one with no blocks left: its blocks are loaded.
  if (here !== null) return here;
  if (!deps.open(board)) return null;
  return await drawn(board, deps);
}

/**
 * Shows `step` on its board: opens the board when it is not on screen, selects the blocks that are
 * still there, frames them and rings them. Answers by name what it came to and never throws or
 * rejects: any failure, in finding the board, opening it or running its commands, is handed to the
 * page's watchdog and reads as a board that could not be shown.
 */
export async function showStep(
  step: StepLine,
  deps: ShowDeps = windowShowDeps(),
): Promise<ShowOutcome> {
  const board = step.board;
  if (typeof board !== "string") return "boardGone";
  try {
    const host = await hostFor(board, deps);
    if (host === null) return "boardGone";
    const ids = idsStillThere(step, host).slice(0, MAX_SHOWN);
    if (ids.length === 0) return "removed";
    // The board's own selection, as its other parts set it. The `board.selection.set` command is not
    // sent: the board sends a command to the collaboration server as a change, which has no
    // selection to set and refuses it, so Show did nothing (#3844).
    if (host.select === undefined) return "boardGone";
    host.select(ids);
    host.command?.("app.view.fit_selection", {});
    host.halo?.(ids, "assistant");
    return "shown";
  } catch (error) {
    // The watchdog has it; the person is told the board could not be shown, not that blocks are gone.
    reportError(error);
    return "boardGone";
  }
}
