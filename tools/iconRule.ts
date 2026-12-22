/**
 * @module
 * The icon rule's check (ADR-0473, docs/product/design-philosophy.md "Icons"): every icon on
 * screen is a Phosphor drawing at its one weight, in one of five size tokens, drawn through the
 * one adapter. The check reads shipped source and reports each place that breaks it, so a later
 * change cannot slip in another icon library, a hand-made SVG used as an icon, a size written in
 * pixels, a weight, or a second way to reach the drawing table.
 *
 * ```mermaid
 * flowchart LR
 *   FILES["packages, apps, storybook sources"] --> SCAN["findIconViolations(file, text)"]
 *   SCAN --> LIB["other icon library"]
 *   SCAN --> SVG["svg written by hand"]
 *   SCAN --> SIZE["no size name, or a raw size"]
 *   SCAN --> WEIGHT["a weight prop"]
 *   SCAN --> TABLE["the drawing table read outside the adapter"]
 * ```
 */

/**
 * The rule a finding breaks.
 */
export type IconRuleName =
  | "other-library"
  | "hand-drawn-svg"
  | "raw-icon-size"
  | "icon-weight"
  | "drawing-table";

/**
 * One place that breaks the rule.
 */
export interface IconFinding {
  /**
   * The file, relative to the workspace root, with forward slashes.
   */
  readonly file: string;
  /**
   * The line, counted from 1.
   */
  readonly line: number;
  readonly rule: IconRuleName;
  /**
   * What is wrong and what to write instead.
   */
  readonly message: string;
}

/**
 * The names of the five icon sizes, from the `icon-*` tokens (14, 16, 18, 20 and 24 px).
 */
export const ICON_SIZE_NAMES: readonly string[] = Object.freeze(["xs", "sm", "md", "lg", "xl"]);

/**
 * Icon libraries no shipped source imports (`from "..."` or `import("...")`), as the start of a
 * package name. Phosphor itself is read only by `tools/icons.ts`, which writes the table.
 */
export const OTHER_ICON_LIBRARIES: readonly string[] = Object.freeze([
  "lucide-react",
  "@phosphor-icons/",
  "phosphor-react",
  "react-icons",
  "@mui/icons-material",
  "@heroicons/",
  "@tabler/icons",
  "@radix-ui/react-icons",
  "feather-icons",
  "material-symbols",
  "@fortawesome/",
  "@iconify/",
]);

/**
 * The files that write `<svg` or an svg string for something that is not an icon, each with what
 * it draws. Everything else that draws an icon goes through the adapter.
 */
export const NOT_ICON_DRAWINGS: Readonly<Record<string, string>> = Object.freeze({
  "packages/app/src/blocks/boardLink/preview.tsx": "the picture of a linked board's tiles",
  "packages/app/src/kitCards/kitCards.tsx": "a buried connector, board content",
  "packages/canvas/src/blockHeaders.ts": "the mask the adapter's path data is drawn through",
  "packages/canvas/src/svgContext.ts":
    "the board's own SVG export, a vector picture of its blocks, not an icon",
  "packages/diagrams/src/drawnSvg.ts": "a diagram library's output, read and checked",
  "packages/plugin-drawings/src/strokeCard.tsx": "a pen stroke, board content",
  "packages/plugin-drawings/src/strokeDefinition.ts": "a pen stroke, board content",
  "packages/plugin-shapes/src/shapeCard.tsx": "a shape, board content",
  "packages/ui/src/brand.ts": "the brand mark, which is not an icon",
  "packages/ui/src/icons.ts": "the adapter itself",
  "packages/ui/src/react/styleLines.tsx": "a sample of a stroke style, not a glyph",
  "storybook/harness/boardPreviewStory.tsx": "a stand-in picture for a story",
  "storybook/harness/pictureFadeStory.tsx": "a stand-in picture for a story",
});

/**
 * The files that may write an icon's size as a number, each with why: the glyph scales with a
 * block's own size, so no token can name it.
 */
export const SCALED_WITH_THEIR_BLOCK: Readonly<Record<string, string>> = Object.freeze({
  "packages/app/src/blocks/linkCard/card.tsx":
    "the play icon on a video card's disc grows with the card, as the canvas draws it",
  "packages/plugin-frames/src/frameCard.tsx":
    "the cover of a frame hiding its contents grows with the frame, as the canvas draws it",
});

/**
 * The files that read the drawing table directly (`iconPath`, `iconSvg`, `iconSet`, the tables):
 * the adapter, the kit's global, and the three places that hand drawings to something that cannot
 * draw a React icon, each with what it does.
 */
export const DRAWING_TABLE_READERS: Readonly<Record<string, string>> = Object.freeze({
  "packages/ui/module.ts": "the adapter's public face",
  "packages/ui/src/icons.ts": "the adapter",
  "packages/ui/src/iconMap.ts": "the table's names, written by tools/icons.ts",
  "packages/ui/src/iconPaths.ts": "the table's drawings, written by tools/icons.ts",
  "packages/ui/src/kitGlobals.ts": "hands the table to the kit before it loads",
  "packages/ui/src/react/icon.tsx": "the React Icon, at a size token",
  "packages/app/src/plugins/pageComposition.ts": "hands the table to the canvas once",
  "packages/app/src/blocks/note/picture.ts": "the glyphs the canvas paints into a note's picture",
  "packages/plugin-stamps/src/stampLooks.ts": "registers a stamp's glyph from a kit drawing",
  "packages/plugin-shapes/src/shapeOutlineIcons.ts": "draws a shape's outline at the set's line",
});

