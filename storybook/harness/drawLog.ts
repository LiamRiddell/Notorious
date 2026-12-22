/**
 * @module
 * What the performance probe reads of how others' changes reach the screen (#270): each frame's
 * apply of the merged patch (when it started, how long it took, how many patches it merged), and
 * each kit card React drew (which and when). Others' changes reach the scene once a frame through
 * `frameBatchedSink`, as the board controller hands on the core's events (EventFrames), so a
 * story with twenty writers measures one apply a frame, not twenty.
 */
import { mergeParts } from "@notorious/protocol";
import type { FrameHost } from "../../packages/app/src/eventFrames.ts";
import type { ScenePatch, SceneSink } from "./fakeBoard/fakeBoardTypes.ts";

/**
 * One frame's apply of the patches queued in it.
 */
export interface FrameApply {
  readonly at: number;
  readonly ms: number;
  readonly patches: number;
}

/**
 * One kit card drawn by React.
 */
export interface CardDraw {
  readonly id: string;
  readonly at: number;
}

/**
 * The most entries each list keeps, so a long story cannot grow them without end.
 */
export const MOST_LOGGED = 20_000;

/**
 * The applies and card draws of the story on the page.
 */
export class DrawLog {
  readonly applies: FrameApply[] = [];
  readonly cards: CardDraw[] = [];

  apply(entry: FrameApply): void {
    if (this.applies.length < MOST_LOGGED) this.applies.push(entry);
  }

  card(id: string): void {
    if (this.cards.length < MOST_LOGGED) {
      this.cards.push({ id, at: performance.now() });
    }
  }

  clear(): void {
    this.applies.length = 0;
    this.cards.length = 0;
  }
}

/**
 * The page's one log: a story page draws one board.
 */
export const DRAW_LOG = new DrawLog();

/**
 * A sink that queues the board's patches and hands them on once a frame, merged, timing each
 * apply into `log`; a selection or a refusal hands on what is queued first, so they never
 * overtake a patch.
 */
export function frameBatchedSink(
  sink: SceneSink,
  host: FrameHost,
  log: DrawLog = DRAW_LOG,
): SceneSink {
  let queued: ScenePatch[] = [];
  let cancel: (() => void) | null = null;
  const flush = () => {
    cancel = null;
    const patches = queued;
    queued = [];
    const parts = mergeParts(patches);
    if (parts === null) return;
    // The board's layers come whole; the last patch that sent them has them now.
    const layers = patches.findLast((patch) => patch.layers !== undefined)
      ?.layers;
    // The board's tags come whole too (#231).
    const tags = patches.findLast((patch) => patch.tags !== undefined)?.tags;
    const at = performance.now();
    sink.apply({
      ...(layers === undefined ? {} : { layers }),
      ...(tags === undefined ? {} : { tags }),
      ...(parts.last.seq === undefined ? {} : { seq: parts.last.seq }),
      blocks: parts.blocks,
      removed: parts.removed,
      removedBy: parts.removedBy,
      connectors: parts.connectors,
      disconnected: parts.disconnected,
    });
    log.apply({ at, ms: performance.now() - at, patches: patches.length });
  };
  const flushNow = () => {
    cancel?.();
    flush();
  };
  return {
    apply(patch) {
      queued.push(patch);
      // At the start of the scene's next frame, as the board controller hands events on.
      if (cancel === null) cancel = host.beforeFrame(flush);
    },
    setSelection(ids) {
      flushNow();
      sink.setSelection(ids);
    },
    clearPending() {
      flushNow();
      sink.clearPending();
    },
  };
}
