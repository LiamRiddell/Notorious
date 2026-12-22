/**
 * @module
 * The one text formatting bar's order (block kit K4, #1740): while text is edited, every kind with
 * text shows its text controls together, where the first of them stands, in one order: Text style,
 * Font, Size, the marks (Bold, Italic, Underline, Strikethrough, Code), Text color, Highlight,
 * Align, the lists, Link. A kind hides what it does not store and never reorders; its other
 * sections (a shape's border and fill, a sticky's author) keep their places around the run.
 *
 * ```mermaid
 * flowchart LR
 *   SORTED["Sections by order"] -->|"editing"| SPLIT{"A text control?"}
 *   SPLIT -->|"yes"| RUN["The run, in K4's order"]
 *   SPLIT -->|"no"| REST["Kept in place"]
 *   RUN & REST --> BAR["One bar"]
 * ```
 */
import { SECTION_ORDER } from "./shared/sections.ts";

/**
 * What the order reads of a section: its id and its order.
 */
interface Ordered {
  readonly id: string;
  readonly order: number;
}

/**
 * Each text control's place in K4's order, read from its section: by its order where that names
 * it alone, by its id where two kinds of section share an order (Highlight and a sticky's author).
 */
const K4_PLACES: readonly ((section: Ordered) => boolean)[] = Object.freeze([
  (section) => section.order === SECTION_ORDER.textStyle,
  (section) => section.order === SECTION_ORDER.font,
  (section) => section.order === SECTION_ORDER.fontSize,
  (section) => section.order === SECTION_ORDER.marks,
  (section) => section.id === "edit.textColor" || section.id.startsWith("style.textColor."),
  (section) => section.id === "edit.highlight" || section.id === "text.highlight",
  (section) => section.order === SECTION_ORDER.align,
  (section) => section.order === SECTION_ORDER.lists,
  (section) => section.order === SECTION_ORDER.textLink,
]);

/**
 * A section's place in K4's order, or -1 for a section that is no text control.
 */
export function k4Place(section: Ordered): number {
  return K4_PLACES.findIndex((names) => names(section));
}

/**
 * `sections`, already in their order, as the bar draws them: with no edit open, as they are;
 * while text is edited, the text controls gathered where the first of them stands, in K4's order
 * (equal places keep their order), the other sections around them as they were.
 */
export function editBarOrder<S extends Ordered>(sections: readonly S[], editing: boolean): S[] {
  if (!editing) return [...sections];
  const first = sections.findIndex((section) => k4Place(section) >= 0);
  if (first < 0) return [...sections];
  const text = sections.filter((section) => k4Place(section) >= 0);
  const run = text
    .map((section, index) => ({ section, index, place: k4Place(section) }))
    .sort((one, other) => one.place - other.place || one.index - other.index)
    .map((each) => each.section);
  const others = sections.filter((section) => k4Place(section) < 0);
  return [...others.slice(0, first), ...run, ...others.slice(first)];
}
