/**
 * @module
 * The motion of Home's boards when the list changes (design 4.2.1 and 4.2.4, #1722, #1732): a board
 * added fades and scales in, one removed is held for one beat so it can leave, and the boards that
 * stay glide to their new place when a sort, a filter or a removal moves them. All of it is for a
 * person watching: under reduced motion a board is added with a fade, removed at once, and the rest
 * jump.
 *
 * ```mermaid
 * flowchart LR
 *   LIST["The boards, in order"] --> HELD["useHeldEntries: added, leaving"]
 *   HELD --> DRAW["Cards or rows, marked data-added or data-leaving"]
 *   DRAW --> GLIDE["useGlide: the ones that moved glide from where they were"]
 * ```
 */
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DURATION, EASING } from "@notorious/ui/motion";
import { CASCADE_STEPS } from "@notorious/ui";
import { prefersReducedMotion } from "./foldMotion.ts";

/**
 * The most boards that glide at once; the rest take their new place at once.
 */
export const GLIDE_LIMIT = 50;

/**
 * An entry held in its old place while it leaves.
 */
export interface Held<Entry> {
  readonly entry: Entry;
  readonly place: number;
}

/**
 * What a held list says about its boards: the boards to draw (the removed ones still in their old
 * place while they leave), the keys of those leaving, and the keys of those just added.
 */
export interface HeldEntries<Entry> {
  readonly shown: readonly Entry[];
  readonly leaving: ReadonlySet<string>;
  readonly added: ReadonlySet<string>;
}

/**
 * What changed between two lists: the keys of the entries that are new, and each entry that is
 * gone with the place it had.
 */
export function changesBetween<Entry>(
  before: readonly Entry[],
  now: readonly Entry[],
  keyOf: (entry: Entry) => string,
): { readonly arrived: readonly string[]; readonly removed: readonly Held<Entry>[] } {
  const live = new Set(now.map(keyOf));
  const was = new Set(before.map(keyOf));
  return {
    arrived: now.map(keyOf).filter((key) => !was.has(key)),
    removed: before.flatMap((entry, place) => live.has(keyOf(entry)) ? [] : [{ entry, place }]),
  };
}

/**
 * `entries` with each held entry put back at the place it had (the oldest place first, so the
 * others do not shift yet), unless the list has it again.
 */
export function withHeld<Entry>(
  entries: readonly Entry[],
  held: ReadonlyMap<string, Held<Entry>>,
  keyOf: (entry: Entry) => string,
): readonly Entry[] {
  // Nothing held: the list itself, so a draw with no change builds nothing (at 1,000 boards too).
  if (held.size === 0) return entries;
  const live = new Set(entries.map(keyOf));
  const shown = [...entries];
  const order = [...held].sort((one, other) => one[1].place - other[1].place);
  for (const [key, hold] of order) {
    if (live.has(key)) continue;
    shown.splice(Math.min(Math.max(hold.place, 0), shown.length), 0, hold.entry);
  }
  return shown;
}

/**
 * How far each entry that moved is from where it was, in pixels, at most `limit` of them: the
 * entries not at their old place by a pixel or more, in the order given. An entry with no old
 * place did not move.
 */
export function glideDeltas(
  was: ReadonlyMap<string, { readonly left: number; readonly top: number }>,
  now: ReadonlyMap<string, { readonly left: number; readonly top: number }>,
  limit: number,
): readonly { readonly key: string; readonly dx: number; readonly dy: number }[] {
  const moved: { key: string; dx: number; dy: number }[] = [];
  for (const [key, box] of now) {
    const old = was.get(key);
    if (old === undefined) continue;
    const dx = old.left - box.left;
    const dy = old.top - box.top;
    if (Number.isFinite(dx) && Number.isFinite(dy) && (Math.abs(dx) >= 1 || Math.abs(dy) >= 1)) {
      moved.push({ key, dx, dy });
    }
  }
  return moved.slice(0, Math.max(0, limit));
}

