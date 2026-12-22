/**
 * @module
 *
 * The motion rules of docs/product/ui/design-specification.md section 6.1, issue 1746:
 *
 * - `token-durations` refuses a literal duration: a number with `ms` or `s` in a style string,
 *   Tailwind `duration-<n>` and `delay-<n>`, a numeric `_MS`, `Ms`, `Duration` or `Delay`
 *   constant, a numeric `duration` or `delay` option and a numeric `setTimeout` or `setInterval`
 *   delay, the last three only in motion code (a file that animates);
 * - `token-curves` refuses an inline curve: `cubic-bezier(`, `steps(`, the easing keywords in a
 *   transition or animation, and Tailwind's `ease-in`, `ease-out`, `ease-in-out`, `ease-linear`
 *   and `ease-[...]`;
 * - `motion-policy` refuses `prefers-reduced-motion`: the kit's motion module reads it once.
 *
 * Each finding names the token that replaces the value. Gesture thresholds and protocol timeouts
 * are not design values, and a file that does not animate is never asked for a ladder token.
 */
import type { Violation } from "./rules.ts";
import { designCodeLines } from "./designSource.ts";

/**
 * A duration written in a style string: a number with `ms` or `s`, not part of a longer word,
 * a format specifier or a version such as `1.2.3s`.
 */
const LITERAL_DURATION = /(?<![\w.$#%-])(\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})(ms|s)(?![\w-])/g;

/**
 * Tailwind's `duration-<n>` and `delay-<n>`, with the number captured.
 */
const TAILWIND_DURATION = /(?<![\w-])(?:duration|delay)-(\d{1,6})(?![\w-])/g;

/**
 * A numeric constant whose name ends in `_MS`, `Ms`, `Duration` or `Delay`, with its name and its
 * number captured.
 */
const DURATION_CONSTANT =
  /\b([A-Za-z][A-Za-z0-9_]{0,80}(?:_MS|Ms|Duration|Delay))\b\s*(?::[^=;]{1,80})?=\s*(\d[\d_]{0,12}(?:\.\d{1,6})?)\b/g;

/**
 * The words that say a constant is a duration of a motion, not a wait, a budget or a timeout: a
 * file that draws also keeps time (a quiet period before a preview, a frame's slice), and those
 * are named and documented where they live (section 6.1).
 */
const MOTION_NAME =
  /DURATION|DELAY|PERIOD|FADE|HOLD|GLIDE|SWEEP|FLASH|PULSE|BREATH|SETTLE|ROLL|FLOAT/i;

/**
 * The shortest delay that is a design value: `duration-stagger`, 50 ms. A shorter one is a frame
 * or a tick, which no token names.
 */
const SHORTEST_DESIGN_MS = 50;

/**
 * A numeric `duration` or `delay` option of an animation, with its number captured.
 */
const DURATION_OPTION = /(?<![\w$.])(?:duration|delay)\s*:\s*(\d[\d_]{0,12}(?:\.\d{1,6})?)\b/g;

/**
 * A numeric delay passed to `setTimeout` or `setInterval` on one line, or ending a callback.
 */
const TIMER_DELAY =
  /\bset(?:Timeout|Interval)\([^()]{0,200},\s*(\d[\d_]{0,12})\s*\)|^\s*\}\s*,\s*(\d[\d_]{0,12})\s*\)/g;

/**
 * An inline curve: a function, or one of the keywords in a transition or animation.
 */
