/**
 * @module
 * The frame strip of Home to a board with the bridge slowed (#3313, design specification 4.11):
 * what the page is asked to record, what a layout change is, and the verdict on a strip. Pure, so
 * tests hold the plan without an app.
 *
 * The run slows every answer the core gives the page by `BRIDGE_DELAY_MS` (the page's two bound
 * functions, wrapped before the page's own scripts run), opens a board from Home and records, in
 * each animation frame after the press, the rectangle of each landmark of the board's frame. A
 * landmark that moves or resizes after the first frame in which it was seen is a layout change,
 * and the strip passes when there is none.
 *
 * ```mermaid
 * flowchart LR
 *   SLOW["Wrap the bridge, 300 ms"] --> PRESS["Press the board's card"]
 *   PRESS --> FRAMES["Each frame: landmark rectangles"]
 *   FRAMES --> CHANGES["Rectangles that moved after first seen"]
 *   CHANGES --> VERDICT["Pass with none"]
 * ```
 */

/**
 * How long each answer from the core is held back before the page hears it, in milliseconds.
 */
export const BRIDGE_DELAY_MS = 300;

/**
 * How long the strip is watched after the press, in milliseconds.
 */
export const STRIP_WATCH_MS = 3_000;

/**
 * How long the zoom card's number takes to settle from a skeleton to its color, in milliseconds:
 * the `duration-swap` token (160 ms in `packages/ui/tokens/tokens.css`) the card's level uses.
 */
export const SWAP_DURATION_MS = 160;

/**
 * The most a rectangle may differ between two frames without counting as a change, in pixels:
 * a sub-pixel rounding, not a move.
 */
export const STRIP_TOLERANCE_PX = 0.5;

/**
 * The names and selectors of the landmarks of a board's frame the strip records. A landmark that
 * is not in the page in a frame is recorded as absent for that frame.
 */
export const LANDMARKS: Readonly<Record<string, string>> = Object.freeze({
  canvas: '[data-surface="board"] .nui-canvas',
  pending: "[data-pending-board]",
  rail: ".nui-tool-rail",
  zoom: ".nui-zoom-control",
  actions: ".nui-board-actions",
  presence: "[data-presence]",
  skeleton: "[data-skeleton]",
  home: '[role="tabpanel"][aria-label="Home"]',
});

/**
 * A rectangle in the page, in pixels.
 */
export interface StripRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * One animation frame of the strip: its time and the rectangle of each landmark in it, null for a
 * landmark that was not in the page.
 */
export interface StripFrame {
  readonly at: number;
  readonly landmarks: Readonly<Record<string, StripRectangle | null>>;
  /**
   * The words the zoom card shows in this frame, or null while the card is not in the page or
   * shows none (a skeleton). Absent in a strip recorded before the card's words were read.
   */
  readonly zoomText?: string | null | undefined;
  /**
   * The alpha of the zoom card's level color, from 0 (a skeleton) to 1, or null while the card
   * has no level. Absent in a strip recorded before the swap's timing was read (#3575).
   */
  readonly zoomAlpha?: number | null | undefined;
  /**
   * The duration, in milliseconds, of the color transition running on the zoom card's level in this
   * frame, read from the page's animations (exact, where alpha is only seen in steps), or null while
   * none runs.
   */
  readonly zoomSwapMs?: number | null | undefined;
}

/**
 * How long the zoom card's number took to go from a skeleton to its settled color, as the frames
 * can tell it: the true duration lies between `leastMs` and `mostMs`, because the swap began
 * between two frames and ended between two frames (#3575).
 */
export interface SwapTiming {
  readonly leastMs: number;
  readonly mostMs: number;
}

/**
 * A number the zoom card showed that it later replaced with another (#3372): a percent drawn as a
 * fact before the board arrived and then changed. `at` is milliseconds after the first frame.
 */
export interface NumberChange {
  readonly at: number;
  readonly from: string;
  readonly to: string;
}

/**
 * A landmark that moved or resized after it was first seen.
 */
export interface LayoutChange {
  readonly landmark: string;
  readonly at: number;
  readonly from: StripRectangle;
  readonly to: StripRectangle;
}

/**
 * The script that wraps the page's two bound functions so each answer comes `delay` milliseconds
 * late, run before the page's own scripts so the bridge captures the wrapped functions.
 */
