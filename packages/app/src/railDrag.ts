/// <reference lib="dom" />
/**
 * @module
 * Dragging a block kind from the tool rail onto the board (#534, #234, ADR-0214), as React Flow's
 * drag and drop example and a design tool's toolbar do: a press on a slot that adds blocks (a
 * sticky, a shape, a frame) or on one of its flyout's choices (a pink sticky), moved past
 * DRAG_THRESHOLD pixels, carries a translucent block under the pointer; let go over the board, it
 * runs `app.board.add` with the kind and the board point, so the block lands there in the slot's
 * choice, as one change agents can make too. Let go over the rail, the toolbar, the minimap or
 * outside the board, or Escape, and nothing is added. A press that does not travel is a click, as
 * before: it picks the tool.
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["Press on a slot or a choice"] -->|"moves 6 px"| DRAG["A ghost under the pointer"]
 *   PRESS -->|"lets go first"| CLICK["The click picks the tool, as before"]
 *   DRAG -->|"lets go over the board"| ADD["app.board.add { kind, at }"]
 *   DRAG -->|"Escape, or lets go over chrome"| NOTHING["Nothing is added"]
 * ```
 */
import { blockDefinition, type BlockKind, isBlockKind } from "@notorious/model/blocks";
import { prefersReducedMotion } from "./foldMotion.ts";
import { foreignEvent } from "./keyboard/eventOrigin.ts";
import { announceRailDropTarget } from "./railDropTarget.ts";
import { edgePanCall, edgePanDistance, edgePanVelocity, type EdgeSurface } from "./railEdgePan.ts";
import { GHOST_APPEAR, GHOST_DROP, GHOST_OPACITY, ghostBox, ghostFlight } from "./railGhost.ts";
import type { PageCall, RailSlot } from "./toolSlots.ts";

/**
 * How far a press must travel, in pixels, before it drags a block instead of clicking.
 */
export const DRAG_THRESHOLD = 6;

/**
 * A page point, as `clientX` and `clientY` read it.
 */
export interface ClientPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * What a press on the rail may drag: the kind of block, and the flyout choice it was pressed on,
 * if any.
 */
export interface DragSource {
  readonly slot: string;
  /**
   * The kind of block it adds, or null for a tool that only reorders on the rail (#207).
   */
  readonly kind: BlockKind | null;
  readonly variant: string | null;
  /**
   * Whether it was pressed on the slot's own button, which a drop on the rail moves (#207).
   */
  readonly rail?: boolean;
  /**
   * The id of a vault template a press on its card drags (#3431): a drop runs `app.template.place`
   * with the board point as its top start, and the ghost hangs from the pointer.
   */
  readonly template?: string;
  /**
   * The size in board units of what a template drag carries, read when the ghost is laid out; the
   * small default while it is unknown.
   */
  readonly size?: () => { readonly w: number; readonly h: number } | undefined;
}

/**
 * The slot whose own button `target` is inside, for a drag that only reorders the rail (#207);
 * null for anything else.
 */
export function reorderSource(target: EventTarget | null): DragSource | null {
  if (typeof Element === "undefined" || !(target instanceof Element)) return null;
  const id = target.closest<HTMLButtonElement>("button[data-tool]")?.dataset["tool"];
  return id === undefined ? null : { slot: id, kind: null, variant: null, rail: true };
}

/**
 * A button of the rail as a drop reads it: where it is on the page.
 */
