/**
 * @module
 * Finds the classes that name a scale of Tailwind's default theme the kit owns (#1180): a
 * shadow such as `shadow-md`, a radius such as a bare `rounded`, a text size such as `text-sm`,
 * or a palette color such as `bg-red-500`. `tools/tailwindPage.ts` clears those scales, so such a
 * class draws nothing; this check names each one so it is replaced by the kit's token
 * (`shadow-[var(--shadow-float)]`, `rounded-[var(--radius-xl)]`, `text-mono`). The test in
 * `tools/tests/tailwindDefaults.test.ts` runs it over every file Tailwind reads.
 */

/**
 * One class that names a cleared default scale, and the line it is on.
 */
export interface DefaultScaleClass {
  /**
   * The class as written, with any variant (`focus:shadow`).
   */
  readonly name: string;
  /**
   * The line it is on, counted from 1.
   */
  readonly line: number;
}

/**
 * Tailwind's default palette, whose colors the kit does not have.
 */
const PALETTE = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|" +
  "teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe";

/**
 * The patterns of a class, without its variants, that names a cleared default. A bare `shadow`
 * or `rounded` is in `BARE` instead, because those words also stand alone in prose and keywords.
 */
const DEFAULT_CLASSES: readonly RegExp[] = [
  // Shadows: the kit's are xs, card, card-hover, lift, float, overlay and glass-inset.
  /^shadow-(?:2xs|sm|md|lg|xl|2xl)$/,
  /^inset-shadow-(?:2xs|xs|sm)$/,
  /^drop-shadow(?:-(?:xs|sm|md|lg|xl|2xl))?$/,
  /^text-shadow-(?:2xs|xs|sm|md|lg)$/,
  // Radii: the kit's are xs to 2xl and full; a bare side (`rounded-t`) is Tailwind's default.
  /^rounded-(?:[setblr]|ss|se|ee|es|tl|tr|br|bl)$/,
  /^rounded(?:-(?:[setblr]|ss|se|ee|es|tl|tr|br|bl))?-(?:3xl|4xl)$/,
  // Type: the kit sets type with its own classes, so every Tailwind size is a default.
  /^text-(?:xs|sm|base|lg|xl|[2-9]xl)$/,
  // Palette colors, with or without an opacity.
  new RegExp(`^[a-z-]+-(?:${PALETTE})-(?:50|[1-9]00|950)(?:/\\S+)?$`),
];

/**
 * The bare classes, flagged only in a string that holds several classes.
 */
const BARE = new Set(["shadow", "rounded"]);

/**
 * A class without its variants: what follows the last `:` outside brackets, without the `!`
 * that marks it important at either end.
 */
export function withoutVariants(name: string): string {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < name.length; i++) {
    const character = name[i];
    if (character === "[" || character === "(") depth++;
    else if ((character === "]" || character === ")") && depth > 0) depth--;
    else if (character === ":" && depth === 0) start = i + 1;
  }
  return name.slice(start).replace(/^!/, "").replace(/!$/, "");
}

/**
 * Whether one class names a cleared default scale. `several` says whether it stands in a
 * string with other classes, where a bare `shadow` or `rounded` is a class and not a word.
 */
export function isDefaultScaleClass(name: string, several: boolean): boolean {
  if (typeof name !== "string" || name.length === 0 || name.length > 200) return false;
  const bare = withoutVariants(name);
  if (BARE.has(bare)) return several;
  return DEFAULT_CLASSES.some((pattern) => pattern.test(bare));
}

/**
 * The string literals on one line of code. A template literal may run on past the line; its
 * placeholders' braces and the quotes of strings inside them become spaces, so a class chosen
 * in a placeholder (`${open ? "shadow-md" : ""}`) is still read.
 */
function literalsOf(line: string): string[] {
  const found: string[] = [];
  for (const match of line.matchAll(/"([^"\\]*)"|'([^'\\]*)'|`([^`]*)`?/g)) {
    if (match[3] === undefined) found.push(match[1] ?? match[2] ?? "");
    else found.push(match[3].replaceAll(/\$\{|[}"']/g, " "));
  }
  return found;
}

/**
 * Whether a line is a comment: TSDoc, a block comment or a line comment.
 */
function isComment(line: string): boolean {
  const trimmed = line.trimStart();
  return trimmed.startsWith("*") || trimmed.startsWith("/*") || trimmed.startsWith("//");
}

/**
 * Every class in a source file's string literals that names a cleared default scale, in order.
 * Comments are skipped, so prose such as "rounded up" is not a class.
 */
export function defaultScaleClasses(source: string): DefaultScaleClass[] {
  if (typeof source !== "string") return [];
  const found: DefaultScaleClass[] = [];
  source.split(/\r?\n/).forEach((line, index) => {
    if (isComment(line)) return;
    for (const literal of literalsOf(line)) {
      const names = literal.split(/\s+/).filter((name) => name.length > 0);
      for (const name of names) {
        if (isDefaultScaleClass(name, names.length > 1)) found.push({ name, line: index + 1 });
      }
    }
  });
  return found;
}
