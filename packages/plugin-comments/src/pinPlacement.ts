/**
 * @module
 * Where each comment pin is drawn, worked out once a frame without touching a pin that has not
 * moved (#2926, #1819). A pin is a DOM element, and the browser takes about 6 microseconds of style
 * work for each element whose transform changes, so 10,000 pins in view cost 65 milliseconds a
 * frame however fast the script is: the board's pan and zoom fell to a frame a second. Three rules
 * keep a frame cheap:
 *
 * - Where each pin sits on the board is read from the scene once each time the blocks change
 *   (`arrange` for the threads, `refill` for the places), into typed arrays; a camera that moves
 *   only multiplies.
 * - A pin is written only when its place on screen changed, and hidden once when it leaves.
 * - Where more than `DENSE_PINS` pins are in view at once, the pins are grouped: one is drawn for
 *   each cell of a grid laid on the board (a cell is `CELL_SIZES` pin sizes on screen, in steps of
 *   two so the grid holds still while the camera pans and changes only as the zoom doubles), and the
 *   pin drawn says how many it stands for. The open pin comes first, then the pin the person is
 *   working with (the one with the keyboard, or opened last), then an unsent draft, an unread
 *   thread, a read one and a resolved one, so what a person is doing is never the pin left out.
 *   Under that many nothing is left out, so a board a person reads is drawn exactly as before.
 */
import { snapToDevicePixels } from "@notorious/ui";
import { type CommentAnchor, type PinLookup, pinPosition } from "@notorious/protocol";
import type { Camera } from "@notorious/app/plugin";
import { PIN_SIZE, pinInViewAt } from "./commentModel.ts";

/**
 * What is written to an element as an attribute.
 */
export interface PinAttributes {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * The element that draws a pin: its style is written, and it can be hidden.
 */
export interface PinElement {
  /**
   * The element inside, the pin's button, which holds the name a screen reader says and so takes
   * what is said about how many pins the pin stands for; a pin with none takes it itself.
   */
  readonly firstElementChild?: PinAttributes | null;
  readonly style: { setProperty(name: string, value: string): void };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * More pins than this in view and the pins are grouped, one to a cell. A few milliseconds of the
 * browser's style and raster work a frame (ADR-0519), so the board keeps its frame rate with the
 * rest of the scene.
 */
export const DENSE_PINS = 150;

/**
 * The pins in view must be this many or fewer before every pin is drawn again, so a board at the
 * edge of the rule does not flicker between the two: four fifths of `DENSE_PINS`.
 */
export const SPARSE_PINS = Math.floor(DENSE_PINS * 0.8);

/**
 * How wide a cell is on screen, in pins, before it is rounded up to a power of two of board units.
 * Between this and twice this, so at most about 400 pins are drawn in a 1,280 by 720 view.
 */
export const CELL_SIZES = 2;

/**
 * The ranks a pin is drawn in when its cell holds more than one, best first.
 */
export const RANK = Object.freeze({
  open: 0,
  current: 1,
  draft: 2,
  unread: 3,
  read: 4,
  resolved: 5,
});

/**
 * What the placement asks of the scene: the camera, the viewport and where the blocks are.
 */
export interface PlacementView {
  readonly camera: Camera;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly lookup: PinLookup;
}

/**
 * What the placement asks of the comments: the anchor of every thread and draft, how a pin ranks
 * when it shares a cell, and the words that say a pin stands for others.
 */
export interface PlacementSource {
  anchors(): ReadonlyMap<string, CommentAnchor>;
  rankOf(id: string): number;
  /**
   * The words for a pin that stands for `others` more pins, in the language shown.
   */
  standsFor(others: number): string;
}

/**
 * One pin's element and what was last written to it.
 */
interface PinState {
  readonly element: PinElement;
  x: number;
  y: number;
  /**
   * Whether the pin was last drawn detached, or null before it was drawn at all.
   */
  detached: boolean | null;
  /**
   * How many pins the pin was last drawn standing for, itself included; 0 before it was drawn.
   */
  stands: number;
  shown: boolean;
  seen: number;
}

/**
 * Every pin's place on the board, in the order the comments list them.
 */
interface Plan {
  readonly ids: readonly string[];
  readonly anchors: readonly CommentAnchor[];
  readonly boardX: Float64Array;
  readonly boardY: Float64Array;
  /**
   * 0 for a pin with no place, 1 for a pin on its anchor, 2 for one whose block or line is gone.
   */
  readonly kind: Uint8Array;
  readonly states: (PinState | undefined)[];
  readonly index: Map<string, number>;
  ranks: Uint8Array | null;
  /**
   * The pins on a block or a line the scene does not have yet and has no place for, which each
   * frame asks the scene for again until it answers: the blocks of a board come after its comments.
   */
  asked: number[];
}

/**
 * The cells of the grid for one plan and one size of cell: whether each pin wins its cell and how
 * many pins its cell holds.
 */
interface Cells {
  readonly plan: Plan;
  readonly level: number;
  readonly drawn: Uint8Array;
  readonly stands: Uint16Array;
}

/**
 * The key of a cell, from its two whole numbers, held within a million each way.
 */
function cellKey(column: number, row: number): number {
  const limit = 1_048_576;
  const across = Math.min(limit - 1, Math.max(-limit, column)) + limit;
  const down = Math.min(limit - 1, Math.max(-limit, row)) + limit;
  return across * 2_097_152 + down;
}

/**
 * The power of two, as an exponent, that a cell is in board units at `zoom`: the smallest that is at
 * least `CELL_SIZES` pins wide on screen. A zoom that is not a number above zero reads as the
 * widest cell the grid holds.
 */
export function cellLevel(zoom: number): number {
  if (!(zoom > 0) || !Number.isFinite(zoom)) return 30;
  const level = Math.ceil(Math.log2((CELL_SIZES * PIN_SIZE) / zoom));
  return Math.min(30, Math.max(-30, level));
}

/**
 * The pins' elements and where they are drawn.
 */
export class PinPlacement {
  readonly #source: PlacementSource;
  readonly #told: (thinned: boolean) => void;
  readonly #states = new Map<string, PinState>();
  #plan: Plan | null = null;
  #cells: Cells | null = null;
  #dense = false;
  #thinned = false;
  #generation = 0;
  #visible = new Set<PinState>();
  #scratch = new Int32Array(0);

