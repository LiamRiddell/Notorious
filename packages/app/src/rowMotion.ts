/**
 * @module
 * The board's panels' rows as their lists change (design specification §4.7.4, #1711): a row new
 * to the list fades in from `space-1` above (`row.add`), a row taken away fades out where it was
 * (`row.remove`) and then its neighbors close the gap, and a row that stays glides from where it
 * was to its new place (`row.move`), by transform and opacity alone. Under reduced motion every
 * row is where it is at once.
 *
 * The panels draw only the rows on screen, so a row is new only when it is new to the list's data,
 * never when a scroll draws it; and a row is taken away only when the data lost it, never when a
 * scroll took it off the page. Every place is read from layout (`offsetTop`), never from a box a
 * running glide moves, and compared on screen around the draw, so a scroll the list makes to keep
 * the reader's place is never taken for a move.
 *
 * ```mermaid
 * flowchart LR
 *   DATA["The list's data changes"] --> DRAW["React draws the rows in view"]
 *   DRAW --> START["useRowMotionStart: where the list sat"]
 *   START --> KEEP["The list keeps the reader's place"]
 *   KEEP --> END["useRowMotionEnd: each row's place now"]
 *   END --> PLAN["planRowMotion: new, gone, moved"]
 *   PLAN --> ADD["row.add: fades in"]
 *   PLAN --> GONE["row.remove: a copy fades where it was"]
 *   PLAN --> MOVE["row.move: glides, after the copy when one left"]
 * ```
 */
import {
  DURATION,
  motion,
  type MotionForm,
  type MotionKind,
  motionPolicy,
} from "@notorious/ui/motion";
import { glideDeltas } from "./toastMotion.ts";

/**
 * The most rows one change moves; a bigger change (a filter, a board swapped) lands at once.
 */
export const MOST_ROWS_IN_MOTION = 64;

/**
 * The most rows a list's places are read for; a list drawing more has no row motion.
 */
export const MOST_ROWS_READ = 512;

/**
 * The attribute a leaving row's copy carries while it fades.
 */
export const ROW_LEAVING_ATTRIBUTE = "data-row-leaving";

/**
 * The attribute that names a row by its key, such as `data-row-key`.
 */
export type RowKeyAttribute = `data-${string}`;

/**
 * What a row's place is read from: its layout offsets, which no transform moves.
 */
export interface OffsetElement {
  readonly offsetTop: number;
  readonly offsetLeft: number;
  readonly offsetWidth: number;
  readonly offsetParent: unknown;
}

/**
 * A row drawn in a list: its key's attribute, its offsets and the animations it can run.
 */
export interface MotionRow extends OffsetElement {
  /**
   * Whether the element is on the page: a list that reuses its elements (the history graph) keeps
   * a row's element for another row, and a row still on the page leaves no copy.
   */
  readonly isConnected?: boolean;
  getAttribute(name: string): string | null;
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): RowAnimation;
  cloneNode(deep: boolean): unknown;
}

/**
 * The part of a running animation the rows use.
 */
export interface RowAnimation {
  cancel(): void;
  addEventListener(type: "finish" | "cancel", listener: () => void): void;
}

/**
 * The list the rows are drawn in: its rows, its place on screen and the copies it holds.
 */
export interface MotionList extends OffsetElement {
  readonly scrollTop: number;
  getBoundingClientRect(): { readonly top: number };
  querySelectorAll(selector: string): Iterable<unknown>;
}

/**
 * Puts a leaving row's copy in the list, answering whether it could.
 */
export type PutCopy = (copy: GhostRow) => boolean;

/**
 * Whether `value` is a row that can be read and moved.
 */
function isMotionRow(value: unknown): value is MotionRow {
  return isOffsetElement(value) && "getAttribute" in value && "animate" in value &&
    "cloneNode" in value && "offsetWidth" in value;
}

/**
 * Where a row is in its list, in layout pixels, and the element drawn there.
 */
export interface RowPlace {
  readonly row: MotionRow;
  readonly top: number;
  readonly left: number;
  readonly width: number;
}

/**
 * What one change does to the rows drawn: the keys that fade in, the keys whose copies fade out,
 * and how far each row that stays glides, in pixels from its new place.
 */
export interface RowMotionPlan {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly moved: ReadonlyMap<string, number>;
}

/**
 * A plan that moves nothing.
 */
export const STILL_PLAN: RowMotionPlan = Object.freeze({
  added: Object.freeze([]),
  removed: Object.freeze([]),
  moved: new Map<string, number>(),
});

