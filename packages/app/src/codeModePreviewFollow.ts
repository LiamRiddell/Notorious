/**
 * @module
 * The board draws what a Code Mode preview would do (#3560, child of #3426): the core's app
 * snapshot lists the runs under way or lately ended (`codeModeRuns`), and the run that ended as a
 * preview names the blocks it would add, change and remove. This module reads the runs of the
 * board shown into the three lists of ids the scene outlines (`ChatSeams.showDifference`), and
 * takes the outlines away at once when the run leaves the feed, or when the board is left.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["App snapshot: codeModeRuns"] -->|"store"| FOLLOW["followPreviewDifference"]
 *   FOLLOW -->|"this board's preview runs"| SETS["added, changed, removed ids"]
 *   SETS --> SEAMS["scene.chat.showDifference"]
 *   SEAMS --> OVERLAY["Overlay outlines"]
 * ```
 */
import type { ChatSeams } from "@notorious/canvas";
import { useAppStore } from "./store/appStore.ts";

/**
 * The ids of a preview's difference, each kind apart.
 */
export interface PreviewSets {
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
}

/**
 * The part of a run this module reads.
 */
export interface PreviewRun {
  readonly phase: string;
  readonly preview?: {
    readonly board: string | null;
    readonly added: readonly string[];
    readonly changed: readonly string[];
    readonly removed: readonly string[];
  };
}

/**
 * What no preview would do.
 */
export const NO_PREVIEW: PreviewSets = Object.freeze({ added: [], changed: [], removed: [] });

/**
 * The difference the runs would make to `board`: the lists of every run that ended as a preview
 * of that board, joined. Runs of another board, runs still going and runs that failed add
 * nothing, and a board the snapshot does not name (null) is no board.
 */
export function previewSetsOf(runs: readonly PreviewRun[] | undefined, board: string): PreviewSets {
  const joined: { added: string[]; changed: string[]; removed: string[] } = {
    added: [],
    changed: [],
    removed: [],
  };
  for (const run of runs ?? []) {
    if (run.phase !== "preview" || run.preview === undefined || run.preview.board !== board) {
      continue;
    }
    joined.added.push(...run.preview.added);
    joined.changed.push(...run.preview.changed);
    joined.removed.push(...run.preview.removed);
  }
  return joined.added.length + joined.changed.length + joined.removed.length === 0
    ? NO_PREVIEW
    : joined;
}

/**
 * Keeps the scene's outlines in step with the app snapshot's runs for the board `board()` names,
 * now and at each change, and answers how to stop, which takes the outlines away and runs
 * `alongside`. A scene that fails to take the outlines hands the failure to the page's watchdog
 * and the board carries on without them.
 */
export function followPreviewDifference(
  chat: Pick<ChatSeams, "showDifference">,
  board: () => string,
  alongside: () => void,
): () => void {
  const show = () => {
    try {
      chat.showDifference(previewSetsOf(useAppStore.getState().app?.codeModeRuns, board()));
    } catch (thrown) {
      reportError(thrown);
    }
  };
  show();
  const stop = useAppStore.subscribe((state, before) => {
    if (state.app?.codeModeRuns !== before.app?.codeModeRuns) show();
  });
  return () => {
    stop();
    try {
      chat.showDifference(NO_PREVIEW);
    } catch (thrown) {
      reportError(thrown);
    }
    alongside();
  };
}