const CURVE_FUNCTION = /(?<![\w-])(?:cubic-bezier|steps)\(/g;

/**
 * An easing keyword in a value, not part of a longer name such as `linear-gradient`.
 */
const CURVE_KEYWORD = /(?<![\w-])(?:ease|ease-in|ease-out|ease-in-out|linear)(?![\w(-])/g;

/**
 * A line that sets a transition or an animation.
 */
const SETS_MOTION = /transition|animation|\.animate\(/i;

/**
 * Tailwind's own easing classes, exact so the kit's `ease-out-strong` passes.
 */
const TAILWIND_CURVE =
  /(?<![\w-])ease-(?:in|out|in-out|linear)(?![\w-])|(?<![\w-])ease-\[(?!var\(--ease-)/g;

/**
 * Whether a file animates: it plays a Web Animation, runs a frame loop, reads the motion tokens or
 * the policy, or sets a CSS transition or animation, so its durations are design values. A file
 * that only keeps time (a debounce, a retry, a budget) is not asked for a duration token.
 */
const MOTION_CODE =
  /\.animate\(|requestAnimationFrame|DURATION\[|motionPolicy|canvasMotion|animateSurface|(?<![\w-])(?:transition|animation)-|(?:transition|animation):/;

/**
 * The ladder: each token with the first millisecond of its range, for the suggestion.
 */
const LADDER: readonly (readonly [number, string])[] = [
  [100, "duration-fast"],
  [150, "duration-swap"],
  [190, "duration-base"],
  [250, "duration-entrance"],
  [290, "duration-slow"],
];

/**
 * The ladder token nearest `milliseconds`, or the whole ladder's name when it is far outside it.
 */
export function nearestDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 90 || milliseconds > 400) {
    return "a duration token of the ladder (duration-fast to duration-slow), or a new token in the kit if none fits";
  }
  let nearest = LADDER[0]?.[1] ?? "duration-fast";
  for (const [from, name] of LADDER) if (milliseconds >= from) nearest = name;
  return nearest;
}

/**
 * The milliseconds a captured number and unit stand for.
 */
function inMilliseconds(number: string, unit: string): number {
  const value = Number(number.replaceAll("_", ""));
  return unit === "s" ? value * 1000 : value;
}

/**
 * One finding at `line`, which is counted from 1.
 */
function finding(
  path: string,
  line: number,
  rule: "token-durations" | "token-curves" | "motion-policy",
  message: string,
): Violation {
  return { path, line, rule, message };
}

/**
 * The `token-durations` findings of one line of code. `motion` is whether the file animates.
 */
function durationFindings(path: string, line: number, code: string, motion: boolean): Violation[] {
  const out: Violation[] = [];
  const use = (milliseconds: number, what: string): void => {
    if (milliseconds === 0) return;
    out.push(
      finding(path, line, "token-durations", `${what}; use ${nearestDuration(milliseconds)}`),
    );
  };
  // A duration in a style string and a Tailwind scale class are design values in any file.
  for (const match of code.matchAll(LITERAL_DURATION)) {
    use(inMilliseconds(match[1] ?? "0", match[2] ?? "ms"), `the duration ${match[0]} is a literal`);
  }
  for (const match of code.matchAll(TAILWIND_DURATION)) {
    use(Number(match[1]), `${match[0]} is a Tailwind scale duration`);
  }
  // A numeric constant, option or timer is a design value only where the file animates.
  if (!motion) return out;
  const numeric = [
    [DURATION_CONSTANT, 2, "a constant holds a literal duration"],
    [DURATION_OPTION, 1, "an animation option holds a literal duration"],
    [TIMER_DELAY, 1, "a timer in motion code holds a literal delay"],
  ] as const;
  for (const [pattern, group, what] of numeric) {
    for (const match of code.matchAll(pattern)) {
      if (pattern === DURATION_CONSTANT && !MOTION_NAME.test(match[1] ?? "")) continue;
      const milliseconds = Number((match[group] ?? match[group + 1] ?? "0").replaceAll("_", ""));
      if (milliseconds >= SHORTEST_DESIGN_MS) use(milliseconds, what);
    }
  }
  return out;
}

/**
 * The `token-curves` findings of one line of code.
 */
function curveFindings(path: string, line: number, code: string): Violation[] {
  const out: Violation[] = [];
  const refuse = (what: string): void => {
    out.push(
      finding(
        path,
        line,
        "token-curves",
        `${what}; use var(--ease-out-strong), var(--ease-exit) or the canvas motion curves`,
      ),
    );
  };
  for (const match of code.matchAll(CURVE_FUNCTION)) refuse(`${match[0]}) is an inline curve`);
  for (const match of code.matchAll(TAILWIND_CURVE)) {
    refuse(`${match[0]} is a Tailwind easing class`);
  }
  if (SETS_MOTION.test(code)) {
    for (const match of code.matchAll(CURVE_KEYWORD)) refuse(`${match[0]} is an easing keyword`);
  }
  return out;
}

/**
 * Every literal duration, inline curve and reduced-motion query in one shipped source file.
 */
export function checkDesignMotion(path: string, text: string): Violation[] {
  const lines = designCodeLines(path, text);
  const motion = MOTION_CODE.test(lines.join("\n"));
  const out: Violation[] = [];
  lines.forEach((code, index) => {
    const line = index + 1;
    out.push(...durationFindings(path, line, code, motion), ...curveFindings(path, line, code));
    if (code.includes("prefers-reduced-motion")) {
      out.push(
        finding(path, line, "motion-policy", "read reduced motion through motionPolicy.reduced()"),
      );
    }
  });
  return out;
}