/**
 * Whether a project's opening cascade is still playing, and how to end it: true from the first draw
 * of `project` until the cascade's last card has settled (or `stop` is called), then false for good
 * until another project is drawn.
 */
export function useOpeningCascade(
  project: string,
): { readonly opening: boolean; readonly stop: () => void } {
  const [state, setState] = useState({ project, done: false });
  // Another project starts its own cascade; this is derived while drawing, never in an effect.
  if (state.project !== project) setState({ project, done: false });
  useEffect(() => {
    if (state.done) return undefined;
    const length = DURATION["duration-entrance"] + CASCADE_STEPS * DURATION["duration-stagger"];
    const timer = setTimeout(() => setState((held) => ({ ...held, done: true })), length);
    return () => clearTimeout(timer);
  }, [state.project, state.done]);
  return {
    opening: state.project === project && !state.done,
    stop: () => setState((held) => ({ ...held, done: true })),
  };
}

/**
 * Each card's step in the opening cascade, fixed at the first draw of the list that has any: the
 * first CASCADE_STEPS entries in the order they were first drawn. A step never changes after that
 * (changing a running animation's delay sends a settled card back to its start), so a sort or a
 * filter while the cascade plays moves no delay and ends nothing; an entry that comes later, or
 * returns after leaving (`arrived`, marked added), has none and appears plainly. After the
 * cascade (`opening` false) no entry has a step.
 */
export function useCascadeSteps<Entry>(
  opening: boolean,
  entries: readonly Entry[],
  keyOf: (entry: Entry) => string,
  arrived: ReadonlySet<string>,
): (key: string) => number | undefined {
  const fixed = useRef({ filled: false, steps: new Map<string, number>() });
  const held = fixed.current;
  if (opening && !held.filled && entries.length > 0) {
    held.filled = true;
    entries.slice(0, CASCADE_STEPS).forEach((entry, step) => held.steps.set(keyOf(entry), step));
  }
  for (const key of arrived) held.steps.delete(key);
  return (key) => opening ? held.steps.get(key) : undefined;
}

/**
 * An entry held in its old place while it leaves, with the batch of changes that held it.
 */
export interface HeldIn<Entry> extends Held<Entry> {
  readonly batch: number;
}

/**
 * What the held list keeps between draws: the list it last saw, the number of the last batch of
 * changes (a draw that added or removed anything is one batch, however many entries it moved), the
 * entries held in their old places and the keys marked added, each with the batch that put it there.
 */
export interface HoldState<Entry> {
  readonly before: readonly Entry[];
  readonly batch: number;
  readonly gone: ReadonlyMap<string, HeldIn<Entry>>;
  readonly added: ReadonlyMap<string, number>;
}

/**
 * The state of a list that has changed nothing yet.
 */
export function holdOf<Entry>(entries: readonly Entry[]): HoldState<Entry> {
  return { before: entries, batch: 0, gone: new Map(), added: new Map() };
}

/**
 * The state after drawing `entries`: a draw that adds or removes entries is one new batch that
 * marks every entry it added and holds every entry it removed (none under `reduced` motion), each
 * with that batch's number, so a key that leaves, returns and leaves again carries the newest
 * batch. A draw that adds or removes no entry gives the same state, so nothing draws again.
 */
