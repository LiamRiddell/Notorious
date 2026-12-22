/**
 * @module
 * A kind's row of the one interaction model (design specification §4.23.21, ADR-0417): how a
 * person works a block of the kind, declared once in its definition and read by the shared
 * gestures in `@notorious/canvas` and the shared entry points and menu in `@notorious/app`. A
 * kind declares its row and never handles a press, a double click, Enter or a menu itself, so
 * every kind behaves the same wherever a rule is shared.
 *
 * The row holds only what the definition does not already say: the handles (rule R1) come from
 * `resize` and turning (rule R5) from `rotatable`, so the two can never disagree.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["The kind's row in its definition"] --> CANVAS["@notorious/canvas: add drag, dots"]
 *   ROW --> APP["@notorious/app: typing, opening on create, kind rows"]
 * ```
 */

/**
 * The text a double click edits where it sits (rule T1): the block's own text, its title, its
 * name, its caption, its label, or none.
 */
export type TextInPlace = "text" | "title" | "name" | "caption" | "label" | "none";

/**
 * What a printable key typed with the block selected alone does (rule T4): replace its text with
 * the key, add the key at the end of its text, or nothing.
 */
export type TypingEntry = "replace" | "append" | "none";

/**
 * What a double click and Enter run (rules T3 and T6): open the edit of its text in place, or
 * the kind's own action for a kind with no text in place: open what it links to, crop, step into
 * a group, open a diagram's source, or nothing at all.
 */
export type Activation = "edit" | "open" | "crop" | "step-in" | "source" | "nothing";

/**
 * What a block made from the rail does at once (rule T7): open its edit, or wait selected.
 */
export type CreateEntry = "edit" | "select";

/**
 * What a drag with the kind's add tool draws (rule P2): a box, a box that keeps the kind's
 * proportions unless Shift is held (a sticky), a width, a freehand stroke, or nothing, the tool
 * placing the default size at the press.
 */
export type DrawToAdd = "box" | "box-ratio" | "width" | "ink" | "none";

/**
 * When the block shows its four connection dots (rule D1): hovered or selected alone, only
 * selected alone (a frame, so a hover reaches the cards inside it), or never.
 */
export type DotsRule = "hover" | "selected" | "none";

/**
 * Which of its resize rule's handles a kind shows (rule R1): all of them, or its corners alone (a
 * note, a link card and a frame show four corners, as the reference whiteboard's do, and keep their
 * resize rule).
 */
export type HandleSet = "all" | "corners";

/**
 * The most rows a kind puts first in the right-click menu (rule N1, group 1).
 */
export const KIND_ROWS_MOST = 4;

/**
 * The longest kit icon name a header may name, in characters.
 */
export const HEADER_ICON_LONGEST = 64;

/**
 * The tones a kind may give its header's icon: each names the kit's `tone-<tone>-fg` token, the
 * only color a header carries besides the selection's (design specification 3.1, M0.1).
 */
export const HEADER_TONES = Object.freeze(
  ["neutral", "blue", "green", "amber", "red", "violet", "pink", "signal"] as const,
);

/**
 * One of the tones a kind may give its header's icon.
 */
export type HeaderTone = (typeof HEADER_TONES)[number];

/**
 * A kind's block header (design specification §3.6): the one title row drawn above the block and
 * outside it, at one size on screen at every zoom, by the canvas's shared header layer. The kind
 * names only its icon; the title is the block's own and an untitled block shows the kind's noun.
 */
export interface HeaderRow {
  /**
   * The kit icon drawn at the header's start (`@notorious/ui` `iconPath`), a lowercase name of
   * letters, digits and dashes.
   */
  readonly icon: string;
  /**
   * Whether the header shows while the block is neither selected nor under the pointer (ADR-0455);
   * left out, it does. A picture and a group read as content, so theirs shows only on a hover or
   * a selection.
   */
  readonly atRest?: boolean;
  /**
   * The tone of the icon at rest and under the pointer (`tone-<tone>-fg`): a diagram's is blue.
   * Left out, the icon is `muted-foreground` and then `foreground`. A selected header's icon is
   * always `selection`.
   */
  readonly tone?: HeaderTone;
}

/**
 * One kind's row of the interaction model (§4.23.21).
 */
export interface InteractionRow {
  readonly textInPlace: TextInPlace;
  readonly typing: TypingEntry;
  readonly activation: Activation;
  readonly onCreate: CreateEntry;
  readonly drawToAdd: DrawToAdd;
  readonly dots: DotsRule;
  readonly handles: HandleSet;
  /**
   * Whether the block under the pointer is outlined in the selection blue with the select tool
   * (ADR-0442); left out, it is. A sticky is not, as the reference whiteboard outlines no sticky on
   * hover: its paper and lift already say where it is. A block someone else holds is outlined in
   * their color whatever this says.
   */
  readonly hoverOutline?: boolean;
  /**
   * The ids of the kind's own menu rows, in the order they show, first in the menu: at most
   * `KIND_ROWS_MOST`, each named once.
   */
  readonly kindRows: readonly string[];
  /**
   * The kind's block header (§3.6), drawn by the shared header layer; left out, the kind has
   * none (a sticky, a shape, a text: the content is its own label).
   */
  readonly header?: HeaderRow;
}