/**
 * What a change is planned from: the rows' tops before and after (on one screen, so a scroll
 * between them is already taken out), and whether a key was in the data before and is now.
 */
export interface RowChange {
  readonly before: ReadonlyMap<string, number>;
  readonly after: ReadonlyMap<string, number>;
  readonly wasInData: (key: string) => boolean;
  readonly isInData: (key: string) => boolean;
}

/**
 * The plan for one change. A row drawn now and not before fades in only when the data did not
 * have it (else a scroll or the change drew it); a row drawn before and not now leaves only when
 * the data lost it. A change where no drawn row stays is the list replaced, which is the panel's
 * own swap, and a change too big to follow lands at once.
 */
export function planRowMotion(change: RowChange): RowMotionPlan {
  const { before, after } = change;
  const stayed = new Map<string, number>();
  for (const key of after.keys()) {
    const was = before.get(key);
    if (was !== undefined) stayed.set(key, was);
  }
  if (stayed.size === 0 && before.size > 0) return STILL_PLAN;
  const added = [...after.keys()].filter((key) => !before.has(key) && !change.wasInData(key));
  const removed = [...before.keys()].filter((key) => !after.has(key) && !change.isInData(key));
  const moved = glideDeltas(stayed, after);
  if (added.length + removed.length + moved.size > MOST_ROWS_IN_MOTION) return STILL_PLAN;
  return { added, removed, moved };
}

/**
 * The offset of `element` inside `list`, along `side`, from layout alone: summed up the offset
 * parents to the list, or, when the list is not one of them, both measured from the page.
 */
export function offsetWithin(
  element: OffsetElement,
  list: OffsetElement,
  side: "offsetTop" | "offsetLeft",
): number {
  let offset = 0;
  let at: OffsetElement = element;
  for (let depth = 0; depth < 64; depth++) {
    offset += at[side];
    const parent = at.offsetParent;
    if (parent === list) return offset;
    if (!isOffsetElement(parent)) break;
    at = parent;
  }
  return offset - pageOffset(list, side);
}

/**
 * The offset of `element` from the page, summed up its offset parents.
 */
function pageOffset(element: OffsetElement, side: "offsetTop" | "offsetLeft"): number {
  let offset = 0;
  let at: OffsetElement = element;
  for (let depth = 0; depth < 64; depth++) {
    offset += at[side];
    if (!isOffsetElement(at.offsetParent)) return offset;
    at = at.offsetParent;
  }
  return offset;
}

/**
 * Whether `value` has layout offsets: an element that is laid out.
 */
function isOffsetElement(value: unknown): value is OffsetElement {
  return typeof value === "object" && value !== null && "offsetTop" in value &&
    "offsetParent" in value;
}

/**
 * Each row drawn in `list`, by the key in its `attribute`, with its place; the first row wins a
 * key two rows share. Null when the list draws more rows than are read.
 */
export function rowPlaces(
  list: MotionList,
  attribute: RowKeyAttribute,
): Map<string, RowPlace> | null {
  const places = new Map<string, RowPlace>();
  let count = 0;
  for (const row of list.querySelectorAll(`[${attribute}]`)) {
    if (++count > MOST_ROWS_READ) return null;
    if (!isMotionRow(row)) continue;
    const key = row.getAttribute(attribute);
    if (key === null || key === "" || places.has(key)) continue;
    places.set(key, {
      row,
      top: offsetWithin(row, list, "offsetTop"),
      left: offsetWithin(row, list, "offsetLeft"),
      width: row.offsetWidth,
    });
  }
  return places;
}

/**
 * Where the top of `list`'s content sits on screen: its box less how far it is scrolled.
 */
export function contentOrigin(list: MotionList): number {
  return list.getBoundingClientRect().top - list.scrollTop;
}

/**
 * The tops of `places`, each moved by `shift`.
 */
export function topsOf(places: ReadonlyMap<string, RowPlace>, shift = 0): Map<string, number> {
  const tops = new Map<string, number>();
  for (const [key, place] of places) tops.set(key, place.top + shift);
  return tops;
}

/**
 * The form of motion `kind` takes under `reduced`, or null when it is a change at once.
 */
export function rowMotionForm(kind: MotionKind, reduced: boolean): MotionForm | null {
  const specification = motion(kind);
  const form = reduced ? specification.reduced : specification;
  return form.duration > 0 && form.keyframes.length > 0 ? form : null;
}

/**
 * The animation each row runs now, so a second change starts its own in place of the first.
 */
