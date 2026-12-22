/**
 * @module
 * The contents of a frame fade when the frame hides them or shows them again (#2478, design
 * specification 4.23, `frame.md` section 11, ADR-0492): the blocks a frame puts away leave the
 * spatial index, the selection and every hit test at once, but are still drawn for
 * `duration-swap` on `ease-standard`, fading from whole to nothing over the cover the frame draws
 * opaque at once, and the blocks a frame shows again fade in over its region. A ghost is only
 * what is drawn: nothing of it stays in the index, so a press, a marquee or a snap never finds
 * it. Under reduced motion there are no ghosts, and the contents leave and return at once.
 *
 * A change that would ghost more than `MOST_GHOSTS` blocks ghosts none, so hiding a frame that
 * holds thousands never costs a frame at 10,000 blocks. A frame hidden and shown again mid-fade
 * fades back from the share it is at. Time is given, never read, and a step reuses its list, so
 * a frame of ghosts allocates only the numbers it draws.
 *
 * ```mermaid
 * flowchart LR
 *   HIDE["frame hides its contents"] --> GHOST["each block: ghost from whole to 0"]
 *   SHOW["frame shows them again"] --> GHOST2["each block: ghost from 0 to whole"]
 *   GHOST --> STEP["each frame: eased opacity, drawn from the ghost layer"]
 *   GHOST2 --> STEP
 *   STEP -->|"after duration-swap"| DONE["hidden for good, or drawn whole"]
 * ```
 */
import type { Ease } from "./canvasMotion.ts";
import type { EnterLook } from "./blockEnters.ts";

/**
 * The motion a ghost runs on: its length in milliseconds (0 when motion is reduced) and its curve.
 */
export interface GhostMotion {
  readonly swapMs: number;
  readonly standard: Ease;
  /**
   * The curve of a block that leaves the board (`ease-exit`); `standard` when absent.
   */
  readonly exit?: Ease;
}

/**
 * The most blocks one change ghosts; a change to more shows them at once.
 */
export const MOST_GHOSTS = 300;

/**
 * Why a block fades out: a frame put it away (`hidden`, the block stays on the board and is only
 * kept undrawn once it has faded), or it left the board (`removed`, whoever kept its picture lets
 * it go once it has faded, #3031). The fade is the same; what ends it differs.
 */
export type GhostKind = "hidden" | "removed";

/**
 * One block's fade: the opacity it started at, the opacity it goes to, when it began, and why.
 */
interface Ghost {
  readonly from: number;
  readonly to: number;
  /**
   * When the fade began; a step moves it later when a frame was longer than `MOST_FRAME_SHARE` of
   * the fade, so the fade never loses more than that share to one frame.
   */
  start: number;
  /**
   * The clock at the last step that saw this ghost, or at its start.
   */
  seen: number;
  readonly kind: GhostKind;
}

/**
 * The share of a fade one frame may use up: a frame longer than that (a slow machine, a tab that
 * was hidden and drew nothing) counts as this much, so a fade is always drawn in at least two frames
 * and never skipped (#3744).
 */
export const MOST_FRAME_SHARE = 0.5;

/**
 * The opacity of `ghost` at `now`: eased between its ends, at its end once its time is up or the
 * clock is no number, at its start when the clock stepped back.
 */
function shareAt(ghost: Ghost, now: number, motion: GhostMotion): number {
  const elapsed = now - ghost.start;
  if (!Number.isFinite(elapsed) || !(motion.swapMs > 0) || elapsed >= motion.swapMs) {
    return ghost.to;
  }
  if (elapsed <= 0) return ghost.from;
  const curve = ghost.kind === "removed" ? motion.exit ?? motion.standard : motion.standard;
  const eased = curve(elapsed / motion.swapMs);
  return ghost.from + (ghost.to - ghost.from) * (Number.isFinite(eased) ? eased : 1);
}

/**
 * The blocks fading in or out of a frame that hid or showed its contents, by id.
 */
export class ContentGhosts {
  readonly #ghosts = new Map<string, Ghost>();
  readonly #landed: string[] = [];
  readonly #gone = new Set<string>();
  readonly #endedAs = new Map<string, GhostKind>();
  readonly #stacks = new Map<string, number>();

  /**
   * How many blocks are ghosts now.
   */
  get size(): number {
    return this.#ghosts.size;
  }

  /**
   * Whether block `id` is drawn as a ghost now.
   */
  has(id: string): boolean {
    return this.#ghosts.has(id);
  }