  /**
   * `told` hears each time pins start or stop being left out of the drawing, so the person can be
   * told.
   */
  constructor(source: PlacementSource, told: (thinned: boolean) => void = () => {}) {
    this.#source = source;
    this.#told = told;
  }

  /**
   * Whether pins are being left out of the drawing because more are in view than can be told apart.
   */
  get thinned(): boolean {
    return this.#thinned;
  }

  /**
   * Whether some pins wait for a block or a line the scene does not have yet.
   */
  get waiting(): boolean {
    return (this.#plan?.asked.length ?? 0) > 0;
  }

  /**
   * Keeps the element that draws a pin, or lets it go for null. A pin that has no element is not
   * counted among the pins in view, and the cells are worked out afresh.
   */
  attach(id: string, element: PinElement | null): void {
    const known = this.#states.get(id);
    if (element === null) {
      if (known !== undefined) this.#forget(id, known);
      return;
    }
    if (known?.element === element) return;
    if (known !== undefined) this.#forget(id, known);
    const state: PinState = {
      element,
      x: Number.NaN,
      y: Number.NaN,
      detached: null,
      stands: 0,
      shown: false,
      seen: 0,
    };
    this.#states.set(id, state);
    this.#cells = null;
    const plan = this.#plan;
    const at = plan?.index.get(id);
    if (plan !== null && at !== undefined) plan.states[at] = state;
  }

  #forget(id: string, state: PinState): void {
    this.#states.delete(id);
    this.#visible.delete(state);
    this.#cells = null;
    const at = this.#plan?.index.get(id);
    if (this.#plan !== null && at !== undefined) this.#plan.states[at] = undefined;
  }

  /**
   * The threads changed: which pins there are, and so every pin's place on the board, is read again
   * at the next frame.
   */
  arrange(): void {
    this.#plan = null;
    this.#cells = null;
  }

  /**
   * The blocks were drawn somewhere else or at another size: where each pin sits is read again, and
   * which pins there are and how they rank stay. Nothing to read before the first frame.
   */
  refill(view: PlacementView | null): void {
    const plan = this.#plan;
    if (plan === null || view === null) {
      this.#plan = null;
      return;
    }
    plan.asked = [];
    for (let at = 0; at < plan.ids.length; at++) {
      const anchor = plan.anchors[at];
      if (anchor !== undefined) this.#fill(plan, at, anchor, view.lookup);
    }
    this.#cells = null;
  }

  /**
   * Stops asking the scene for the pins it has no place for: the blocks are not coming. They are asked
   * for again once the threads or the blocks change.
   */
  giveUp(): void {
    if (this.#plan !== null) this.#plan.asked = [];
  }

  /**
   * How the pins rank changed (one was opened, the keyboard came to one, a thread was read): the
   * cells are worked out afresh.
   */
  rerank(): void {
    if (this.#plan !== null) this.#plan.ranks = null;
    this.#cells = null;
  }

  /**
   * Draws the pins for the camera as it is now; every pin is hidden before the board is drawn.
   */
  place(view: PlacementView | null): void {
    if (view === null) {
      this.#hideAll();
      return;
    }
    const plan = this.#plan ?? this.#read(view);
    this.#plan = plan;
    this.#settle(plan, view);
    const drawn = this.#choose(plan, view);
    this.#draw(plan, view, drawn);
  }

  /**
   * Reads where every pin sits on the board.
   */
  #read(view: PlacementView): Plan {
    const anchors = this.#source.anchors();
    const count = anchors.size;
    const plan: Plan = {
      ids: [...anchors.keys()],
      anchors: [...anchors.values()],
      boardX: new Float64Array(count),
      boardY: new Float64Array(count),
      kind: new Uint8Array(count),
      states: [],
      index: new Map(),
      ranks: null,
      asked: [],
    };
    for (const [at, id] of plan.ids.entries()) {
      plan.index.set(id, at);
      plan.states.push(this.#states.get(id));
      const anchor = plan.anchors[at];
      if (anchor !== undefined) this.#fill(plan, at, anchor, view.lookup);
    }
    if (this.#scratch.length < count) this.#scratch = new Int32Array(count);
    return plan;
  }

  /**
   * Reads one pin's place on the board into the plan. A pin on a block or a line the scene has no
   * place for is asked again each frame; one whose block is gone and left its place is not, since a
   * block that comes back comes as a change that reads the pins again.
   */
  #fill(plan: Plan, at: number, anchor: CommentAnchor, lookup: PinLookup): void {
    const place = pinPosition(anchor, lookup);
    if (place === undefined || !Number.isFinite(place.x) || !Number.isFinite(place.y)) {
      plan.kind[at] = 0;
      if (anchor.type !== "board") plan.asked.push(at);
      return;
    }
    plan.boardX[at] = place.x;
    plan.boardY[at] = place.y;
    plan.kind[at] = place.detached ? 2 : 1;
  }

  /**
   * Asks the scene again for the pins it had no place for; one that it has one for now is placed,
   * and the cells are worked out afresh.
   */
  #settle(plan: Plan, view: PlacementView): void {
    if (plan.asked.length === 0) return;
    const asked = plan.asked;
    plan.asked = [];
    for (const at of asked) {
      const anchor = plan.anchors[at];
      if (anchor !== undefined) this.#fill(plan, at, anchor, view.lookup);
    }
    if (plan.asked.length < asked.length) this.#cells = null;
  }

  /**
   * The pins to draw this frame, as the first `count` of the scratch list. Only pins that have an
   * element count: a resolved thread the person hides, or every pin while they are hidden, has none.
   */
  #choose(plan: Plan, view: PlacementView): number {
    const { camera, viewport } = view;
    const scratch = this.#scratch;
    let inView = 0;
    for (let at = 0; at < plan.ids.length; at++) {
      if (plan.kind[at] === 0 || plan.states[at] === undefined) continue;
      const x = ((plan.boardX[at] ?? 0) - camera.x) * camera.zoom;
      const y = ((plan.boardY[at] ?? 0) - camera.y) * camera.zoom;
      if (pinInViewAt(x, y, viewport)) scratch[inView++] = at;
    }
    this.#dense = inView > (this.#dense ? SPARSE_PINS : DENSE_PINS);
    const kept = this.#dense ? this.#thin(plan, camera.zoom, inView) : inView;
    const thinned = kept < inView;
    if (thinned !== this.#thinned) {
      this.#thinned = thinned;
      this.#told(thinned);
    }
    return kept;
  }

  /**
   * Keeps, of the pins in view, the ones that win their cell.
   */
  #thin(plan: Plan, zoom: number, inView: number): number {
    const level = cellLevel(zoom);
    let cells = this.#cells;
    if (cells === null || cells.plan !== plan || cells.level !== level) {
      cells = this.#winners(plan, level);
      this.#cells = cells;
    }
    const scratch = this.#scratch;
    let kept = 0;
    for (let at = 0; at < inView; at++) {
      const pin = scratch[at] ?? 0;
      if (cells.drawn[pin] === 1) scratch[kept++] = pin;
    }
    return kept;
  }