export interface RailRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * The gap of the rail a pointer is over (#207): the number of buttons whose middle is above the
 * pointer, held after the first (Select and Hand stays first). Null when the pointer is not over
 * the rail's column, or above or below its buttons by more than half a button.
 */
export function railGap(rects: readonly RailRect[], at: ClientPoint): number | null {
  const first = rects[0];
  const last = rects[rects.length - 1];
  if (first === undefined || last === undefined) return null;
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return null;
  const left = Math.min(...rects.map((rect) => rect.left));
  const right = Math.max(...rects.map((rect) => rect.right));
  const half = (first.bottom - first.top) / 2;
  const across = at.x >= left && at.x <= right;
  if (!across || at.y < first.top - half || at.y > last.bottom + half) return null;
  const above = rects.filter((rect) => (rect.top + rect.bottom) / 2 < at.y).length;
  return Math.max(1, above);
}

/**
 * Where the insertion line of a gap is drawn: across the buttons, on the top edge of the button
 * the gap is before, or the bottom edge of the last one. Null for a gap past the buttons' count.
 */
export function gapLine(
  rects: readonly RailRect[],
  gap: number,
): { readonly y: number; readonly left: number; readonly right: number } | null {
  const left = Math.min(...rects.map((rect) => rect.left));
  const right = Math.max(...rects.map((rect) => rect.right));
  const before = rects[gap];
  if (before !== undefined) return { y: before.top, left, right };
  const last = rects[rects.length - 1];
  return last === undefined || gap !== rects.length ? null : { y: last.bottom, left, right };
}

/**
 * The kind of block a slot adds: its first tool that is a block kind, or null for a slot that adds
 * none (Select, the line tool, the pen's erasers).
 */
export function slotKind(slot: RailSlot | undefined): BlockKind | null {
  const tool = slot?.tools.find((each) => isBlockKind(each));
  return tool !== undefined && isBlockKind(tool) ? tool : null;
}

/**
 * What a press at `target` in the rail drags: a slot's button (`button[data-tool]`) drags its
 * kind in its kept choice, a flyout choice (`[data-flyout-item]`) its kind in that choice; null
 * for anything else, or a slot that adds no block.
 */
export function dragSource(
  target: EventTarget | null,
  slots: readonly RailSlot[],
  openSlot: string | null,
  chosen: Readonly<Record<string, string>>,
): DragSource | null {
  if (!(target instanceof Element)) return null;
  const item = target.closest<HTMLElement>("[data-flyout-item]");
  if (item !== null && openSlot !== null) {
    const kind = slotKind(slots.find((slot) => slot.id === openSlot));
    const variant = item.dataset["id"] ?? null;
    const offered = slots.find((slot) => slot.id === openSlot)?.variants
      .some((each) => each.id === variant && each.tool === undefined) === true;
    return kind === null || variant === null || !offered ? null : { slot: openSlot, kind, variant };
  }
  const button = target.closest<HTMLButtonElement>("button[data-tool]");
  const id = button?.dataset["tool"];
  if (id === undefined) return null;
  const kind = slotKind(slots.find((slot) => slot.id === id));
  // A slot's own button drags its kind in the choice it keeps (a pink sticky after one was picked).
  const kept = Object.hasOwn(chosen, id) ? chosen[id] ?? null : null;
  return kind === null ? null : { slot: id, kind, variant: kept, rail: true };
}

/**
 * Whether a press that started at `from` and is now at `at` has traveled far enough to drag.
 */
export function traveled(from: ClientPoint, at: ClientPoint): boolean {
  return Math.hypot(at.x - from.x, at.y - from.y) >= DRAG_THRESHOLD;
}

/**
 * What a drop runs: the add at the board point, in the choice dragged; nothing when the drop is
 * not over the board (`at` null) or not a number.
 */
export function dropCalls(source: DragSource, at: ClientPoint | null): readonly PageCall[] {
  if (source.template !== undefined) {
    return at === null || !Number.isFinite(at.x) || !Number.isFinite(at.y) ? [] : [{
      command: "app.template.place",
      input: { template: source.template, at: { x: at.x, y: at.y } },
    }];
  }
  if (source.kind === null || at === null || !Number.isFinite(at.x) || !Number.isFinite(at.y)) {
    return [];
  }
  const variant = source.variant === null ? {} : { variant: source.variant };
  return [{
    command: "app.board.add",
    input: { kind: source.kind, at: { x: at.x, y: at.y }, ...variant },
  }];
}

/**
 * What the drag reaches on the page: where the board is under a page point (null when the point
 * is over chrome or off the board), and running a call.
 */
export interface RailDragHost {
  boardAt(client: ClientPoint): ClientPoint | null;
  run(call: PageCall): void;
  /**
   * A drag of a rail button is over the rail at `client` (#207): shows the insertion line there,
   * or none for null.
   */
  railOver?(slot: string, client: ClientPoint | null): void;
  /**
   * A rail button is let go at `client`: moves it when the point is over the rail and answers
   * true, so nothing is added to the board.
   */
  railDrop?(slot: string, client: ClientPoint): boolean;
  /**
   * The scale of the board under a page point, in pixels to a board unit, for the ghost's size
   * (#1739); one when left out.
   */
  zoom?(client: ClientPoint): number;
  /**
   * The edges of the board on the page (#1739), so the view pans while the ghost is near one; the
   * view never pans when left out.
   */
  surface?(): EdgeSurface | null;
  /**
   * The ghost has appeared (true) or is gone (false), once each per drag (#3431): a drag from a
   * dialog hides the dialog while it lasts.
   */
  dragging?(on: boolean): void;
}

/**
 * The size the ghost has when a kind names none: a small block's.
 */
const FALLBACK_SIZE = Object.freeze({ w: 48, h: 48 });

/**
 * One drag from the rail, from the press to the drop: the ghost it draws, the listeners it holds
 * on the window, and what it runs. `cancel` ends it with nothing added.
 */
export class RailDrag {
  readonly #source: DragSource;
  readonly #host: RailDragHost;
  readonly #from: ClientPoint;
  readonly #page: Document;
  #ghost: HTMLElement | null = null;
  #last: ClientPoint;
  #ended = false;
  #panning: number | null = null;
  readonly #stop = new AbortController();

  constructor(source: DragSource, from: ClientPoint, host: RailDragHost, page: Document) {
    this.#source = source;
    this.#from = from;
    this.#last = from;
    this.#host = host;
    this.#page = page;
    const signal = this.#stop.signal;
    const view = page.defaultView;
    view?.addEventListener("pointermove", (event) => this.move(event), { signal });
    view?.addEventListener("pointerup", (event) => this.drop(event), { signal });
    view?.addEventListener("pointercancel", () => this.cancel(), { signal });
    view?.addEventListener("blur", () => this.cancel(), { signal });
    view?.addEventListener("keydown", (event) => {
      if (foreignEvent(event) || event.key !== "Escape" || this.#ghost === null) return;
      // Escape ends the drag here, before the board's keys read it.
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    }, { signal, capture: true });
  }

  /**
   * Whether the press has become a drag.
   */
  get dragging(): boolean {
    return this.#ghost !== null;
  }

  /**
   * Follows the pointer: past the threshold the ghost appears, and it moves with the pointer.
   */
  move(event: { readonly clientX: number; readonly clientY: number }): void {
    if (this.#ended) return;
    const at = { x: event.clientX, y: event.clientY };
    if (this.#ghost === null && !traveled(this.#from, at)) return;
    const ghost = this.#ghost ?? this.#makeGhost();
    this.#place(ghost, at);
    this.#startPanning();
    if (this.#source.rail === true) this.#host.railOver?.(this.#source.slot, at);
  }

  /**
   * Lets go: over the board the block is added there; anywhere else nothing is. Answers whether
   * the press was a drag, so the click that follows is swallowed.
   */
  drop(event: { readonly clientX: number; readonly clientY: number }): boolean {
    if (this.#ended) return false;
    const dragged = this.#ghost !== null;
    const point = { x: event.clientX, y: event.clientY };
    const at = this.#host.boardAt(point);
    // Let go over the rail, a button moves to the gap under the pointer (#207).
    const moved = dragged && this.#source.rail === true &&
      this.#host.railDrop?.(this.#source.slot, point) === true;
    // On the board the ghost fades where it is; anywhere else it flies back to its source.
    this.#end(at !== null && !moved ? "drop" : "cancel", point);
    if (!dragged) return false;
    if (moved) return true;
    for (const call of dropCalls(this.#source, at)) this.#host.run(call);
    return true;
  }

  /**
   * Ends the drag with nothing added.
   */
  cancel(): void {
    this.#end("cancel", this.#last);
  }

  /**
   * Ends the drag: the listeners go at once, and the ghost leaves by its own motion, fading where it
   * was let go or flying back to the press, or at once under reduced motion.
   */
  #end(how: "drop" | "cancel", at: ClientPoint): void {
    if (this.#ended) return;
    this.#ended = true;
    if (this.#source.rail === true) this.#host.railOver?.(this.#source.slot, null);
    this.#stop.abort();
    this.#stopPanning();
    announceRailDropTarget(this.#page, null);
    this.#page.documentElement.style.removeProperty("cursor");
    const ghost = this.#ghost;
    this.#ghost = null;
    if (ghost === null) return;
    this.#host.dragging?.(false);
    const remove = () => ghost.remove();
    if (prefersReducedMotion() || typeof ghost.animate !== "function") return remove();
    const motion = how === "drop"
      ? GHOST_DROP
      : ghostFlight({ x: this.#from.x - at.x, y: this.#from.y - at.y });
    const flying = ghost.animate(motion.keyframes, { ...motion.options, fill: "forwards" });
    flying.finished.then(remove, remove);
  }

  /**
   * Sizes and places the ghost for the pointer at `at`: the block's own size at the board's zoom
   * over the board, the header's chip over chrome, and the cursor that says no drop there.
   */
  #place(ghost: HTMLElement, at: ClientPoint): void {
    this.#last = at;
    const target = this.#host.boardAt(at);
    const over = target !== null;
    // The frame the block will land in is tinted while the ghost is over the board.
    const adds = this.#source.kind !== null && this.#source.template === undefined;
    announceRailDropTarget(this.#page, adds ? target : null);
    const size = this.#source.template !== undefined
      ? this.#source.size?.() ?? FALLBACK_SIZE
      : this.#source.kind === null
      ? FALLBACK_SIZE
      : blockDefinition(this.#source.kind)?.defaultSize ?? FALLBACK_SIZE;
    const view = this.#page.defaultView;
    const box = ghostBox(at, size, this.#host.zoom?.(at) ?? 1, {
      board: over,
      window: { w: view?.innerWidth ?? 0, h: view?.innerHeight ?? 0 },
    }, this.#source.template === undefined ? "middle" : "start");
    ghost.dataset["ghostOver"] = over ? "board" : "chrome";
    ghost.style.left = `${box.left}px`;
    ghost.style.top = `${box.top}px`;
    ghost.style.width = `${box.width}px`;
    ghost.style.height = `${box.height}px`;
    this.#page.documentElement.style.cursor = over ? "" : "not-allowed";
  }

  /**
   * Starts the frames that pan the view toward an edge the ghost is near, once the drag has begun.
   */
  #startPanning(): void {
    const view = this.#page.defaultView;
    if (this.#panning !== null || view === null || this.#host.surface === undefined) return;
    let before = view.performance.now();
    const frame = (now: number) => {
      if (this.#ended) return;
      this.#panning = view.requestAnimationFrame(frame);
      const elapsed = now - before;
      before = now;
      this.#panToward(elapsed);
    };
    this.#panning = view.requestAnimationFrame(frame);
  }

  /**
   * Pans the view for a frame of `elapsed` milliseconds toward the edge the ghost is near, then
   * lays the ghost out again over what the view now shows. Nothing over chrome.
   */
  #panToward(elapsed: number): void {
    const surface = this.#host.surface?.() ?? null;
    if (surface === null || this.#ghost === null || this.#host.boardAt(this.#last) === null) return;
    const call = edgePanCall(edgePanDistance(edgePanVelocity(this.#last, surface), elapsed));
    if (call === null) return;
    this.#host.run(call);
    this.#place(this.#ghost, this.#last);
  }

  /**
   * Stops the frames that pan the view.
   */
  #stopPanning(): void {
    if (this.#panning !== null) this.#page.defaultView?.cancelAnimationFrame(this.#panning);
    this.#panning = null;
  }

  #makeGhost(): HTMLElement {
    const ghost = this.#page.createElement("div");
    ghost.setAttribute("aria-hidden", "true");
    ghost.dataset["railGhost"] = this.#source.template === undefined
      ? this.#source.kind ?? "tool"
      : "template";
    Object.assign(ghost.style, {
      position: "fixed",
      left: "0",
      top: "0",
      borderRadius: "var(--radius-md)",
      background: "var(--selection-fill-strong)",
      border: "1px solid var(--selection)",
      boxSizing: "border-box",
      opacity: String(GHOST_OPACITY),
      pointerEvents: "none",
      zIndex: "var(--z-overlay)",
    });
    this.#page.body.appendChild(ghost);
    this.#host.dragging?.(true);
    // It appears over duration-fast, unless the reader asks for no motion.
    if (!prefersReducedMotion() && typeof ghost.animate === "function") {
      ghost.animate(GHOST_APPEAR.keyframes, GHOST_APPEAR.options);
    }
    this.#ghost = ghost;
    return ghost;
  }
}

/**
 * The parts of the board's screen a drop never lands on: the rail, the title bar, the zoom and
 * minimap, the people, the context toolbar, a menu and a dialog.
 */
const CHROME = "[data-region], [role='toolbar'], [role='menu'], [role='dialog']";

/**
 * The board point a drop at `client` lands on: the point under it when the element there is the
 * board's surface or a block on it, null over chrome or off the board.
 */
export function boardDropPoint<Under extends { closest(selector: string): unknown }>(
  page: { elementFromPoint(x: number, y: number): Under | null },
  surface: { contains(other: Under): boolean } | null,
  client: ClientPoint,
  fromScreen: (client: ClientPoint) => ClientPoint | undefined,
): ClientPoint | null {
  if (surface === null || !Number.isFinite(client.x) || !Number.isFinite(client.y)) return null;
  const under = page.elementFromPoint(client.x, client.y);
  if (under === null || !surface.contains(under) || under.closest(CHROME) !== null) return null;
  return fromScreen(client) ?? null;
}
