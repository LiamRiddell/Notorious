/**
 * @module
 * What the Font dropdown lists (#125, ADR-0252): the closed list of typefaces narrowed by the
 * words typed in its search box, each as a menu row drawn in its own face. The search reads the
 * name and the group ("serif", "handwritten"), ignores case, accents and spacing, and holds a
 * query to a few characters, so a pasted page of text narrows to nothing rather than costing
 * anything. Nothing here touches the page: the Font panel (`stylePanel.tsx`) draws the rows.
 */
import { FONT_CATALOG, FONT_FAMILIES, type FontEntry, fontStack } from "@notorious/model/blocks";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { translate } from "./language.ts";

/**
 * The most characters of a search the list reads.
 */
export const MAX_FONT_QUERY = 48;

/**
 * Text as the search compares it: letters of any case and accent folded together, spaces and
 * dashes dropped.
 */
export function foldFontText(text: string): string {
  return text
    .slice(0, MAX_FONT_QUERY * 4)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s\-_]+/gu, "");
}

/**
 * The typefaces whose name or group holds what was typed, in list order; all of them for an empty
 * search. A query longer than the limit is cut to it.
 */
export function matchingFonts(query: string): readonly FontEntry[] {
  const wanted = foldFontText(query.slice(0, MAX_FONT_QUERY));
  const all = FONT_FAMILIES.map((id) => FONT_CATALOG[id]);
  if (wanted.length === 0) return all;
  return all.filter((font) =>
    foldFontText(font.label).includes(wanted) || foldFontText(font.group).includes(wanted) ||
    foldFontText(font.id).includes(wanted)
  );
}

/**
 * The value a font's row carries, which names the field it sets.
 */
export function fontRowValue(font: FontEntry): string {
  return `fontFamily:${font.id}`;
}

/**
 * The typeface a row's value names, or null for a value that names none this build lists.
 */
export function fontOfRow(value: string): FontEntry | null {
  const prefix = "fontFamily:";
  if (!value.startsWith(prefix)) return null;
  return FONT_FAMILIES.map((id) => FONT_CATALOG[id]).find((font) =>
    font.id === value.slice(prefix.length)
  ) ?? null;
}

/**
 * The menu's rows for a search: each match as a radio row whose name is drawn in its own face,
 * the typeface now in use checked (none for a mixed selection), and a disabled row saying so when
 * nothing matches.
 */
export function fontRows(
  query: string,
  now: string | undefined,
): Exclude<NuiMenuItem, string>[] {
  const fonts = matchingFonts(query);
  if (fonts.length === 0) return [{ label: translate("fnt.noMatch"), disabled: true }];
  return fonts.map((font) => ({
    type: "radio" as const,
    label: font.label,
    value: fontRowValue(font),
    checked: now === font.id,
    // Each name in its own face at `text-body` (15), as the reference whiteboard's picker draws it
    // (#1877).
    style: {
      fontFamily: fontStack(font.id),
      fontSize: "var(--text-body-size)",
      lineHeight: "var(--text-body-line)",
    },
  }));
}
