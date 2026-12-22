/**
 * @module
 * The page's frame scheduler for a board's events (#270, docs/architecture/core.md, Fast from
 * the core to the screen): events from the core are queued and handed on once a frame, so twenty
 * agents writing to the board on screen cost the page one apply a frame, not twenty. Patches
 * queued in one frame become one merged patch holding each block's and connector's latest state
 * (`mergePatches`); the locks and who is here keep only their latest; Solve results keep the
 * latest for each note. A snapshot replaces the whole board, so it is handed on at once and
 * whatever was queued before it is dropped. While the page is hidden there are no animation
 * frames, so the queue is handed on by a timer instead and never grows past one board's worth.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core events"] --> QUEUE["EventFrames: queued"]
 *   QUEUE -->|"once a frame"| MERGE["one merged patch, latest locks,<br/>presence and results"]
 *   MERGE --> BOARD["Board controller: scene, cards, chrome"]
 *   CORE -->|"snapshot: at once"| BOARD
 * ```
 */
import { type BoardPatchView, mergeComments, mergeParts } from "@notorious/protocol";
import type { PageEvent } from "./bridge.ts";

/**
 * The agent steps of a frame's patches, in order, as one patch's field; empty when none.
 */
function agentStepsOf(
  patches: readonly BoardPatchView[],
): { readonly agentSteps?: NonNullable<BoardPatchView["agentSteps"]> } {
  const steps = patches.flatMap((patch) => patch.agentSteps ?? []).slice(-10);
  return steps.length === 0 ? {} : { agentSteps: steps };
}

/**
 * The blocks any of `patches` says someone else changed (ADR-0166), or an agent did (#1715, when
 * `by` is "changedByAgents"), that are still on the board after them all, each once: a change by
 * someone else in a frame is not undone by the person's own change after it, which the person has
 * seen.
 */
function changedByOthersOf(
  patches: readonly BoardPatchView[],
  blocks: readonly { readonly id: string }[],
  by: "changedByOthers" | "changedByAgents" = "changedByOthers",
): string[] {
  const present = new Set(blocks.map((block) => block.id));
  const others = new Set<string>();
  for (const patch of patches) {
    for (const id of patch[by] ?? []) if (present.has(id)) others.add(id);
  }
  return [...others];
}

/**
 * The core's patches in the order they came, merged into one (`mergeParts`, `mergeComments`)
 * with the last start view and the last tags any of them carried and the last one's board and
 * number. Null for none; one is passed on as it is.
 */
export function mergePatches(patches: readonly BoardPatchView[]): BoardPatchView | null {
  if (patches.length === 1) return patches[0] ?? null;
  const parts = mergeParts(patches);
  if (parts === null) return null;
  let startView: BoardPatchView["startView"] = undefined;
  let tags: BoardPatchView["tags"] = undefined;
  let background: BoardPatchView["background"] = undefined;
  for (const patch of patches) {
    if (patch.startView !== undefined) startView = patch.startView;
    if (patch.background !== undefined) background = patch.background;
    if (patch.tags !== undefined) tags = patch.tags;
  }
  // The board's layers come whole in a patch that changed them; the last such patch has them now.
  let layers: BoardPatchView["layers"] = undefined;
  for (const patch of patches) if (patch.layers !== undefined) layers = patch.layers;
  const others = changedByOthersOf(patches, parts.blocks);
  const agents = changedByOthersOf(patches, parts.blocks, "changedByAgents");
  return {
    board: parts.last.board,
    seq: parts.last.seq,
    blocks: parts.blocks,
    removed: parts.removed,
    ...(parts.removedBy.length > 0 ? { removedBy: parts.removedBy } : {}),
    ...(others.length > 0 ? { changedByOthers: others } : {}),
    ...(agents.length > 0 ? { changedByAgents: agents } : {}),
    // Every agent step of the frame, in order, so none goes unnamed (#1738).
    ...agentStepsOf(patches),
    connectors: parts.connectors,
    disconnected: parts.disconnected,
    ...(startView === undefined ? {} : { startView }),
    ...(background === undefined ? {} : { background }),
    ...(layers === undefined ? {} : { layers }),
    ...(tags === undefined ? {} : { tags }),
    // A thread one patch of the frame added is kept when a later one carried none.
    ...mergeComments(patches),
  };
}

/**
 * How the queue waits for the next frame: an animation frame while the page is shown, a timer
 * while it is hidden. Tests give their own.
 */