export function slowBridgeScript(delay: number): string {
  const wait = Math.max(0, Math.trunc(Number.isFinite(delay) ? delay : 0));
  return `(() => {
    const NAMES = ["notoriousRequest", "notoriousEvents"];
    const wrap = (bindings) => new Proxy(bindings, {
      get(target, name, receiver) {
        const value = Reflect.get(target, name, target);
        if (typeof name !== "string" || !NAMES.includes(name) || typeof value !== "function") return value;
        return (...values) => Promise.resolve(Reflect.apply(value, target, values))
          .then((answer) => new Promise((resolve) => setTimeout(() => resolve(answer), ${wait})));
      },
    });
    if (globalThis.bindings !== undefined) {
      globalThis.bindings = wrap(globalThis.bindings);
      return;
    }
    let held;
    Object.defineProperty(globalThis, "bindings", {
      configurable: true,
      get: () => held,
      set: (bindings) => { held = bindings === undefined || bindings === null ? bindings : wrap(bindings); },
    });
  })()`;
}

/**
 * Whether a computed CSS color can be seen: its alpha is above zero, so a number drawn at any
 * partial alpha, as in the middle of a fade, counts as shown and only a fully transparent one does
 * not. A color with no alpha (`rgb(...)`) is opaque; one that is not a color is not visible. Plain
 * JavaScript with no outside names, because the page runs its source.
 */
export function colorIsVisible(color: string): boolean {
  if (typeof color !== "string") return false;
  const text = color.trim().toLowerCase();
  if (text === "transparent" || text === "") return false;
  // The alpha is after a slash (`rgb(0 0 0 / 40%)`) or the fourth part of `rgba(...)`.
  const alpha = /\/\s*([\d.]+%?)\s*\)$/.exec(text) ??
    /^rgba\((?:[^,]+,){3}\s*([\d.]+%?)\s*\)$/.exec(text);
  if (alpha === null) return /^(rgb|hsl|color|#)/.test(text);
  const written = alpha[1] ?? "0";
  const value = written.endsWith("%") ? parseFloat(written) / 100 : parseFloat(written);
  return value > 0;
}

/**
 * The alpha of a computed CSS color from 0 to 1: after a slash (`rgb(0 0 0 / 40%)`) or the fourth
 * part of `rgba(...)`, 1 for a color with none, 0 for `transparent` and null for text that is not a
 * color. Plain JavaScript with no outside names, because the page runs its source.
 */
