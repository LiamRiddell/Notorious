/**
 * @module
 * The Notorious UI kit's styles as the page carries them: the kit's `bundle.css` with its web
 * font import taken out (the page loads nothing from anywhere, ADR-0016), after `@font-face`
 * rules that carry the kit's two typefaces, Bricolage Grotesque and DM Mono, inline as data
 * addresses (the block faces are handed over by the core, ADR-0263). `deno task bundle` puts
 * them before the page's Tailwind sheet.
 */
import { encodeBase64 } from "@std/encoding";
import { fontSliceFile, readFontManifest, sliceFamily } from "@notorious/protocol";
import { FormatError, NotSupportedError } from "@notorious/validation/errors";
import { PAGE_LAYER_ORDER } from "./kitPatches.ts";

/**
 * One typeface file the page carries.
 */
export interface FontFile {
  /**
   * The family name the kit's tokens ask for (`--font-sans`, `--font-mono`).
   */
  readonly family: string;
  /**
   * The weight, or the range of weights of a variable font, as `@font-face` writes it.
   */
  readonly weight: string;
  /**
   * The file, under `packages/ui/fonts/`.
   */
  readonly file: string;
  /**
   * The characters the file covers, as `unicode-range` writes them; the whole face when left
   * out. A script's file is read only when text in that script is drawn.
   */
  readonly range?: string;
}

/**
 * The characters each script's file covers: Latin, then Cyrillic.
 */
const LATIN_RANGE = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304," +
  "U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const CYRILLIC_RANGE = "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116";

/**
 * The two files, Latin then Cyrillic, of a bundled block typeface (ADR-0252): `slug-latin.woff2`
 * and `slug-cyrillic.woff2` under `packages/ui/fonts/`, each with the range it covers.
 */
function blockFont(family: string, slug: string, weight: string): readonly FontFile[] {
  return [
    { family, weight, file: `${slug}-latin.woff2`, range: LATIN_RANGE },
    { family, weight, file: `${slug}-cyrillic.woff2`, range: CYRILLIC_RANGE },
  ];
}

/**
 * The kit's own two typefaces, Bricolage Grotesque and DM Mono (SIL Open Font License, the license
 * texts sit beside the files), which the page carries inline: every word of the page's chrome is
 * drawn in them from the first paint, so they cannot wait for a round trip to the core. They are
 * Latin only: Cyrillic text in them falls to the system's face, and Inter or Noto Sans is the
 * choice for a board in Cyrillic.
 */
export const PAGE_FONTS: readonly FontFile[] = [
  { family: "Bricolage Grotesque", weight: "200 800", file: "bricolage-grotesque-latin.woff2" },
  { family: "DM Mono", weight: "400", file: "dm-mono-400-latin.woff2" },
  { family: "DM Mono", weight: "500", file: "dm-mono-500-latin.woff2" },
];

/**
 * The rest of the closed list a block's text may take (`FONT_CATALOG`, in `@notorious/protocol`),
 * each in Latin and Cyrillic. The page does not carry them: the core hands each file over through
 * the bound function `notoriousFont` the first time text needs it (ADR-0263), as listed in
 * `packages/ui/fonts/faces.json`. Storybook has no core, so it carries them inline (`KIT_FONTS`).
 * Noto Sans is not among them: it is the canvas face, handed over a slice at a time with the
 * script faces (ADR-0415, `sliceStyleSheet`).
 */
export const FACE_FONTS: readonly FontFile[] = [
  ...blockFont("Inter", "inter", "100 900"),
  ...blockFont("Noto Serif", "noto-serif", "100 900"),
  ...blockFont("Lora", "lora", "400 700"),
  ...blockFont("Playfair Display", "playfair-display", "400 900"),
  ...blockFont("JetBrains Mono", "jetbrains-mono", "100 800"),
  ...blockFont("Fira Code", "fira-code", "300 700"),
  ...blockFont("Nunito", "nunito", "200 900"),
  ...blockFont("Comfortaa", "comfortaa", "300 700"),
  ...blockFont("Caveat", "caveat", "400 700"),
  ...blockFont("Neucha", "neucha", "400"),
  ...blockFont("Oswald", "oswald", "200 700"),
];