export interface FrameClock {
  request(flush: () => void): () => void;
}

/**
 * How long a hidden page waits before handing on what it queued, in milliseconds.
 */
export const HIDDEN_FLUSH_MS = 100;

/**
 * The parts of the page the clock reads: whether it is hidden, and its animation frames.
 */
export interface FrameScope {
  readonly document?: { readonly visibilityState?: string };
  readonly requestAnimationFrame?: (callback: () => void) => number;
  readonly cancelAnimationFrame?: (frame: number) => void;
}

/**
 * A clock whose next frame is the end of the current task: where there are no animation frames
 * at all, and for tests that hand events on as they come.
 */
export function taskFrames(): FrameClock {
  return {
    request(flush) {
      let live = true;
      queueMicrotask(() => {
        if (live) flush();
      });
      return () => live = false;
    },
  };
}

/**
 * The page's own clock: animation frames while it is shown, a timer while it is hidden, and the
 * end of the current task where there are no animation frames at all.
 */
export function pageFrames(scope: FrameScope = globalThis): FrameClock {
  return {
    request(flush) {
      const request = scope.requestAnimationFrame;
      if (request === undefined) return taskFrames().request(flush);
      if (scope.document?.visibilityState === "hidden") {
        const timer = setTimeout(flush, HIDDEN_FLUSH_MS);
        return () => clearTimeout(timer);
      }
      const frame = request(() => flush());
      return () => scope.cancelAnimationFrame?.(frame);
    },
  };
}

/**
 * What runs work at the start of its next frame: the board's scene (`BoardScene.beforeFrame`).
 */
export interface FrameHost {
  beforeFrame(work: () => void): () => void;
}

/**
 * A clock whose frames are the scene's own (#270): queued events are handed on at the start of
 * the scene's next frame, so what they change is drawn, and its kit cards told, in that same
 * frame. Before the scene is up, or while the page is hidden, the page's own clock runs instead.
 */
export function sceneFrames(
  host: () => FrameHost | null,
  page: FrameClock = pageFrames(),
  scope: FrameScope = globalThis,
): FrameClock {
  return {
    request(flush) {
      const scene = host();
      if (scene === null || scope.document?.visibilityState === "hidden") {
        return page.request(flush);
      }
      return scene.beforeFrame(flush);
    },
  };
}

/**
 * Whether an event replaces the whole board: handed on at once, dropping what was queued.
 */
function replacesBoard(event: PageEvent): boolean {
  return event.name === "board.snapshot" || event.name === "board.reloaded";
}

/**
 * The most events a queue holds before it hands them on without waiting for the frame, so a
 * flood never holds more than this in memory.
 */
export const MOST_QUEUED = 10_000;

/**
 * A board's events, queued and handed on once a frame.
 */
export class EventFrames {
  readonly #deliver: (events: readonly PageEvent[]) => void;
  readonly #clock: FrameClock;
  #queued: PageEvent[] = [];
  #cancel: (() => void) | null = null;
  #closed = false;

  /**
   * A queue handing its events to `deliver`, in the order they came, once a frame.
   */
  constructor(deliver: (events: readonly PageEvent[]) => void, clock: FrameClock = pageFrames()) {
    this.#deliver = deliver;
    this.#clock = clock;
  }

  /**
   * Queues an event for the next frame; a snapshot is handed on at once, after dropping what was
   * queued before it.
   */
  push(event: PageEvent): void {
    if (this.#closed) return;
    if (replacesBoard(event)) {
      this.#drop();
      this.#deliver([event]);
      return;
    }
    this.#queued.push(event);
    if (this.#queued.length >= MOST_QUEUED) {
      this.flush();
      return;
    }
    if (this.#cancel === null) this.#cancel = this.#clock.request(() => this.flush());
  }

  /**
   * Hands on everything queued now.
   */
  flush(): void {
    const queued = this.#queued;
    this.#drop();
    if (queued.length > 0 && !this.#closed) this.#deliver(queued);
  }

  /**
   * How many events wait for the next frame.
   */
  get waiting(): number {
    return this.#queued.length;
  }

  /**
   * Stops for good: what is queued is dropped and nothing more is handed on.
   */
  close(): void {
    this.#closed = true;
    this.#drop();
  }

  /**
   * Drops what is queued and the frame asked for.
   */
  #drop(): void {
    this.#queued = [];
    this.#cancel?.();
    this.#cancel = null;
  }
}