  /**
   * Starts block `id` fading to `to` (0 leaves for good, 1 comes back) from the opacity it is
   * drawn at; answers whether it ghosts. It does not when motion is reduced, the clock is no
   * number, or `MOST_GHOSTS` already ghost, so the block is shown or hidden at once. `kind` says
   * why a fade out is made, and is told back when it ends.
   */
  start(
    id: string,
    to: 0 | 1,
    now: number,
    motion: GhostMotion,
    kind: GhostKind = "hidden",
  ): boolean {
    if (!(motion.swapMs > 0) || !Number.isFinite(now)) return false;
    const was = this.#ghosts.get(id);
    if (was === undefined && this.#ghosts.size >= MOST_GHOSTS) return false;
    const from = was === undefined ? 1 - to : shareAt(was, now, motion);
    this.#ghosts.set(id, { from, to, start: now, seen: now, kind });
    return true;
  }

  /**
   * Starts every block of `shown` fading in and every block of `hidden` fading out, all or none: a
   * change that would leave more than `MOST_GHOSTS` ghosts, or that motion or the clock does not
   * allow, ghosts none, so a frame of hundreds of blocks never half fades and half jumps. The
   * blocks of `hidden` that do not fade are told through `undrawn` and are hidden at once.
   */
  change(
    shown: readonly string[],
    hidden: readonly string[],
    now: number,
    motion: GhostMotion,
    undrawn: (id: string) => void,
  ): boolean {
    const wanted = this.#ghosts.size + shown.length + hidden.length;
    const fades = motion.swapMs > 0 && Number.isFinite(now) && wanted <= MOST_GHOSTS;
    if (!fades) {
      this.#stacks.clear();
      for (const id of hidden) undrawn(id);
      return false;
    }
    for (const id of shown) this.start(id, 1, now, motion);
    for (const id of hidden) this.start(id, 0, now, motion);
    return true;
  }

  /**
   * Remembers where block `id` stacked in the index just before it left it, so its ghost is drawn
   * at that place (over the frame's cover) and not under every frame.
   */
  remember(id: string, stack: number | undefined): void {
    if (stack !== undefined) this.#stacks.set(id, stack);
  }

  /**
   * Where a ghost stacked in the index before it left it; nothing for a block that is no ghost.
   */
  stackOf(id: string): number | undefined {
    return this.#ghosts.has(id) ? this.#stacks.get(id) : undefined;
  }

  /**
   * How opaque block `id` is drawn at `now`: whole when it is no ghost.
   */
  alphaOf(id: string, now: number, motion: GhostMotion): number {
    const ghost = this.#ghosts.get(id);
    return ghost === undefined ? 1 : shareAt(ghost, now, motion);
  }

  /**
   * How a card ghost is drawn at `now`, in the card layer's own words (opacity and scale, which a
   * ghost never changes); `entering` when the block is no ghost.
   */
  lookOf(
    id: string,
    now: number,
    motion: GhostMotion,
    entering: EnterLook | undefined,
  ): EnterLook | undefined {
    const ghost = this.#ghosts.get(id);
    if (ghost === undefined) return entering;
    const alpha = shareAt(ghost, now, motion) * (entering?.alpha ?? 1);
    const scale = entering?.scale ?? 1;
    return ghost.kind === "removed" ? { alpha, scale, leaving: true } : { alpha, scale };
  }

  /**
   * Adds every ghost to `visible`, the fresh set an index query answered and the caller owns, so
   * the frame draws what has left the index. Nothing is copied.
   */
  within(visible: Set<string>): Set<string> {
    for (const id of this.#ghosts.keys()) visible.add(id);
    return visible;
  }

  /**
   * Moves every ghost to `now`: each one still fading is told through `touch` to be drawn again,
   * and the ids that landed are answered, `gone` naming those that faded out, which end here, and
   * `endedAs` telling why a gone one faded. The list and the set are reused by the next step, so a
   * caller reads them at once. A frame longer than half a fade counts as half a fade (#3744), and
   * the work is one comparison for each ghost.
   */
  step(
    now: number,
    motion: GhostMotion,
    touch: (id: string) => void,
  ): { readonly landed: readonly string[]; readonly gone: ReadonlySet<string> } {
    this.#landed.length = 0;
    const gone = this.#gone;
    gone.clear();
    this.#endedAs.clear();
    const mostAdvance = motion.swapMs * MOST_FRAME_SHARE;
    for (const [id, ghost] of this.#ghosts) {
      // A frame longer than the share a frame may use up pushes the start later by the excess.
      const advance = now - ghost.seen;
      if (advance > mostAdvance) ghost.start += advance - mostAdvance;
      if (Number.isFinite(now)) ghost.seen = now;
      const done = !(now - ghost.start < motion.swapMs) || !Number.isFinite(now);
      touch(id);
      if (!done) continue;
      this.#landed.push(id);
      if (ghost.to === 0) {
        gone.add(id);
        this.#endedAs.set(id, ghost.kind);
      }
    }
    for (const id of this.#landed) {
      this.#ghosts.delete(id);
      this.#stacks.delete(id);
    }
    return { landed: this.#landed, gone };
  }

  /**
   * Why block `id` faded out, for an id the last step answered as gone: `hidden` is kept undrawn,
   * `removed` is let go by whoever kept its picture. Nothing for any other id.
   */
  endedAs(id: string): GhostKind | undefined {
    return this.#endedAs.get(id);
  }

  /**
   * Ends block `id`'s fade, drawn as the board has it.
   */
  drop(id: string): void {
    this.#ghosts.delete(id);
    this.#stacks.delete(id);
  }

  /**
   * Ends every fade.
   */
  clear(): void {
    this.#ghosts.clear();
    this.#stacks.clear();
  }
}
