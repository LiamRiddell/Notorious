/**
 * @module
 *
 * The `token-scale` rule of docs/product/ui/design-specification.md section 6.1, issue 1748. It
 * refuses Tailwind's own scale in the app, the plugins and the canvas, so every length comes from
 * a kit token:
 *
 * - a scale class for spacing, size or inset (`gap-2`, `px-3`, `top-16`, `w-64`, `max-w-56`);
 * - a shadow or blur step (`shadow-md`, `blur-sm`) or a radius step the kit has no name for
 *   (`rounded-3xl`; `rounded-lg` is the kit's `radius-lg` under its own name, see tailwindPage.ts),
 *   a layer number
 *   (`z-20`), a border or ring width (`border-2`, `ring-2`);
 * - an arbitrary length with a literal unit (`top-[-28px]`, `max-w-[28rem]`, `pt-[8vh]`, and so
 *   every length off the 4 px grid, `p-[5px]`);
 * - a window breakpoint written as a number (`min-[1152px]:`), a `minmax(` over a literal length,
 *   and a numeric `zIndex`.
 *
 * It takes over the cases of `spacingGrid.test.ts` and the literal guard of `layoutTokens.test.ts`.
 * It accepts `-[var(--token)]` and `calc()` of tokens, `0`, `px`, `full`, `auto`, `screen`,
 * percentages, fractions (`w-1/2`) and container queries (`@min-[52rem]:`). Each finding prints the
 * token form: a step the kit has becomes `gap-[var(--space-2)]`, any other
 * `gap-[calc(var(--space-unit)*7)]`.
 */
import type { Violation } from "./rules.ts";
import { designCodeLines } from "./designSource.ts";

/**
 * The variants before a class, up to eight of at most 32 characters (`hover:`, `md:`, `dark:`).
 */
const VARIANTS = "(?:[a-z0-9-]{1,32}:){0,8}";

/**
 * The utilities that take a length of the spacing scale, with their sides.
 */
const LENGTH_UTILITY =
  "(?:gap(?:-[xy])?|p[xytblrse]?|m[xytblrse]?|space-[xy]|inset(?:-[xy])?|top|bottom|left|right|start|end|size|min-[wh]|max-[wh]|basis|[wh])";

/**
 * A scale class: a length utility with a number (`gap-2`, `-mt-1.5`, `w-64`), the minus, the
 * utility and the number captured. A fraction (`w-1/2`) and a longer name are not one.
 */
const SCALE_CLASS = new RegExp(
  `(?<![\\w@-])${VARIANTS}(-?)(${LENGTH_UTILITY})-(\\d{1,8}(?:\\.\\d{1,4})?)(?![\\w/.-])`,
  "g",
);

/**
 * An arbitrary length with a literal unit: `p-[5px]`, `max-w-[28rem]`, `pt-[8vh]`.
 */
const LITERAL_LENGTH = new RegExp(
  `(?<![\\w@-])${VARIANTS}-?(${LENGTH_UTILITY})-\\[-?\\d{1,8}(?:\\.\\d{1,4})?(?:px|rem|em|vh|vw|svh|dvh|lvh|ch|pt)\\](?![\\w-])`,
  "g",
);

/**
 * A radius, shadow or blur step, a layer number, a border width or a ring width.
 */
const STEP_CLASS = new RegExp(
  `(?<![\\w@-])${VARIANTS}(?:rounded(?:-(?:t|b|l|r|s|e|tl|tr|bl|br|ss|se|es|ee))?-3xl|shadow-(?:sm|md|lg|xl|2xl)|blur-(?:sm|md|lg|xl|2xl|3xl)|-?z-\\d{1,6}|border(?:-[xytblrse])?-[1-9]\\d{0,2}|ring-[1-9]\\d{0,2})(?![\\w/.-])`,
  "g",
);

/**
 * An arbitrary layer number: `z-[950]`.
 */
const LAYER_NUMBER = /(?<![\w@-])(?:[a-z0-9-]{1,32}:){0,8}-?z-\[-?\d{1,6}\](?![\w-])/g;

/**
 * A window breakpoint written as a number, a grid track over a literal length, a numeric layer in
 * a style. A container query (`@min-[52rem]:`) is left out.
 */
const LAYOUT_LITERAL =
  /(?<![\w@-])(?:(?:min|max)-\[[\d.]{1,12}(?:px|rem|em)\](?=:)|minmax\(\s*[\d.]{1,12}(?:px|rem|em)|zIndex\s*[:=]\s*["'`]?-?\d{1,6})/g;

/**
 * The steps of the kit's space scale, as the tokens `space-<step>` name them.
 */
const SPACE_STEPS: ReadonlySet<string> = new Set([
  "0.5",
  "1",
  "1.5",
  "2",
  "2.5",
  "3",
  "4",
  "5",
  "6",
  "8",
  "10",
  "12",
  "16",
]);

/**
 * The utilities whose scale number is a length of the space scale, which the tokens name.
 */
const SPACE_UTILITY = /^(?:gap|p|m|space|inset|top|bottom|left|right|start|end)/;

/**
 * The token form of a scale class: the kit's space token for a step it has, a `calc()` of the
 * space unit for any other.
 */
export function tokenForm(minus: string, utility: string, step: string): string {
  if (SPACE_UTILITY.test(utility) && SPACE_STEPS.has(step)) {
    return `${minus}${utility}-[var(--space-${step.replace(".", "-")})]`;
  }
  return `${minus}${utility}-[calc(var(--space-unit)*${step})]`;
}

/**
 * A class as written without its variants: `hover:p-4` is said `p-4`.
 */
function withoutVariants(text: string): string {
  return text.slice(text.lastIndexOf(":") + 1);
}

/**
 * One finding at `line`, which is counted from 1.
 */
function finding(path: string, line: number, message: string): Violation {
  return { path, line, rule: "token-scale", message };
}

/**
 * The `token-scale` findings of one line of code.
 */
function scaleFindings(path: string, line: number, code: string): Violation[] {
  const out: Violation[] = [];
  for (const match of code.matchAll(SCALE_CLASS)) {
    const [whole, minus = "", utility = "", step = "0"] = match;
    // Zero is no step of the scale: `p-0`, `top-0` and `inset-0` are accepted as they are.
    if (Number(step) === 0) continue;
    const said = withoutVariants(whole);
    out.push(
      finding(path, line, `${said} is a scale class; use ${tokenForm(minus, utility, step)}`),
    );
  }
  for (const match of code.matchAll(LITERAL_LENGTH)) {
    out.push(
      finding(
        path,
        line,
        `${withoutVariants(match[0])} is a literal length; use a token or a calc() of tokens`,
      ),
    );
  }
  for (const match of code.matchAll(STEP_CLASS)) {
    out.push(
      finding(
        path,
        line,
        `${withoutVariants(match[0])} is a scale step; use a radius, shadow, blur or layer token`,
      ),
    );
  }
  for (const match of code.matchAll(LAYER_NUMBER)) {
    out.push(
      finding(path, line, `${withoutVariants(match[0])} is a literal layer; use var(--z-...)`),
    );
  }
  for (const match of code.matchAll(LAYOUT_LITERAL)) {
    out.push(finding(path, line, `${match[0]} is a literal layout number; use a layout token`));
  }
  return out;
}

/**
 * Every Tailwind scale class, literal length and layout number in one shipped source file.
 */
export function checkDesignScale(path: string, text: string): Violation[] {
  const out: Violation[] = [];
  designCodeLines(path, text).forEach((code, index) => {
    out.push(...scaleFindings(path, index + 1, code));
  });
  return out;
}