const running = new WeakMap<MotionRow, RowAnimation>();

/**
 * Runs `keyframes` on `row` with `options`, calling off the motion it ran before.
 */
function play(row: MotionRow, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
  running.get(row)?.cancel();
  const animation = row.animate(keyframes, options);
  running.set(row, animation);
  animation.addEventListener("finish", () => {
    if (running.get(row) === animation) running.delete(row);
  });
}

/**
 * The first frame of `form` at offset 0, so the row ends where its own styles put it (a hidden
 * layer stays dimmed) rather than at a written last frame.
 */
function fromFrame(form: MotionForm): Keyframe[] {
  const first = form.keyframes[0];
  return first === undefined ? [] : [{ ...first, offset: 0 }];
}

/**
 * The rows drawn before a change and after it, and the attribute their keys are in.
 */
export interface RowPlacesAround {
  readonly before: ReadonlyMap<string, RowPlace>;
  readonly after: ReadonlyMap<string, RowPlace>;
  readonly attribute: RowKeyAttribute;
  readonly put: PutCopy;
}

/**
 * Plays `plan`: the rows `after` holds fade in and glide, and a copy of each
 * row `before` held that left fades where it was, before the rows that stay close the gap.
 */
export function playRowMotion(
  plan: RowMotionPlan,
  places: RowPlacesAround,
  reduced: boolean = motionPolicy.reduced(),
): void {
  const { attribute, put } = places;
  const add = rowMotionForm("row.add", reduced);
  const remove = rowMotionForm("row.remove", reduced);
  const move = rowMotionForm("row.move", reduced);
  for (const key of add === null ? [] : plan.added) {
    const place = places.after.get(key);
    if (place !== undefined && add !== null) {
      play(place.row, fromFrame(add), { duration: add.duration, easing: add.easing });
    }
  }
  let left = 0;
  for (const key of remove === null ? [] : plan.removed) {
    const place = places.before.get(key);
    if (place !== undefined && remove !== null && leaveInList(place, remove, attribute, put)) {
      left++;
    }
  }
  // Neighbors close the gap once the row that left has faded, holding their old place till then.
  const delay = left > 0 ? DURATION["duration-swap"] : 0;
  for (const [key, delta] of move === null ? [] : plan.moved) {
    const place = places.after.get(key);
    if (place === undefined || move === null) continue;
    play(place.row, [{ transform: `translateY(${delta}px)`, offset: 0 }], {
      duration: move.duration,
      easing: move.easing,
      delay,
      fill: "backwards",
    });
  }
}

/**
 * What a leaving row's copy needs: its attributes, its style, its inner ids and a way off the page.
 */
export interface GhostRow {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  readonly style: Record<string, string> | CSSStyleDeclaration;
  querySelectorAll(selector: string): Iterable<{ removeAttribute(name: string): void }>;
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): RowAnimation;
  remove(): void;
}

/**
 * Whether `value` can be a leaving row's copy.
 */
function isGhost(value: unknown): value is GhostRow {
  return typeof value === "object" && value !== null && "setAttribute" in value &&
    "animate" in value && "remove" in value && "style" in value;
}

/**
 * Puts an inert copy of the row at `place` back in its list (`put`) where it was, fading out by `form`, then
 * takes it away; true when a copy was put there.
 */
export function leaveInList(
  place: RowPlace,
  form: MotionForm,
  attribute: RowKeyAttribute,
  put: PutCopy,
): boolean {
  if (place.row.isConnected === true) return false;
  const copy = place.row.cloneNode(true);
  if (!isGhost(copy)) return false;
  // The copy is a picture of the row: no key, no name, no ids, nothing that takes a press or a key.
  for (const name of [attribute, "id", "role", "tabindex", "aria-posinset", "aria-setsize"]) {
    copy.removeAttribute(name);
  }
  for (const inner of copy.querySelectorAll("[id]")) inner.removeAttribute("id");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  copy.setAttribute(ROW_LEAVING_ATTRIBUTE, "");
  Object.assign(copy.style, {
    position: "absolute",
    top: `${place.top}px`,
    left: `${place.left}px`,
    width: `${place.width}px`,
    margin: "0",
    pointerEvents: "none",
  });
  if (!put(copy)) return false;
  const animation = copy.animate(form.keyframes.map((frame) => ({ ...frame })), {
    duration: form.duration,
    easing: form.easing,
    fill: "forwards",
  });
  const gone = () => copy.remove();
  animation.addEventListener("finish", gone);
  animation.addEventListener("cancel", gone);
  return true;
}