/**
 * The names the adapter exports that read the drawing table.
 */
const TABLE_NAMES = [
  "iconPath",
  "iconSvg",
  "iconSet",
  "ICON_PATHS",
  "ICON_MAP",
  "ICON_ALWAYS_FILLED",
];

/**
 * The text of `source` with comments blanked and every line break kept, so a word in a comment
 * is never a finding and line numbers stay true.
 */
export function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(
      /(^|[^:"'`\\])\/\/[^\n]*/g,
      (line, lead: string) => lead + " ".repeat(line.length - lead.length),
    );
}

/**
 * The line a character offset is on, counted from 1.
 */
function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index++) if (text.charCodeAt(index) === 10) line++;
  return line;
}

/**
 * The opening tag of each icon element in `text` (`<Nui.Icon`, `<Icon`, `<Nui.WorkingIcon`), with
 * where it starts and the attributes up to its end, braces balanced so an expression holding `>`
 * does not end it early.
 */
function iconTags(text: string): { readonly offset: number; readonly attributes: string }[] {
  const tags: { offset: number; attributes: string }[] = [];
  const opening = /<(?:Nui\.Icon|Icon|Nui\.WorkingIcon)(?=[\s/>])/g;
  for (let match = opening.exec(text); match !== null; match = opening.exec(text)) {
    let depth = 0;
    let end = match.index + match[0].length;
    while (end < text.length) {
      const character = text.charAt(end);
      if (character === "{") depth++;
      else if (character === "}") depth--;
      else if (character === ">" && depth === 0) break;
      end++;
    }
    tags.push({ offset: match.index, attributes: text.slice(match.index + match[0].length, end) });
  }
  return tags;
}

/**
 * Whether `attributes` give the size as one of the five names, written out as a string.
 */
function namesASize(attributes: string): boolean {
  const written = /\bsize=(?:"([^"]*)"|\{\s*"([^"]*)"\s*\})/.exec(attributes);
  const name = written?.[1] ?? written?.[2];
  return name !== undefined && ICON_SIZE_NAMES.includes(name);
}

/**
 * A place in the text, by character offset, that breaks one rule.
 */
interface Hit {
  readonly offset: number;
  readonly rule: IconRuleName;
  readonly message: string;
}

/**
 * Each import of another icon library in `text`.
 */
function libraryHits(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const library of OTHER_ICON_LIBRARIES) {
    // The name is escaped, so a dot or a slash in it matches only itself.
    const escaped = library.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const importing = new RegExp(`(?:from\\s+|import\\(\\s*|import\\s+)["']${escaped}`, "g");
    for (const match of text.matchAll(importing)) {
      const message = `Draw icons through the adapter, not "${library}".`;
      hits.push({ offset: match.index, rule: "other-library", message });
    }
  }
  return hits;
}

/**
 * Each svg written in `text`, as an element or inside a string.
 */
function svgHits(text: string): Hit[] {
  const message = "An icon is a Phosphor drawing from the adapter.";
  return [...text.matchAll(/<svg[\s>]|["'`]<svg[\s>]/g)].map((match) => ({
    offset: match.index,
    rule: "hand-drawn-svg",
    message,
  }));
}

/**
 * Each read of the drawing table in `text`.
 */
function tableHits(text: string): Hit[] {
  const reading = new RegExp(`\\b(?:${TABLE_NAMES.join("|")})\\b`, "g");
  return [...text.matchAll(reading)].map((match) => ({
    offset: match.index,
    rule: "drawing-table",
    message: `Reach the drawing through the Icon, not ${match[0]}.`,
  }));
}

/**
 * Each icon element in `text` that writes a weight, or names no size of the five unless its file
 * is one whose glyph scales with its block.
 */
function tagHits(text: string, scaled: boolean): Hit[] {
  const hits: Hit[] = [];
  for (const tag of iconTags(text)) {
    if (/\bweight=/.test(tag.attributes)) {
      const message = "An icon has one weight; its active form is `filled`.";
      hits.push({ offset: tag.offset, rule: "icon-weight", message });
    }
    if (!scaled && !namesASize(tag.attributes)) {
      const message = 'Name the size: size="xs", "sm", "md", "lg" or "xl".';
      hits.push({ offset: tag.offset, rule: "raw-icon-size", message });
    }
  }
  return hits;
}

/**
 * Every place `source`, the text of `file`, breaks the icon rule. A file in a table above is
 * excused from that table's rule only, and the tables are the whole list of exceptions.
 */
export function findIconViolations(file: string, source: string): IconFinding[] {
  const text = withoutComments(source);
  const excused = (table: Readonly<Record<string, string>>) => Object.hasOwn(table, file);
  const isTest = /(^|\/)tests?\//.test(file);
  const hits = [
    ...libraryHits(text),
    ...(excused(NOT_ICON_DRAWINGS) ? [] : svgHits(text)),
    ...(excused(DRAWING_TABLE_READERS) || isTest ? [] : tableHits(text)),
    ...tagHits(text, excused(SCALED_WITH_THEIR_BLOCK)),
  ];
  return hits.map((hit) => ({
    file,
    line: lineOf(text, hit.offset),
    rule: hit.rule,
    message: hit.message,
  }));
}
