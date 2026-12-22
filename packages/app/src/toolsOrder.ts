/**
 * @module
 * Re-ordering the pinned tools inside the More tools panel (ADR-0465). The panel's "On the rail"
 * list holds the pinned tools in rail order under Select and Hand, which stays first and cannot be
 * moved. A tool is moved by dragging its row (the row glides and an insertion line shows where it
 * will land) or by the keyboard: Space picks it up, the arrows move it one place, Space drops it
 * and Escape puts it back. Every step is pure here, so the order, the words a screen reader hears
 * and the one command a drop ends in are proven without a screen. A drop, however long the
 * keyboard held the tool, is one `app.tool.reorder` call, so it is one step to undo.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Resting
 *   Resting --> Held: Space on a row
 *   Held --> Held: Up or Down moves it one place
 *   Held --> Resting: Space drops (one app.tool.reorder)
 *   Held --> Resting: Escape puts it back
 *   Resting --> Resting: drag and drop (one app.tool.reorder)
 * ```
 */
import { FIXED_SLOT, MAX_PINNED } from "./railLayout.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * The most undone reorders kept while the panel is open.
 */
export const MAX_ORDER_UNDO = 20;

/**
 * The tools the list can move: every pinned tool but Select and Hand, in rail order, each once,
 * at most one less than the rail's limit.
 */
export function movableTools(pinned: readonly string[]): string[] {
  const seen = new Set<string>();
  const tools: string[] = [];
  for (const id of pinned) {
    if (id === FIXED_SLOT || seen.has(id) || tools.length >= MAX_PINNED - 1) continue;
    seen.add(id);
    tools.push(id);
  }
  return tools;
}

/**
 * Where a tool picked up with the keyboard is: the tool, the place it came from and the order
 * as it stands now.
 */
export interface HeldTool {
  readonly id: string;
  readonly from: number;
  readonly order: readonly string[];
}

/**
 * Picks up `id` from `order`, or null for a tool the list does not hold.
 */
export function grabTool(order: readonly string[], id: string): HeldTool | null {
  const from = order.indexOf(id);
  return from < 0 ? null : { id, from, order: [...order] };
}

/**
 * The order with `id` taken out and put at place `to` (counted from 0 among the others), held
 * within the list. An id the order does not hold leaves it as it was.
 */
export function placedAt(order: readonly string[], id: string, to: number): string[] {
  if (!order.includes(id)) return [...order];
  const rest = order.filter((each) => each !== id);
  const place = Math.min(rest.length, Math.max(0, Number.isFinite(to) ? Math.trunc(to) : 0));
  return [...rest.slice(0, place), id, ...rest.slice(place)];
}

/**
 * The held tool one place up (-1) or down (1); at either end it stays.
 */
export function stepHeld(held: HeldTool, step: 1 | -1): HeldTool {
  const at = held.order.indexOf(held.id);
  const to = at + step;
  if (at < 0 || to < 0 || to >= held.order.length) return held;
  return { ...held, order: placedAt(held.order, held.id, to) };
}

/**
 * The place a tool dragged from row `from` takes when dropped `position` row `over` of an
 * order of `count` rows: its place among the others once it is lifted out.
 */
export function droppedAt(
  from: number,
  over: number,
  position: "before" | "after",
  count: number,
): number {
  const below = position === "after" ? over + 1 : over;
  const place = from < below ? below - 1 : below;
  return Math.max(0, Math.min(count - 1, place));
}

/**
 * The one command a finished move ends in: the whole rail, Select and Hand first.
 */
export function reorderCall(order: readonly string[]): PageCall {
  return { command: "app.tool.reorder", input: { tools: [FIXED_SLOT, ...order] } };
}

/**
 * Whether two orders hold the same tools in the same places.
 */
export function sameOrder(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, at) => id === second[at]);
}

/**
 * The words a screen reader hears at a step, as catalog keys with their values.
 */
export interface OrderSaying {
  readonly key: "tls.grabbed" | "tls.moved" | "tls.dropped" | "tls.canceled" | "tls.undone";
  readonly values: { readonly name: string; readonly place: number; readonly count: number };
}

/**
 * What to say for `id` at place `at` (counted from 0) of `count`: names the tool and its place
 * counted from 1.
 */
export function saying(
  key: OrderSaying["key"],
  name: string,
  at: number,
  count: number,
): OrderSaying {
  return { key, values: { name, place: at + 1, count } };
}

/**
 * What the list remembers between steps: the tool held in the air with the keyboard, and the
 * orders the drops replaced, newest last, for undo.
 */
export interface OrderState {
  readonly held: HeldTool | null;
  readonly undo: readonly (readonly string[])[];
}

