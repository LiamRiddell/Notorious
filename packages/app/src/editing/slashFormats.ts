/**
 * @module
 * The Markdown rows a note's slash menu offers after the kinds (#1839, ADR-0467), kept apart from
 * the menu's CodeMirror parts so the page's first script, which holds the menus' store, never
 * reaches the editor's second script.
 */
import type { SlashFormat } from "../blocks/shared/editingContract.ts";
import type { MessageId } from "../messages/english.ts";

/**
 * The Markdown rows a note's menu adds after the kinds (#1839, ADR-0467), in the reference
 * whiteboard's doc order, with the words and the glyph of each.
 */
export const SLASH_FORMATS: readonly {
  readonly format: SlashFormat;
  readonly label: MessageId;
  readonly icon: string;
}[] = Object.freeze([
  { format: "heading1", label: "bar.heading1", icon: "heading" },
  { format: "heading2", label: "bar.heading2", icon: "heading" },
  { format: "heading3", label: "bar.heading3", icon: "heading" },
  { format: "check", label: "bar.checklist", icon: "list-checks" },
  { format: "divider", label: "bar.divider", icon: "minus" },
  { format: "quote", label: "bar.quote", icon: "quote" },
]);

/**
 * Whether `value` is one of the formats the menu writes; a name that is none (`__proto__`) is not.
 */
export function isSlashFormat(value: unknown): value is SlashFormat {
  return typeof value === "string" && SLASH_FORMATS.some((row) => row.format === value);
}
