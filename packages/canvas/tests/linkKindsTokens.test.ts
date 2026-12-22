/**
 * @module
 * The link card and the board link hold no literal length, color, opacity or duration of their own
 * (0.31.0 S1): the code that draws them, in the app and on the canvas, names kit tokens only, and
 * the light values the canvas falls back on are the ones in `packages/ui/tokens/tokens.css`.
 * `deno task style` has no design rules until 0.33.0, so this test holds the rule for the two kinds.
 */
import { assert, assertEquals } from "@std/assert";
import { FALLBACK_LINK_TOKENS, readLinkTokens } from "../module.ts";
import { cssColorToNumber, cssTranslucent } from "../src/sceneTheme.ts";

/**
 * The text of a source file of the repository, `path` from the repository's root.
 */
function source(path: string): Promise<string> {
  return Deno.readTextFile(new URL(`../../../${path}`, import.meta.url));
}

/**
 * The files that draw the two kinds.
 */
const FILES = [
  "packages/app/src/blocks/linkCard/card.tsx",
  "packages/app/src/blocks/boardLink/card.tsx",
  "packages/app/src/blocks/boardLink/preview.tsx",
  "packages/canvas/src/blocks/linkCard.ts",
  "packages/canvas/src/blocks/boardLink.ts",
  "packages/canvas/src/linkExportPictures.ts",
  "packages/canvas/src/previewTiles.ts",
];

/**
 * What a literal looks like: a hex color, an `rgb()` or `rgba()`, a length in px, a duration, a
 * curve, an opacity or an alpha written as a decimal.
 */
const LITERALS: ReadonlyArray<readonly [string, RegExp]> = [
  ["a hex color", /#[0-9a-fA-F]{3,8}\b/],
  ["a numeric color", /\b0x[0-9a-fA-F]{6}\b/],
  ["an rgb color", /\brgba?\(/],
  ["a length in px", /\b\d+(?:\.\d+)?px\b/],
  ["a duration", /\b\d+(?:\.\d+)?m?s\b(?!\w)/],
  ["a curve", /cubic-bezier|\bease-(?:in|out)\b/],
  ["an opacity", /\b(?:opacity|alpha|fillOpacity)\s*[:=]\s*\{?\s*0?\.\d/],
];

/**
 * `text` with its comments and its import lines taken out.
 */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

Deno.test("link kinds: no file that draws them holds a literal color, length, opacity or duration", async () => {
  for (const path of FILES) {
    const lines = code(await source(path)).split("\n");
    for (const [name, pattern] of LITERALS) {
      const found = lines.filter((line) => pattern.test(line));
      assertEquals(found, [], `${path} holds ${name}`);
    }
  }
});

Deno.test("link kinds: the canvas falls back on the light values of the tokens it reads", async () => {
  const css = await source("packages/ui/tokens/tokens.css");
  const first = (token: string): string => {
    const found = new RegExp(`--${token}:\s*([^;]+);`).exec(css)?.[1];
    assert(found !== undefined, `--${token} is declared`);
    return found.trim();
  };
  // Read through the real reader, every token as the stylesheet's first (light) value gives it.
  const read = readLinkTokens((token) => {
    const name = token.replace(/^--/, "");
    return first(name);
  });
  const fallback = FALLBACK_LINK_TOKENS;
  assertEquals({ ...read, embedPlay: undefined }, { ...fallback, embedPlay: undefined });
  assertEquals(read.embedPlay, fallback.embedPlay);
  assertEquals(cssColorToNumber(first("embed-ground")), fallback.embedGround);
  assertEquals(cssTranslucent(first("embed-play")), fallback.embedPlay);
  // A token the page cannot read falls back, a hostile value too.
  assertEquals(readLinkTokens(() => ""), fallback);
  assertEquals(readLinkTokens(() => "url(javascript:alert(1))"), fallback);
});
