/**
 * @module
 * The typefaces a block's text may take (ADR-0252): a closed list of fonts under the SIL Open
 * Font License that the app carries itself, so text looks the same on every machine and nothing
 * is fetched from the web. The list holds each face's id (the name a style stores), the name
 * a person reads, the group it sits in and the CSS family and fallback it is drawn with. An id
 * this build does not list, which a newer build may write, is read as the default and never
 * rewritten (`fontOf`), so adding faces needs no format step.
 *
 * `sans`, `serif` and `mono` are the ids older boards already hold; they keep their meaning and
 * now name Bricolage Grotesque, Noto Serif and DM Mono. Text whose style names no face is drawn
 * in the canvas faces, Noto Sans and Noto Sans Mono (ADR-0415, `CANVAS_FONT_STACK`), and so is
 * text whose id this build does not list.
 */
import { CJK_FALLBACK_STACK } from "./cjkFonts.ts";
import { CANVAS_FAMILY, CANVAS_MONO_FAMILY, SCRIPT_FALLBACK_STACK } from "./scriptFonts.ts";

/**
 * The groups the font list is shown in, in the order a person reads them.
 */
export const FONT_GROUPS = Object.freeze(
  ["sans", "serif", "mono", "rounded", "handwritten", "display"] as const,
);

/**
 * One group of typefaces.
 */
export type FontGroup = (typeof FONT_GROUPS)[number];

/**
 * One typeface in the list.
 */
export interface FontEntry {
  /**
   * The name a style stores.
   */
  readonly id: string;
  /**
   * The name a person reads, which is also the name it is drawn in.
   */
  readonly label: string;
  /**
   * Where the face sits in the picker.
   */
  readonly group: FontGroup;
  /**
   * The CSS family the app's `@font-face` rule declares.
   */
  readonly family: string;
  /**
   * The generic family text falls back to while the face loads or where a script is not covered.
   */
  readonly generic: "sans-serif" | "serif" | "monospace" | "cursive";
}

/**
 * The ids of the typefaces, in the order the picker shows them.
 */
export const FONT_FAMILIES = Object.freeze(
  [
    "sans",
    "inter",
    "noto-sans",
    "serif",
    "lora",
    "playfair-display",
    "mono",
    "jetbrains-mono",
    "fira-code",
    "nunito",
    "comfortaa",
    "caveat",
    "neucha",
    "oswald",
  ] as const,
);

/**
 * One typeface's id.
 */
export type FontFamily = (typeof FONT_FAMILIES)[number];

/**
 * The typeface text takes where a style names none, or names one this build does not list: Noto
 * Sans, the canvas face (ADR-0415). A style that stores `sans` keeps Bricolage Grotesque.
 */
export const DEFAULT_FONT_FAMILY: FontFamily = "noto-sans";

/**
 * The typeface a sticky's Aa switch gives its text besides the regular one.
 */
export const HANDWRITTEN_FONT_FAMILY: FontFamily = "caveat";

/**
 * Every typeface, by id.
 */
export const FONT_CATALOG: Readonly<Record<FontFamily, FontEntry>> = Object.freeze({
  "sans": entry("sans", "Bricolage Grotesque", "sans", "Bricolage Grotesque", "sans-serif"),
  "inter": entry("inter", "Inter", "sans", "Inter", "sans-serif"),
  "noto-sans": entry("noto-sans", "Noto Sans", "sans", "Noto Sans", "sans-serif"),
  "serif": entry("serif", "Noto Serif", "serif", "Noto Serif", "serif"),
  "lora": entry("lora", "Lora", "serif", "Lora", "serif"),
  "playfair-display": entry(
    "playfair-display",
    "Playfair Display",
    "serif",
    "Playfair Display",
    "serif",
  ),
  "mono": entry("mono", "DM Mono", "mono", "DM Mono", "monospace"),
  "jetbrains-mono": entry(
    "jetbrains-mono",
    "JetBrains Mono",
    "mono",
    "JetBrains Mono",
    "monospace",
  ),
  "fira-code": entry("fira-code", "Fira Code", "mono", "Fira Code", "monospace"),
  "nunito": entry("nunito", "Nunito", "rounded", "Nunito", "sans-serif"),
  "comfortaa": entry("comfortaa", "Comfortaa", "rounded", "Comfortaa", "sans-serif"),
  "caveat": entry("caveat", "Caveat", "handwritten", "Caveat", "cursive"),
  "neucha": entry("neucha", "Neucha", "handwritten", "Neucha", "cursive"),
  "oswald": entry("oswald", "Oswald", "display", "Oswald", "sans-serif"),
});