  /**
   * One pin for each cell of the grid at `level`: the best ranked, the nearest to the cell's middle
   * among equals so neighbors sit apart, the one listed last among those. It also counts the pins
   * in each cell.
   */
  #winners(plan: Plan, level: number): Cells {
    // Ranks are worked out once for the plan; then one pass puts each pin with an element in its
    // cell, keeping the best and counting the rest, and a second turns the winners into flags.
    const ranks = plan.ranks ?? this.#rank(plan);
    plan.ranks = ranks;
    const cell = 2 ** level;
    const best = new Map<number, number>();
    const holds = new Map<number, number>();
    for (let at = 0; at < plan.ids.length; at++) {
      if (plan.kind[at] === 0 || plan.states[at] === undefined) continue;
      const key = cellKey(
        Math.floor((plan.boardX[at] ?? 0) / cell),
        Math.floor((plan.boardY[at] ?? 0) / cell),
      );
      holds.set(key, (holds.get(key) ?? 0) + 1);
      const held = best.get(key);
      if (held === undefined || this.#beats(plan, ranks, at, held, cell)) best.set(key, at);
    }
    const drawn = new Uint8Array(plan.ids.length);
    const stands = new Uint16Array(plan.ids.length);
    for (const [key, at] of best) {
      drawn[at] = 1;
      stands[at] = Math.min(65_535, holds.get(key) ?? 1);
    }
    return { plan, level, drawn, stands };
  }