/**
 * Every typeface file there is: the kit's two and the block faces (ADR-0252).
 */
export const KIT_FONTS: readonly FontFile[] = [...PAGE_FONTS, ...FACE_FONTS];

/**
 * What a `unicode-range` may hold here: code points and ranges of them, nothing else.
 */
const RANGE_PATTERN = /^U\+[0-9A-F]{1,6}(-[0-9A-F]{1,6})?(,U\+[0-9A-F]{1,6}(-[0-9A-F]{1,6})?)*$/;

/**
 * The kit's style sheet without its `@import` rules: they fetch fonts from the web, which the
 * page's Content Security Policy refuses and which a local first app never needs.
 */
export function withoutImports(css: string): string {
  // A whole line: a font address may itself hold a semicolon (`wght@400;500`).
  return css.replace(/^[ \t]*@import\b.*$/gm, "");
}

/**
 * An `@font-face` rule carrying a font file inline.
 */
export function fontFace(font: FontFile, bytes: Uint8Array): string {
  if (!/^[A-Za-z ]{1,64}$/.test(font.family) || !/^\d{3}( \d{3})?$/.test(font.weight)) {
    throw new NotSupportedError({
      message: `not a font this page can carry: ${font.family} ${font.weight}`,
    });
  }
  if (font.range !== undefined && !RANGE_PATTERN.test(font.range)) {
    throw new NotSupportedError({
      message: `not a range this page can carry: ${font.range.slice(0, 40)}`,
    });
  }
  return `@font-face { font-family: "${font.family}"; font-style: normal; ` +
    `font-weight: ${font.weight}; font-display: block; ` +
    `src: url(data:font/woff2;base64,${encodeBase64(bytes)}) format("woff2");` +
    `${font.range === undefined ? "" : ` unicode-range: ${font.range};`} }`;
}

/**
 * The `@font-face` rules of every slice of `scripts` the slice manifest lists (ADR-0261,
 * ADR-0415), each under its script's family for the characters of its range, inline. The page is
 * handed these by the core; Storybook, which has no core, carries the canvas and script faces'
 * this way. A manifest that does not read is a FormatError.
 */
export async function sliceStyleSheet(scripts: readonly string[]): Promise<string> {
  const folder = new URL("../packages/ui/fonts/cjk/", import.meta.url);
  const read = readFontManifest(await Deno.readTextFile(new URL("manifest.json", folder)));
  if (!read.ok) throw new FormatError({ message: read.reason });
  const wanted = new Set(scripts);
  const rules: Promise<string>[] = [];
  for (const script of read.manifest.scripts) {
    const family = sliceFamily(script.id);
    if (!wanted.has(script.id) || family === undefined) continue;
    for (const slice of script.slices) {
      const file = `cjk/${fontSliceFile(slice.id)}`;
      const font = { family, weight: "100 900", file, range: slice.range.toUpperCase() };
      rules.push(
        Deno.readFile(new URL(fontSliceFile(slice.id), folder)).then((bytes) =>
          fontFace(font, bytes)
        ),
      );
    }
  }
  return (await Promise.all(rules)).join("\n");
}

/**
 * The kit's whole style sheet: the font faces of `fonts`, then the kit's rules. The page carries
 * `PAGE_FONTS` and is handed the rest by the core (ADR-0263); Storybook, which has no core,
 * carries `KIT_FONTS`.
 */
export async function kitStyleSheet(fonts: readonly FontFile[] = PAGE_FONTS): Promise<string> {
  const folder = new URL("../packages/ui/fonts/", import.meta.url);
  const faces = await Promise.all(
    fonts.map(async (font) => fontFace(font, await Deno.readFile(new URL(font.file, folder)))),
  );
  const kit = await Deno.readTextFile(
    new URL("../packages/ui/src/kit/bundle.css", import.meta.url),
  );
  return [PAGE_LAYER_ORDER, ...faces, withoutImports(kit)].join("\n");
}