export function holdStep<Entry>(
  state: HoldState<Entry>,
  entries: readonly Entry[],
  keyOf: (entry: Entry) => string,
  reduced: boolean,
): HoldState<Entry> {
  if (state.before === entries) return state;
  // The same boards in the same order in another array (a parent that drew again) are the state
  // itself: found by one pass that builds nothing, before any set is made.
  if (state.before.length === entries.length) {
    const { before } = state;
    let same = true;
    for (let at = 0; same && at < before.length; at += 1) {
      const one = before[at];
      const other = entries[at];
      same = one !== undefined && other !== undefined && keyOf(one) === keyOf(other);
    }
    if (same) return state;
  }
  const { arrived, removed } = changesBetween(state.before, entries, keyOf);
  // The same entries in the same order, in another array, change nothing: the state itself. In
  // another order (a sort) the list seen last is the new one, so a board removed next is held at
  // the place it has on screen, not the place it had before the sort.
  if (arrived.length === 0 && removed.length === 0) {
    const keys = entries.map(keyOf);
    const sameOrder = state.before.length === keys.length &&
      state.before.every((entry, at) => keyOf(entry) === keys[at]);
    return sameOrder ? state : { ...state, before: entries };
  }
  const holds = reduced ? [] : removed;
  if (arrived.length === 0 && holds.length === 0) return { ...state, before: entries };
  const batch = state.batch + 1;
  return {
    before: entries,
    batch,
    added: arrived.length === 0
      ? state.added
      : new Map([...state.added, ...arrived.map((key) => [key, batch] as const)]),
    gone: holds.length === 0 ? state.gone : new Map([
      ...state.gone,
      ...holds.map((hold) => [keyOf(hold.entry), { ...hold, batch }] as const),
    ]),
  };
}

/**
 * The state once a batch's time is up: every key of `which` that the batch `batch` put there is
 * dropped in one step, and a key a newer batch has put there since stays for its own time. The
 * same state when nothing is dropped.
 */
export function holdExpired<Entry>(
  state: HoldState<Entry>,
  batch: number,
  which: "added" | "gone",
): HoldState<Entry> {
  if (which === "added") {
    const kept = [...state.added].filter(([, at]) => at !== batch);
    return kept.length === state.added.size ? state : { ...state, added: new Map(kept) };
  }
  const kept = [...state.gone].filter(([, hold]) => hold.batch !== batch);
  return kept.length === state.gone.size ? state : { ...state, gone: new Map(kept) };
}

/**
 * The timers a state still needs: for each batch that has added keys, one for them, and for each
 * batch that holds entries, one for those, unless `done` (the ones already started, as
 * `added:3` and `gone:3`) has it. Every batch is listed, so a held entry is never left inert for
 * good because two batches reached one draw.
 */
export function holdTimersDue<Entry>(
  state: HoldState<Entry>,
  done: ReadonlySet<string>,
): readonly { readonly batch: number; readonly which: "added" | "gone" }[] {
  const due = new Map<string, { batch: number; which: "added" | "gone" }>();
  for (const batch of state.added.values()) {
    if (!done.has(`added:${batch}`)) due.set(`added:${batch}`, { batch, which: "added" });
  }
  for (const hold of state.gone.values()) {
    if (!done.has(`gone:${hold.batch}`)) {
      due.set(`gone:${hold.batch}`, { batch: hold.batch, which: "gone" });
    }
  }
  return [...due.values()];
}

/**
 * The entries to draw: `entries`, plus each one that was removed since the last list held in its
 * old place for `duration-swap` with its key in `leaving`, and each one new since the last list
 * with its key in `added` for `duration-base`. The first list adds nothing (a project opening is
 * the cascade's), and under reduced motion nothing is held. What is held is worked out while
 * drawing the new list, never after it, so no draw reaches the page with the removed board already
 * gone and the others glide only once, when the hold ends. Each batch of changes has one timer for
 * its added keys and one for its held ones, however many entries it holds (Starred only at 1,000
 * boards is one change of about 990), and each timer ends with the list.
 */