export function colorAlpha(color: string): number | null {
  if (typeof color !== "string") return null;
  const text = color.trim().toLowerCase();
  if (text === "transparent") return 0;
  if (!/^(rgb|hsl|color|#)/.test(text)) return null;
  // A number with an optional sign, fraction, exponent and percent sign.
  const numberPattern = "([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?%?)";
  const found = new RegExp("/\\s*" + numberPattern + "\\s*\\)$").exec(text) ??
    new RegExp("^rgba\\((?:[^,]+,){3}\\s*" + numberPattern + "\\s*\\)$").exec(text);
  if (found === null) return 1;
  const written = found[1] ?? "0";
  const value = written.endsWith("%") ? parseFloat(written) / 100 : parseFloat(written);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
}

/**
 * The script that arms the strip: at the next release of a press the page records, in every
 * animation frame for `watch` milliseconds, the rectangle of each landmark, and keeps the frames
 * in `globalThis.notoriousStrip`.
 */
export function stripScript(watch: number): string {
  const selectors = JSON.stringify(LANDMARKS);
  // The recorder waits for the press's release so the first frame is the one the click causes.
  return `(() => addEventListener("pointerup", () => {
    const colorIsVisible = ${colorIsVisible.toString()};
    const colorAlpha = ${colorAlpha.toString()};
    const selectors = ${selectors};
    const strip = { frames: [], done: false, shifts: [] };
    globalThis.notoriousStrip = strip;
    try {
      new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries()) {
          strip.shifts.push({ at: entry.startTime, value: entry.value });
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch (error) {
      strip.shiftError = String(error);
    }
    const box = (element) => {
      if (element === null) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const started = performance.now();
    // One frame: read every landmark's rectangle, keep it and ask for the next until the time is up.
    const watch = (now) => {
      const landmarks = {};
      for (const [name, selector] of Object.entries(selectors)) {
        landmarks[name] = box(document.querySelector(selector));
      }
      const zoomCard = document.querySelector(selectors.zoom);
      // A level still pending keeps its number in the page but draws it transparent, over a bar:
      // that is a skeleton, not a number a person can read.
      const level = zoomCard === null ? null : zoomCard.querySelector("[data-level]");
      const seen = level !== null && colorIsVisible(getComputedStyle(level).color);
      const zoomText = zoomCard === null ? null : seen ? (level.textContent ?? "").trim() : "";
      const zoomAlpha = level === null ? null : colorAlpha(getComputedStyle(level).color);
      // The transition on the level's color: its duration is the token's, read without rounding.
      const motion = level === null ? [] : level.getAnimations().filter((each) => each.transitionProperty === "color");
      const duration = motion.length === 0 ? null : motion[0].effect.getComputedTiming().duration;
      const zoomSwapMs = typeof duration === "number" ? duration : null;
      strip.frames.push({ at: now, landmarks, zoomText, zoomAlpha, zoomSwapMs });
      if (now - started < ${Math.trunc(watch)}) requestAnimationFrame(watch);
      else strip.done = true;
    };
    requestAnimationFrame(watch);
  }, { capture: true, once: true }))()`;
}

/**
 * Whether two rectangles are the same place and size, within `STRIP_TOLERANCE_PX`.
 */
export function sameRectangle(left: StripRectangle, right: StripRectangle): boolean {
  return Math.abs(left.x - right.x) <= STRIP_TOLERANCE_PX &&
    Math.abs(left.y - right.y) <= STRIP_TOLERANCE_PX &&
    Math.abs(left.width - right.width) <= STRIP_TOLERANCE_PX &&
    Math.abs(left.height - right.height) <= STRIP_TOLERANCE_PX;
}

/**
 * The layout changes of a strip: each time a landmark that was in the page, with a size, is not
 * where it was in the frame before, unless it left the page in between (a screen that is replaced
 * is a new landmark, not a move). Landmarks are compared in the order the frames were taken.
 */
export function layoutChanges(frames: readonly StripFrame[]): LayoutChange[] {
  const changes: LayoutChange[] = [];
  const last = new Map<string, StripRectangle>();
  for (const frame of frames) {
    for (const [landmark, rectangle] of Object.entries(frame.landmarks)) {
      if (rectangle === null || rectangle.width <= 0 || rectangle.height <= 0) {
        last.delete(landmark);
        continue;
      }
      const before = last.get(landmark);
      if (before !== undefined && !sameRectangle(before, rectangle)) {
        changes.push({ landmark, at: frame.at, from: before, to: rectangle });
      }
      last.set(landmark, rectangle);
    }
  }
  return changes;
}

/**
 * The percent the zoom card shows in a frame, like "26%", or null while it shows no number.
 */
export function zoomPercent(frame: StripFrame): string | null {
  const found = /(?<!\d)\d{1,4}\s*%/.exec(frame.zoomText ?? "");
  return found === null ? null : found[0].replace(/\s+/g, "");
}

/**
 * Each time the zoom card's number changes: a card that shows no number until the board arrives
 * and then one that stays has none, while one that reads 100% and then 26% has one.
 */
export function numberChanges(frames: readonly StripFrame[]): NumberChange[] {
  const changes: NumberChange[] = [];
  let shown: string | null = null;
  for (const frame of frames) {
    const percent = zoomPercent(frame);
    if (percent === null) continue;
    if (shown !== null && shown !== percent) {
      changes.push({ at: frame.at - (frames[0]?.at ?? 0), from: shown, to: percent });
    }
    shown = percent;
  }
  return changes;
}

/**
 * What the zoom card's skeleton and number did wrong, in plain words: no number shown in any frame
 * after the board's canvas arrived, or a number that went back to a skeleton. Empty for a strip
 * recorded without the card's words (every frame's `zoomText` absent).
 */
export function zoomProblems(frames: readonly StripFrame[]): string[] {
  if (!frames.some((frame) => frame.zoomText !== undefined)) return [];
  const problems: string[] = [];
  const origin = frames[0]?.at ?? 0;
  let shown = false;
  let reported = false;
  for (const frame of frames) {
    if (zoomPercent(frame) !== null) {
      shown = true;
    } else if (shown && frame.zoomText === "" && !reported) {
      reported = true;
      problems.push(`the zoom card went back to a skeleton at ${Math.round(frame.at - origin)} ms`);
    }
  }
  if (!shown) problems.push("the zoom card never showed a number");
  return problems;
}

/**
 * What the zoom card showed in the first frame that had the card, for the report: its number, or
 * "skeleton" while it showed none, or null when the strip has no zoom card in any frame.
 */
export function firstZoomReading(frames: readonly StripFrame[]): string | null {
  const first = frames.find((frame) => frame.zoomText !== undefined && frame.zoomText !== null);
  return first === undefined ? null : (zoomPercent(first) ?? "skeleton");
}

/**
 * How many frames at the end of a strip must hold the same alpha for the swap to count as settled:
 * a fade cut off by the end of the strip changes in its last frames and so is not settled.
 */
export const SWAP_STABLE_FRAMES = 3;

/**
 * How many median frame steps the two bounds of a swap's duration may be apart for the frames to
 * say anything. The bounds are two frame gaps apart (the gap where the swap began and the gap where
 * it ended), so a run at its normal step is about two steps apart and a loaded machine, whose steps
 * are all wider, widens the limit in proportion; one dropped frame of 200 ms is far past it and
 * cannot hide an instant swap.
 */
export const SWAP_RESOLUTION_STEPS = 4;

/**
 * The median gap between two frames in time order, in milliseconds, or 0 with fewer than two.
 */
export function medianFrameStep(frames: readonly StripFrame[]): number {
  const times = frames.map((frame) => frame.at).filter((at) => Number.isFinite(at)).sort((
    earlier,
    later,
  ) => earlier - later);
  const gaps: number[] = [];
  for (let index = 1; index < times.length; index += 1) {
    gaps.push((times[index] ?? 0) - (times[index - 1] ?? 0));
  }
  gaps.sort((shorter, longer) => shorter - longer);
  return gaps[Math.floor(gaps.length / 2)] ?? 0;
}

/**
 * The frames that have a finite time and a finite alpha, in time order.
 */
function alphaSamples(frames: readonly StripFrame[]): { at: number; alpha: number }[] {
  const samples: { at: number; alpha: number }[] = [];
  for (const frame of frames) {
    const alpha = frame.zoomAlpha;
    if (typeof alpha === "number" && Number.isFinite(alpha) && Number.isFinite(frame.at)) {
      samples.push({ at: frame.at, alpha });
    }
  }
  return samples.sort((left, right) => left.at - right.at);
}

/**
 * How long the zoom card's number took to settle, read from the alpha of its level in each frame,
 * or null when fewer than two frames have alpha, the card was never a skeleton in a frame, never
 * left it, or had not settled when the strip ended. Settled means the last `SWAP_STABLE_FRAMES`
 * frames hold the same alpha (within a thousandth) and it is above zero; the swap is over at the
 * first frame of that run.
 *
 * The swap began between the last frame at alpha 0 and the first above it, and ended between the
 * frame before the settled run and its first frame, so its duration lies between the span from the
 * first visible frame to the frame before the settled one and the span from the last skeleton
 * frame to the settled one (#3575).
 */
export function swapTiming(frames: readonly StripFrame[]): SwapTiming | null {
  const samples = alphaSamples(frames);
  // The settled alpha is the last one seen; the run of frames that hold it is the settled run.
  const settled = samples.at(-1)?.alpha;
  if (settled === undefined || settled <= 0) return null;
  let settledAt = samples.length - 1;
  while (settledAt > 0 && Math.abs((samples[settledAt - 1]?.alpha ?? -1) - settled) <= 0.001) {
    settledAt -= 1;
  }
  if (samples.length - settledAt < SWAP_STABLE_FRAMES) return null;
  const lastSkeleton = samples.findLastIndex((sample, index) =>
    index < settledAt && sample.alpha <= 0
  );
  const firstVisible = samples.findIndex((sample) => sample.alpha > 0);
  const settledFrame = samples[settledAt];
  const before = samples[settledAt - 1];
  const skeleton = samples[lastSkeleton];
  const visible = samples[firstVisible];
  if (
    settledFrame === undefined || before === undefined || skeleton === undefined ||
    visible === undefined || firstVisible > settledAt
  ) return null;
  return {
    leastMs: Math.max(0, before.at - visible.at),
    mostMs: settledFrame.at - skeleton.at,
  };
}

/**
 * What the swap of the zoom card's number did wrong, in plain words: a number shown with no alpha
 * sampled (the check cannot run and says so), a card that never left its skeleton, one still
 * changing when the strip ended, frames too far apart to time the swap, or a duration that cannot
 * be `SWAP_DURATION_MS`. Empty when no number was shown at all (the zoom problems say so), and
 * when the card showed its number from the first frame (nothing swapped).
 */
export function swapProblems(frames: readonly StripFrame[]): string[] {
  // First the cases where the swap cannot be timed or did not happen, then the timing itself.
  const samples = alphaSamples(frames);
  const numberShown = frames.some((frame) => zoomPercent(frame) !== null);
  if (samples.length === 0) {
    return numberShown
      ? ["the zoom card showed a number but no alpha was sampled, so its swap could not be timed"]
      : [];
  }
  if (!samples.some((sample) => sample.alpha <= 0)) return [];
  if (!samples.some((sample) => sample.alpha > 0)) {
    return ["the zoom card's number never left its skeleton"];
  }
  // The swap began and ended between two frames each, so its duration lies between two figures.
  const timing = swapTiming(frames);
  if (timing === null) {
    return ["the zoom card's number was still changing when the strip ended, so it never settled"];
  }
  const limit = SWAP_RESOLUTION_STEPS * medianFrameStep(frames);
  if (timing.mostMs - timing.leastMs > limit) {
    return [
      `the frames were too far apart to time the zoom card's swap (${
        Math.round(timing.leastMs)
      } to ${Math.round(timing.mostMs)} ms)`,
    ];
  }
  return transitionProblems(frames, timing, limit);
}

/**
 * What the color transition of the zoom card's level did wrong: none was seen running while the
 * number swapped in (an instant swap), one ran for other than `SWAP_DURATION_MS`, or the number
 * was seen settling in less than half or more than the whole of it. The duration comes from the
 * page's animations, exact; the alpha seen in the frames is quantized to 8 bits and so reaches its
 * end a little before the transition does (an ease-out curve is within one step of its end in the
 * last quarter of its time), which is why it is only a bound.
 */
function transitionProblems(
  frames: readonly StripFrame[],
  timing: SwapTiming,
  limit: number,
): string[] {
  // Every transition duration the page reported, in any frame.
  const durations = frames.flatMap((frame) =>
    typeof frame.zoomSwapMs === "number" && Number.isFinite(frame.zoomSwapMs)
      ? [frame.zoomSwapMs]
      : []
  );
  if (durations.length === 0) {
    return ["no color transition was seen on the zoom card's number while it swapped in"];
  }
  const wrong = durations.find((duration) => Math.abs(duration - SWAP_DURATION_MS) > 1);
  if (wrong !== undefined) {
    return [
      `the zoom card's number swaps over ${
        Math.round(wrong)
      } ms, not the ${SWAP_DURATION_MS} ms of duration-swap`,
    ];
  }
  if (
    timing.mostMs < SWAP_DURATION_MS / 2 || timing.leastMs > SWAP_DURATION_MS + limit
  ) {
    return [
      `the zoom card's number was seen settling in ${Math.round(timing.leastMs)} to ${
        Math.round(timing.mostMs)
      } ms, which a ${SWAP_DURATION_MS} ms swap cannot do`,
    ];
  }
  return [];
}

/**
 * The frame times at which each landmark first appeared, relative to the first frame, for the
 * report: when the chrome arrives against when the content does.
 */
export function firstSeen(frames: readonly StripFrame[]): Readonly<Record<string, number>> {
  const first = frames[0]?.at;
  const seen: Record<string, number> = {};
  if (first === undefined) return seen;
  for (const frame of frames) {
    for (const [landmark, rectangle] of Object.entries(frame.landmarks)) {
      if (rectangle !== null && rectangle.width > 0 && !Object.hasOwn(seen, landmark)) {
        seen[landmark] = Math.round(frame.at - first);
      }
    }
  }
  return seen;
}

/**
 * One line for a layout change, for the report.
 */
export function changeLine(change: LayoutChange): string {
  const text = (rectangle: StripRectangle) =>
    `${Math.round(rectangle.x)},${Math.round(rectangle.y)} ${Math.round(rectangle.width)}x${
      Math.round(rectangle.height)
    }`;
  return `${change.landmark} at ${Math.round(change.at)} ms: ${text(change.from)} to ${
    text(change.to)
  }`;
}

/**
 * What the strip found wrong, in plain words: each layout change, and a strip that recorded no
 * frame of the board at all. Empty when the strip passes.
 */
export function stripProblems(frames: readonly StripFrame[]): string[] {
  if (frames.length === 0) return ["the strip recorded no frame"];
  const problems = layoutChanges(frames).map((change) => `layout change: ${changeLine(change)}`);
  problems.push(...zoomProblems(frames));
  problems.push(...swapProblems(frames));
  for (const change of numberChanges(frames)) {
    problems.push(
      `the zoom card read ${change.from} then ${change.to} at ${Math.round(change.at)} ms`,
    );
  }
  const canvasSeen = frames.some((frame) => {
    const canvas = frame.landmarks["canvas"];
    return canvas !== null && canvas !== undefined && canvas.width > 0;
  });
  if (!canvasSeen) problems.push("the board's canvas never appeared in the strip");
  return problems;
}
