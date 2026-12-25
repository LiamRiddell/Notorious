/**
 * @module
 * The measures a line's marks, label and flow are drawn with (#1831): the light values the canvas
 * falls back on are the ones in the kit's style sheets, and a token that cannot be read,
 * or that a style sheet set to nonsense, falls back on its own. The files that draw a line's marks
 * name no length, color, alpha or duration themselves, and no English words.
 */
import { assert, assertEquals } from "@std/assert";
import { FALLBACK_LINE_TOKENS, readLineTokens } from "../src/lineTokens.ts";

/**
 * The text of a source file of the repository, `path` from the repository's root.
 */
function source(path: string): Promise<string> {
  return Deno.readTextFile(new URL(`../../../${path}`, import.meta.url));
}

Deno.test("line tokens: the canvas falls back on the light values of the tokens it reads", async () => {
  // The type styles' sizes and lines are written into the kit's own sheet from tokens.json.
  const css = await source("packages/ui/tokens/tokens.css") +
    await source("packages/ui/src/kit/bundle.css");
  const read = readLineTokens((token) => {
    const found = new RegExp(`${token}:\\s*([^;]+);`).exec(css)?.[1];
    assert(found !== undefined, `${token} is declared`);
    return found.trim();
  });
  assertEquals(read, FALLBACK_LINE_TOKENS);
});

Deno.test("line tokens: a set token is read, and the label's padding follows the space unit", () => {
  const set: Readonly<Record<string, string>> = {
    "--connector-stretch-size": " 10px",
    "--space-unit": "8px",
    "--connector-flow-thickness": "0.7",
    "--duration-flow": "1200ms",
  };
  assertEquals(readLineTokens((token) => set[token] ?? ""), {
    ...FALLBACK_LINE_TOKENS,
    stretchSize: 10,
    labelPadX: 8,
    labelPadY: 4,
    flowThickness: 0.7,
    flowPeriodMs: 1200,
  });
});

Deno.test("hostile: a token that is empty, no number, below 0 or not a length falls back", () => {
  const values = ["", " ", "NaN", "Infinity", "-4px", "0", "1e999", "url(javascript:alert(1))"];
  for (const value of values) {
    assertEquals(readLineTokens(() => value), FALLBACK_LINE_TOKENS, value);
  }
});

/**
 * The files that draw a line's marks, label and flow, or hold what a press on them reaches.
 */
const PAINTERS = ["overlayConnectors", "bendHandles", "connectorLabels", "connectorFlow"];

/**
 * The numbers these files may name: how far a press reaches, and when a label or a flow is drawn
 * at all. None of them is a look.
 */
const KEPT = [
  "BEND_HANDLE_REACH",
  "MERGE_REACH",
  "SNAP_REACH",
  "STRETCH_MIN_PIXELS",
  "MAX_FLOWING",
  "LABEL_ZOOM",
];

/**
 * What a literal look is, each with a line that holds one. Shares of 50% and 100% place a thing on
 * its middle or fill its room, and an alpha of 1 or a blur of 0 puts the canvas back as it was.
 */
const LOOKS: ReadonlyArray<readonly [name: string, pattern: RegExp, sample: string]> = [
  ["a hex color", /["'`]#[0-9a-fA-F]{3,8}\b/, 'context.fillStyle = "#4262ff";'],
  ["a numeric color", /\b0x[0-9a-fA-F]{6}\b/, "const blue = 0x4262ff;"],
  ["an rgb color", /\brgba?\(/, 'context.fillStyle = "rgba(0, 0, 0, 0.2)";'],
  ["a length", /(?<![\w.])\d*\.?\d+px\b/, 'padding: "2px 4px",'],
  ["a duration", /["'`\s]\d*\.?\d+m?s\b/, 'transition: "opacity 120ms",'],
  ["a share", /(?<![\d.])(?!(?:50|100)%)\d*\.?\d+%/, 'maxWidth: "80%",'],
  ["a line's width", /\blineWidth = \d*\.?\d/, "context.lineWidth = 1.5;"],
  ["an alpha", /\bglobalAlpha = (?!1;)\d*\.?\d/, "context.globalAlpha = 0.5;"],
  ["a blur", /\bshadowBlur = (?!0;)\d*\.?\d/, "context.shadowBlur = 2;"],
  ["a circle's radius", /\.arc\([^,]+,[^,]+, \d*\.?\d/, "context.arc(x, y, 5, 0, Math.PI * 2);"],
  [
    "a number with a name",
    new RegExp(`^(?:export )?const (?!(?:${KEPT.join("|")})\\b)\\w+(?:: number)? = -?[\\d.]`),
    "export const END_HANDLE_RADIUS = 5;",
  ],
  [
    "English words",
    /["']?(?:aria-label|title|placeholder)["']?\s*[,:=]\s*["'`]/,
    'element.setAttribute("aria-label", "Label");',
  ],
];

/**
 * The lines of `text` that hold what `pattern` finds, its comments left out.
 */
function found(text: string, pattern: RegExp): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return code.split("\n").filter((line) => pattern.test(line));
}

Deno.test("line tokens: no file that draws a line's marks holds a literal look or an English name", async () => {
  for (const file of PAINTERS) {
    const text = await source(`packages/canvas/src/${file}.ts`);
    for (const [name, pattern] of LOOKS) {
      assertEquals(found(text, pattern), [], `${file}.ts holds ${name}`);
    }
  }
});

Deno.test("line tokens: the check finds each literal it looks for, and leaves comments and kept numbers", () => {
  for (const [name, pattern, sample] of LOOKS) {
    assertEquals(found(sample, pattern), [sample], name);
    assertEquals(found(`/** ${sample} */\n// ${sample}`, pattern), [], `${name} in a comment`);
    for (const kept of KEPT) assertEquals(found(`export const ${kept} = 6;`, pattern), [], kept);
  }
});