export function useHeldEntries<Entry>(
  entries: readonly Entry[],
  keyOf: (entry: Entry) => string,
): HeldEntries<Entry> {
  const [state, setState] = useState(() => holdOf(entries));
  const current = holdStep(state, entries, keyOf, prefersReducedMotion());
  if (current !== state) setState(current);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const started = useRef(new Set<string>());
  useLayoutEffect(() => {
    // With nothing marked or held every timer has ended, so the record of them can go.
    if (current.added.size === 0 && current.gone.size === 0) started.current.clear();
    for (const { batch, which } of holdTimersDue(current, started.current)) {
      started.current.add(`${which}:${batch}`);
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        setState((kept) => holdExpired(kept, batch, which));
      }, DURATION[which === "added" ? "duration-base" : "duration-swap"]);
      timers.current.add(timer);
    }
  }, [current.added, current.gone]);
  // A timer still waiting when the list goes away is cleared, so it never sets state late.
  useEffect(() => {
    const waiting = timers.current;
    const done = started.current;
    return () => {
      for (const timer of waiting) clearTimeout(timer);
      waiting.clear();
      // A component shown again reschedules a batch whose timer was cleared here.
      done.clear();
    };
  }, []);
  const added = useMemo(() => new Set(current.added.keys()), [current.added]);
  const shown = withHeld(entries, current.gone, keyOf);
  // The keys that leave are only worked out while something is held.
  const leaving = useMemo(() => {
    if (current.gone.size === 0) return new Set<string>();
    const live = new Set(entries.map(keyOf));
    return new Set([...current.gone.keys()].filter((key) => !live.has(key)));
  }, [current.gone, entries, keyOf]);
  return { shown, leaving, added };
}

/**
 * Where an element is laid out, in the page's own coordinates, never moved by a transform or by
 * scrolling: its offsets added up the chain of offset parents. A glide's start and end are laid
 * out places, so a scroll between two draws and a glide still running do not skew them.
 */
function laidOutAt(element: HTMLElement): { readonly left: number; readonly top: number } {
  let left = 0;
  let top = 0;
  let at: Element | null = element;
  while (at instanceof HTMLElement) {
    left += at.offsetLeft;
    top += at.offsetTop;
    at = at.offsetParent;
  }
  return { left, top };
}

/**
 * How far a running glide (`glide`, the animation this hook started) has the element from its laid
 * out place now, as its transform says: nothing for an element that is not gliding. A CSS
 * animation or transition on the element is not a glide and moves nothing here.
 */
function glidingBy(
  element: HTMLElement,
  glide: Animation | undefined,
): { readonly x: number; readonly y: number } {
  if (glide === undefined || glide.playState !== "running") return { x: 0, y: 0 };
  const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
  return {
    x: Number.isFinite(matrix.m41) ? matrix.m41 : 0,
    y: Number.isFinite(matrix.m42) ? matrix.m42 : 0,
  };
}

/**
 * The keys of the boards an element draws, in the order drawn: read from the attributes, which
 * asks the page for no layout.
 */
function drawnKeys(root: HTMLElement): Map<string, HTMLElement> {
  const elements = new Map<string, HTMLElement>();
  for (const element of root.querySelectorAll<HTMLElement>("[data-entry]")) {
    elements.set(element.getAttribute("data-entry") ?? "", element);
  }
  return elements;
}

/**
 * Where each of `elements` is laid out now: the one read of layout a glide needs.
 */
function placesOf(
  elements: ReadonlyMap<string, HTMLElement>,
): Map<string, { left: number; top: number }> {
  const now = new Map<string, { left: number; top: number }>();
  for (const [key, element] of elements) now.set(key, laidOutAt(element));
  return now;
}

/**
 * Makes the boards that moved glide to their new place: when the order `signature` changed, each
 * board that is not where it was (at most GLIDE_LIMIT) is drawn from where it was seen last (its
 * old place, plus what a glide still running had left of it, so an interrupted glide goes on from
 * where it is) and eased to its new place over `duration-base` on `ease-out-soft`. Layout is read
 * only when the order or the set of boards drawn changed, and again when the container is resized
 * (a draw with nothing new asks the page for nothing). A first draw, a window resize that moves
 * boards, a scroll and reduced motion glide nothing.
 */