/**
 * The row of the lines between blocks (§4.23.21, Line): a label edited in place, no typing to
 * edit, a double click that adds a label, and no dots. Lines are no block kind, so their row is
 * declared here, once, for the connectors plugin's view and the shared menu to read.
 */
export const LINE_INTERACTION: InteractionRow = Object.freeze({
  textInPlace: "label",
  typing: "none",
  activation: "edit",
  onCreate: "select",
  drawToAdd: "none",
  dots: "none",
  handles: "all",
  kindRows: Object.freeze(["line-label", "line-type", "line-ends", "line-reverse"]),
});

/**
 * What is wrong with a row, or null: every value one the model names, typing only on a kind with
 * text in place, an edit on create or on a double click only where there is text to edit (a
 * diagram's source counts as its own), and at most four kind rows, each a name given once.
 */
export function interactionProblem(row: InteractionRow | undefined): string | null {
  if (row === undefined || row === null || typeof row !== "object") {
    return "declares no interaction row";
  }
  const named = valueProblem(row);
  if (named !== null) return named;
  const hasText = row.textInPlace !== "none";
  if (!hasText && row.typing !== "none") return "starts an edit on typing with no text in place";
  if (!hasText && row.activation === "edit") return "opens an edit with no text in place";
  if (!hasText && row.onCreate === "edit" && row.activation !== "source") {
    return "opens an edit on create with no text in place";
  }
  const outline: unknown = Reflect.get(row, "hoverOutline");
  if (outline !== undefined && typeof outline !== "boolean") return "says hoverOutline badly";
  return kindRowsProblem(row.kindRows) ?? headerProblem(row.header);
}

/**
 * What is wrong with a kind's header, or null: none at all, or an object naming one kit icon by
 * a lowercase name of letters, digits and dashes no longer than `HEADER_ICON_LONGEST`, a boolean
 * atRest and a tone the model names.
 */
function headerProblem(header: unknown): string | null {
  if (header === undefined) return null;
  if (header === null || typeof header !== "object") return "declares a header that is no row";
  const icon: unknown = Reflect.get(header, "icon");
  const named = typeof icon === "string" && icon.length <= HEADER_ICON_LONGEST &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(icon);
  if (!named) return "names its header's icon badly";
  const atRest: unknown = Reflect.get(header, "atRest");
  if (atRest !== undefined && typeof atRest !== "boolean") return "says its header's atRest badly";
  const tone: unknown = Reflect.get(header, "tone");
  const toned = tone === undefined ||
    (typeof tone === "string" && HEADER_TONES.some((known) => known === tone));
  return toned ? null : "names its header's tone badly";
}

/**
 * The values each field of a row allows.
 */
const ALLOWED: {
  readonly [F in Exclude<keyof InteractionRow, "kindRows" | "header" | "hoverOutline">]:
    readonly string[];
} = Object.freeze({
  textInPlace: ["text", "title", "name", "caption", "label", "none"],
  typing: ["replace", "append", "none"],
  activation: ["edit", "open", "crop", "step-in", "source", "nothing"],
  onCreate: ["edit", "select"],
  drawToAdd: ["box", "box-ratio", "width", "ink", "none"],
  dots: ["hover", "selected", "none"],
  handles: ["all", "corners"],
});

/**
 * The first field of a row holding a value the model does not name, or null.
 */
function valueProblem(row: InteractionRow): string | null {
  for (const [field, allowed] of Object.entries(ALLOWED)) {
    const value: unknown = Reflect.get(row, field);
    if (typeof value !== "string" || !allowed.includes(value)) {
      return `has an interaction ${field} the model does not name`;
    }
  }
  return null;
}

/**
 * What is wrong with a kind's menu rows, or null.
 */
function kindRowsProblem(rows: unknown): string | null {
  if (!Array.isArray(rows)) return "lists no kind rows";
  if (rows.length > KIND_ROWS_MOST) return `lists more than ${KIND_ROWS_MOST} kind rows`;
  const seen = new Set<string>();
  for (const id of rows) {
    if (typeof id !== "string" || !/^[a-z][a-z-]*$/.test(id)) return "names a kind row badly";
    if (seen.has(id)) return `names the kind row ${id} twice`;
    seen.add(id);
  }
  return null;
}