  /**
   * Whether pin `at` takes a cell from pin `held`: by rank, then by being nearer the cell's middle.
   */
  #beats(plan: Plan, ranks: Uint8Array, at: number, held: number, cell: number): boolean {
    const better = (ranks[at] ?? 0) - (ranks[held] ?? 0);
    if (better !== 0) return better < 0;
    const away = (pin: number): number => {
      const x = (plan.boardX[pin] ?? 0) / cell;
      const y = (plan.boardY[pin] ?? 0) / cell;
      return (x - Math.floor(x) - 0.5) ** 2 + (y - Math.floor(y) - 0.5) ** 2;
    };
    const nearer = away(at) - away(held);
    return nearer !== 0 ? nearer < 0 : at > held;
  }

  #rank(plan: Plan): Uint8Array {
    const ranks = new Uint8Array(plan.ids.length);
    for (let at = 0; at < plan.ids.length; at++) {
      ranks[at] = this.#source.rankOf(plan.ids[at] ?? "");
    }
    return ranks;
  }

  /**
   * Writes the pins chosen and hides the ones drawn last frame and not this.
   */
  #draw(plan: Plan, view: PlacementView, count: number): void {
    const generation = ++this.#generation;
    const { camera } = view;
    const stands = this.#dense ? this.#cells?.stands : undefined;
    const next = new Set<PinState>();
    for (let at = 0; at < count; at++) {
      const pin = this.#scratch[at] ?? 0;
      const state = plan.states[pin];
      if (state === undefined) continue;
      state.seen = generation;
      next.add(state);
      const x = snapToDevicePixels(((plan.boardX[pin] ?? 0) - camera.x) * camera.zoom);
      const y = snapToDevicePixels(((plan.boardY[pin] ?? 0) - camera.y) * camera.zoom);
      this.#write(state, x, y, plan.kind[pin] === 2, stands?.[pin] ?? 1);
    }
    for (const state of this.#visible) {
      if (state.seen !== generation) this.#hide(state);
    }
    this.#visible = next;
  }

  #write(state: PinState, x: number, y: number, detached: boolean, stands: number): void {
    if (!state.shown) {
      state.element.removeAttribute("hidden");
      state.shown = true;
    }
    if (state.x !== x || state.y !== y) {
      state.element.style.setProperty("transform", `translate(${x}px, ${y}px)`);
      state.x = x;
      state.y = y;
    }
    if (state.detached !== detached) {
      if (detached) state.element.setAttribute("data-detached", "");
      else state.element.removeAttribute("data-detached");
      state.detached = detached;
    }
    if (state.stands !== stands) {
      this.#say(state, stands);
      state.stands = stands;
    }
  }

  /**
   * Says on a pin how many pins it stands for: a chip with the number and the words for a screen
   * reader, or neither for a pin that stands for itself alone.
   */
  #say(state: PinState, stands: number): void {
    const button = state.element.firstElementChild ?? state.element;
    if (stands > 1) {
      button.setAttribute("data-comment-stands", stands > 999 ? "999+" : String(stands));
      button.setAttribute("aria-description", this.#source.standsFor(stands - 1));
    } else if (state.stands > 1) {
      button.removeAttribute("data-comment-stands");
      button.removeAttribute("aria-description");
    }
  }

  #hide(state: PinState): void {
    if (!state.shown) return;
    state.element.setAttribute("hidden", "");
    state.shown = false;
    // A pin out of the drawing stands for no one.
    if (state.stands > 1) this.#say(state, 1);
    state.stands = 0;
  }

  #hideAll(): void {
    for (const state of this.#visible) this.#hide(state);
    this.#visible = new Set();
  }
}
