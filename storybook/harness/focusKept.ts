/// <reference lib="dom" />
/**
 * @module
 * The focus check (#3137, pitfall P12): the keyboard is never left on the page body after a
 * surface opens, closes or unmounts the control that held it (#3098, #3122, #3061, #3101, #3014).
 * A watch samples `document.activeElement` once a frame while a story draws and plays. A sample
 * where focus is on the body, and the last control that held it sat inside a surface that takes the
 * keyboard (a dialog, a menu, a list box) and is gone from the page, is a lost focus, named with
 * the control and the sample it happened at. A control that is still on the page and was blurred on
 * purpose is not. Plays that open and close a surface by keyboard call `expectFocusKept(opener)`,
 * which names where the keyboard has to be: the opener, or when it is gone a fallback region.
 * The rule reads samples, so it is tested on data.
 */
import { StoryCheckError } from "./assertions.ts";

/**
 * What one frame's sample of the keyboard looked like.
 */
export interface FocusSample {
  /**
   * The frame's number since the watch started, counted from 1; the step a problem names.
   */
  readonly step: number;
  /**
   * Whether the keyboard is on the page body, or nowhere.
   */
  readonly onBody: boolean;
  /**
   * The control that held the keyboard last, as short text, or null when none did yet.
   */
  readonly last: string | null;
  /**
   * Whether that control sat inside a surface that takes the keyboard.
   */
  readonly lastInSurface: boolean;
  /**
   * Whether that control is still on the page.
   */
  readonly lastConnected: boolean;
}

/**
 * The surfaces that take the keyboard: where focus is expected to stay while one is open.
 */
export const KEYBOARD_SURFACE_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="combobox"], ' +
  '[role="tablist"], [role="grid"], [data-surface]';

/**
 * The sentences that name each control that held the keyboard inside a surface and was removed
 * with the keyboard falling to the body, each once, with the step it was found at.
 */
export function focusLostProblems(samples: readonly FocusSample[]): string[] {
  const named = new Set<string>();
  const problems: string[] = [];
  for (const sample of samples) {
    if (!sample.onBody || sample.last === null || !sample.lastInSurface || sample.lastConnected) {
      continue;
    }
    const key = sample.last;
    if (named.has(key)) continue;
    named.add(key);
    problems.push(
      `the keyboard fell to the page body at step ${sample.step}: ${sample.last} held it inside a ` +
        "surface and was removed; move focus to the opener, or to the surface's fallback region, " +
        "before the control unmounts",
    );
  }
  return problems;
}

/**
 * Where the keyboard is after a surface closed, as the helper reads it.
 */
export interface FocusState {
  readonly onBody: boolean;
  readonly onOpener: boolean;
  readonly openerConnected: boolean;
  readonly inFallback: boolean;
}

/**
 * The sentence for a keyboard that is not where it has to be, or null when it is: on the opener
 * while the opener is on the page, else inside the fallback region; never the body.
 */
export function focusKeptProblem(state: FocusState, what: string): string | null {
  if (state.onBody) return `${what}: the keyboard is on the page body`;
  if (state.openerConnected) {
    return state.onOpener ? null : `${what}: the keyboard is not back on the opener`;
  }
  return state.inFallback
    ? null
    : `${what}: the opener is gone and the keyboard is outside the fallback region`;
}

/**
 * Whether an element is the page body or nothing.
 */
function isBody(element: Element | null): boolean {
  return element === null || element === element.ownerDocument.body;
}

/**
 * Where an element is, as short text.
 */
function pathOf(element: Element): string {
  const named = ["id", "role", "aria-label", "data-slot"].flatMap((name) => {
    const value = element.getAttribute(name);
    return value === null ? [] : [`${name}="${value.slice(0, 40)}"`];
  });
  return `<${element.localName}${named.length === 0 ? "" : " "}${named.join(" ")}>`;
}

/**
 * Checks, in a play, that the keyboard is back on `opener` while it is on the page, or inside
 * `fallback` (a region such as the board) when the opener was removed, and never on the body.
 * Throws a StoryCheckError naming `what` otherwise.
 */
export function expectFocusKept(opener: Element, what: string, fallback?: Element | null): void {
  const active = opener.ownerDocument.activeElement;
  const problem = focusKeptProblem({
    onBody: isBody(active),
    onOpener: active === opener,
    openerConnected: opener.isConnected,
    inFallback: fallback !== undefined && fallback !== null && active !== null &&
      fallback.contains(active),
  }, what);
  if (problem !== null) throw new StoryCheckError(problem);
}

/**
 * What a started watch gives back.
 */
export interface FocusWatch {
  /**
   * The problems found so far.
   */
  problems(): string[];
  /**
   * Stops sampling.
   */
  stop(): void;
}

/**
 * Starts sampling the keyboard once a frame in `page`.
 */
export function startFocusWatch(page: Document = document): FocusWatch {
  // One sample per frame: the last control that held the keyboard, and whether it is still here.
  const samples: FocusSample[] = [];
  let last: Element | null = null;
  let lastInSurface = false;
  let step = 0;
  let frame = 0;
  const sample = () => {
    step += 1;
    const active = page.activeElement;
    if (!isBody(active) && active !== null) {
      last = active;
      lastInSurface = active.closest(KEYBOARD_SURFACE_SELECTOR) !== null;
    }
    samples.push({
      step,
      onBody: isBody(active),
      last: last === null ? null : pathOf(last),
      lastInSurface,
      lastConnected: last?.isConnected ?? false,
    });
    frame = requestAnimationFrame(sample);
  };
  frame = requestAnimationFrame(sample);
  return {
    problems: () => focusLostProblems(samples),
    stop: () => cancelAnimationFrame(frame),
  };
}