/**
 * Builds one list entry.
 */
function entry(
  id: FontFamily,
  label: string,
  group: FontGroup,
  family: string,
  generic: FontEntry["generic"],
): FontEntry {
  return Object.freeze({ id, label, group, family, generic });
}

/**
 * The typefaces' ids as a `Set`, so `__proto__` or a look-alike name is no typeface.
 */
const FONT_IDS: ReadonlySet<string> = new Set(FONT_FAMILIES);

/**
 * Whether a value is the id of a typeface this build carries.
 */
export function isFontFamily(value: unknown): value is FontFamily {
  return typeof value === "string" && FONT_IDS.has(value);
}

/**
 * The entry for a typeface id, or the default's where the id is not one this build lists.
 */
export function fontEntry(id: unknown): FontEntry {
  return FONT_CATALOG[isFontFamily(id) ? id : DEFAULT_FONT_FAMILY];
}

/**
 * The faces every stack falls to before any face of the system: the canvas face, which holds
 * Latin, Greek and Cyrillic with their extensions, then the script faces and the CJK faces, each
 * holding nothing until the page is handed one of its slices (ADR-0415, ADR-0261).
 */
const BUNDLED_FALLBACKS = `"${CANVAS_FAMILY}", ${SCRIPT_FALLBACK_STACK}, ${CJK_FALLBACK_STACK}`;

/**
 * The CSS font family list canvas text is drawn in where a block names no face (ADR-0415): Noto
 * Sans, the script faces, the CJK faces, and only then the generic family. No face of the system
 * is named, so a character any bundled face holds is drawn alike on Windows, macOS and Linux.
 */
export const CANVAS_FONT_STACK = `${BUNDLED_FALLBACKS}, sans-serif`;

/**
 * The CSS font family list Solve lines and code are drawn in where a block names no face: Noto
 * Sans Mono, then the canvas stack's faces for what it does not hold, then the generic family.
 */
export const CANVAS_MONO_FONT_STACK = `"${CANVAS_MONO_FAMILY}", ${BUNDLED_FALLBACKS}, monospace`;

/**
 * The CSS font family list a typeface is drawn with: its family, then the bundled faces (the
 * canvas face, the script faces and the CJK faces, ADR-0415), then the generic family. A mono
 * face falls to the canvas mono face first, so a character it lacks keeps the mono advance. The
 * faces the kit's chrome also uses add the same system fallbacks the kit does, after every bundled
 * face, so they draw only a character no bundled face holds.
 */
export function fontStack(id: unknown): string {
  const font = fontEntry(id);
  const system = font.generic === "sans-serif"
    ? ', ui-sans-serif, system-ui, -apple-system, "Segoe UI"'
    : font.generic === "monospace"
    ? ', ui-monospace, "SF Mono", Menlo, Consolas'
    : "";
  const mono = font.generic === "monospace" ? `"${CANVAS_MONO_FAMILY}", ` : "";
  const fallbacks = font.family === CANVAS_FAMILY
    ? BUNDLED_FALLBACKS.slice(`"${CANVAS_FAMILY}", `.length)
    : `${mono}${BUNDLED_FALLBACKS}`;
  return `"${font.family}", ${fallbacks}${system}, ${font.generic}`;
}

/**
 * The typefaces by group, each group's in list order, for the picker.
 */
export function fontsByGroup(): readonly {
  readonly group: FontGroup;
  readonly fonts: readonly FontEntry[];
}[] {
  return FONT_GROUPS.map((group) => ({
    group,
    fonts: FONT_FAMILIES.map((id) => FONT_CATALOG[id]).filter((font) => font.group === group),
  })).filter((section) => section.fonts.length > 0);
}