/**
 * The list at rest.
 */
export const ORDER_AT_REST: OrderState = Object.freeze({ held: null, undo: Object.freeze([]) });

/**
 * A key the grip reacts to.
 */
export type OrderKey = "space" | "up" | "down" | "escape" | "blur" | "undo";

/**
 * What a step did: the new state, the one command to run, the words to say, and whether the
 * keyboard should walk to the grip `walk` places away (an arrow while nothing is held), and
 * whether the key was used at all.
 */
export interface OrderStep {
  readonly state: OrderState;
  readonly call: PageCall | null;
  readonly say: OrderSaying | null;
  readonly walk: -1 | 0 | 1;
  readonly used: boolean;
}

const UNUSED = (state: OrderState): OrderStep => ({
  state,
  call: null,
  say: null,
  walk: 0,
  used: false,
});

/**
 * The state after a drop that changed the order from `before`: that order is kept for undo, the
 * newest MAX_ORDER_UNDO of them.
 */
function afterDrop(
  state: OrderState,
  before: readonly string[],
  after: readonly string[],
): OrderState {
  if (sameOrder(before, after)) return { ...state, held: null };
  return { held: null, undo: [...state.undo.slice(-(MAX_ORDER_UNDO - 1)), [...before]] };
}

/**
 * Whether two lists hold the same tools, in any order.
 */
export function sameTools(first: readonly string[], second: readonly string[]): boolean {
  const own = new Set(first);
  return first.length === second.length && second.every((id) => own.has(id));
}

/**
 * One key on the grip of tool `id`, with `ids` the order on the rail now and `nameOf` the words
 * for a tool.
 */
export function keyStep(
  state: OrderState,
  ids: readonly string[],
  id: string,
  key: OrderKey,
  nameOf: (id: string) => string,
): OrderStep {
  const held = state.held;
  const say = (key: OrderSaying["key"], at: string, order: readonly string[]) =>
    saying(key, nameOf(at), order.indexOf(at), order.length);
  if (key === "space") {
    if (held === null) {
      const next = grabTool(ids, id);
      if (next === null) return UNUSED(state);
      return {
        ...UNUSED(state),
        state: { ...state, held: next },
        say: say("tls.grabbed", id, ids),
        used: true,
      };
    }
    return {
      state: afterDrop(state, ids, held.order),
      call: sameOrder(ids, held.order) ? null : reorderCall(held.order),
      say: say("tls.dropped", held.id, held.order),
      walk: 0,
      used: true,
    };
  }
  if (key === "escape" || key === "blur") {
    if (held === null || (key === "blur" && held.id !== id)) return UNUSED(state);
    return {
      ...UNUSED(state),
      state: { ...state, held: null },
      say: say("tls.canceled", held.id, ids),
      used: true,
    };
  }
  if (key === "up" || key === "down") {
    const step = key === "up" ? -1 : 1;
    if (held === null) return { ...UNUSED(state), walk: step, used: true };
    const next = stepHeld(held, step);
    return {
      ...UNUSED(state),
      state: { ...state, held: next },
      say: say("tls.moved", held.id, next.order),
      used: true,
    };
  }
  // Undo: the last drop's order comes back, when the tools are still the same ones.
  if (held !== null) return UNUSED(state);
  const previous = state.undo[state.undo.length - 1];
  if (previous === undefined) return UNUSED(state);
  const rest: OrderState = { held: null, undo: state.undo.slice(0, -1) };
  if (!sameTools(previous, ids)) return { ...UNUSED({ held: null, undo: [] }), used: true };
  const moved = previous.find((each, at) => each !== ids[at]) ?? previous[0] ?? id;
  return {
    state: rest,
    call: reorderCall(previous),
    say: say("tls.undone", moved, previous),
    walk: 0,
    used: true,
  };
}

/**
 * A row dragged from `dragged` and dropped `position` row `over`: the state after, the one
 * command, and the words. A drop that changes nothing runs nothing.
 */
export function dropStep(
  state: OrderState,
  ids: readonly string[],
  dragged: string,
  over: string,
  position: "before" | "after",
  nameOf: (id: string) => string,
): OrderStep {
  const from = ids.indexOf(dragged);
  const at = ids.indexOf(over);
  if (from < 0 || at < 0) return UNUSED(state);
  const order = placedAt(ids, dragged, droppedAt(from, at, position, ids.length));
  return {
    state: afterDrop(state, ids, order),
    call: sameOrder(ids, order) ? null : reorderCall(order),
    say: saying("tls.dropped", nameOf(dragged), order.indexOf(dragged), order.length),
    walk: 0,
    used: true,
  };
}