export function useGlide(container: RefObject<HTMLElement | null>, signature: string): void {
  const places = useRef<Map<string, { left: number; top: number }>>(new Map());
  const last = useRef<{ signature: string; drawn: string } | null>(null);
  const running = useRef(new Map<string, Animation>());
  useLayoutEffect(() => {
    const root = container.current;
    if (root === null) return;
    const elements = drawnKeys(root);
    const drawn = [...elements.keys()].join(",");
    // The same order and the same boards drawn: nothing moved that a glide cares about.
    if (last.current?.signature === signature && last.current.drawn === drawn) return;
    // Only a change of order glides: a first draw or a resize that moves boards does not.
    const reordered = last.current !== null && last.current.signature !== signature;
    const now = placesOf(elements);
    const was = new Map<string, { left: number; top: number }>();
    if (reordered) {
      for (const [key, place] of places.current) {
        const element = elements.get(key);
        const by = element === undefined
          ? { x: 0, y: 0 }
          : glidingBy(element, running.current.get(key));
        was.set(key, { left: place.left + by.x, top: place.top + by.y });
      }
    }
    const moved = reordered ? glideDeltas(was, now, GLIDE_LIMIT) : [];
    last.current = { signature, drawn };
    places.current = now;
    if (prefersReducedMotion()) return;
    // Each board starts at the offset it came from and eases to nothing, its own new place.
    for (const { key, dx, dy } of moved) {
      running.current.get(key)?.cancel();
      const glide = elements.get(key)?.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }],
        { duration: DURATION["duration-base"], easing: EASING["ease-out-soft"] },
      );
      if (glide !== undefined) {
        running.current.set(key, glide);
        // A glide that has ended or been canceled is forgotten, so the map holds only the running.
        const forget = () => {
          if (running.current.get(key) === glide) running.current.delete(key);
        };
        glide.onfinish = forget;
        glide.oncancel = forget;
      }
    }
  }, [container, signature]);
  // A draw with the same boards in the same order reads nothing, so a resize that moves them
  // refreshes the places here, the one other time layout is read.
  useLayoutEffect(() => {
    const root = container.current;
    if (root === null || typeof ResizeObserver !== "function") return undefined;
    const watcher = new ResizeObserver(() => {
      places.current = placesOf(drawnKeys(root));
    });
    watcher.observe(root.parentElement ?? root);
    return () => watcher.disconnect();
  }, [container]);
}

/**
 * The state of the wait that keeps a list drawn while its last board leaves: `key` names the list
 * (a project and a view), `count` how many boards it has, `lingering` whether the wait is on.
 */
export interface EmptyExit {
  readonly key: string;
  readonly count: number;
  readonly lingering: boolean;
}

/**
 * The wait after drawing a list of `count` boards for `key`: it starts when the same list went
 * from some boards to none (its last board removed, or the last starred one un-starred), so the
 * board that leaves can fade before the empty state replaces the list; a list that is another
 * one, that still has boards, or that is drawn under `reduced` motion has none.
 */
export function emptyExitStep(
  state: EmptyExit,
  key: string,
  count: number,
  reduced: boolean,
): EmptyExit {
  if (state.key === key && state.count === count) return state;
  const emptied = state.key === key && state.count > 0 && count === 0 && !reduced;
  return { key, count, lingering: emptied };
}

/**
 * Whether a list whose last board just left should still be drawn: true for `duration-swap` after
 * it went empty, which is the time the held board takes to leave, then false.
 */
export function useEmptyExit(key: string, count: number): boolean {
  const [state, setState] = useState<EmptyExit>({ key, count, lingering: false });
  const next = emptyExitStep(state, key, count, prefersReducedMotion());
  if (next !== state) setState(next);
  useEffect(() => {
    if (!next.lingering) return undefined;
    const timer = setTimeout(
      () => setState((kept) => ({ ...kept, lingering: false })),
      DURATION["duration-swap"],
    );
    return () => clearTimeout(timer);
  }, [next.lingering, next.key]);
  return next.lingering;
}
