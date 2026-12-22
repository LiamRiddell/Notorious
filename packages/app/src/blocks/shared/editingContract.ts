/**
 * @module
 * The editing types a kind's module needs: what an edit is on, which field, where the caret
 * goes, the session that one edit is, how it ended, and the link a kind's editor and its fields
 * talk to. The edit controller (packages/app/src/editing/) runs every edit through them, so a
 * kind brings only an editor that draws its kit part in its editing state with the shared
 * fields inside it (docs/architecture/block-modules.md, The editing lifecycle).
 */
import type { EditorState, Transaction, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { LineResult, Point, SceneBlock } from "@notorious/canvas";
import type { ConvertibleKind, InlineMark, LineFormat, TextMark } from "@notorious/model/blocks";
import type { MarkdownFormat } from "@notorious/commands";

/**
 * What an edit is on: a block, or (with #62) a connector's label.
 */
export type EditTarget =
  | { readonly item: "block"; readonly id: string }
  | { readonly item: "connector"; readonly id: string };

/**
 * Which stored text an edit is in. How it is drawn (a heading, a name band) comes from the
 * kind's `TitleRole`.
 */
export type EditField = "title" | "text";

/**
 * Where the caret goes when an edit opens; `replace` starts from the key that opened it, and
 * `append` adds that key at the end of the text already there (rule T4, ADR-0417).
 */
export type EditEntry = "pointer" | "end" | "select-all" | "replace" | "append";

/**
 * A request to edit: the field (the view's choice when left out), the entry, for `pointer` the
 * board point the caret goes nearest, and for `replace` and `append` the text that opened it.
 */
export interface EditRequest {
  readonly field?: EditField;
  readonly entry: EditEntry;
  readonly caret?: Point;
  readonly seed?: string;
}

/**
 * The fields an edit holds, as the editor holds them.
 */
export type EditValues = Readonly<Partial<Record<EditField, string>>>;

/**
 * One edit of one item. There is no screen point: the editor sits on the item, wherever the
 * camera is.
 */
export interface EditSession {
  /**
   * A fresh id per edit: the group every change it sends belongs to, so the board undoes the
   * whole edit as one change.
   */
  readonly id: string;
  readonly target: EditTarget;
  /**
   * The block's kind, or the connector's type.
   */
  readonly kind: string;
  readonly field: EditField;
  readonly entry: EditEntry;
  readonly caret: Point | null;
  readonly seed: string | null;
  /**
   * The values the edit opened with.
   */
  readonly opened: EditValues;
}

/**
 * Why an edit ended: `convert` is a choice from the slash menu (#489), which ends the edit for
 * the block to become another kind; `next-right` and `next-below` are Tab and Shift+Tab in a field whose Tab
 * makes the next block (a sticky's, #205), which ends the edit for the next one's; `lock-lost` is
 * the board answering that someone else holds the block (#143).
 */
export type LeaveReason =
  | "escape"
  | "commit-key"
  | "next-right"
  | "next-below"
  | "map-child"
  | "map-sibling"
  | "map-promote"
  | "press-away"
  | "switch"
  | "convert"
  | "close"
  | "lock-lost"
  | "removed";

/**
 * How an edit ended, for the kind's `editEnd`.
 */
export interface EditOutcome {
  readonly reason: LeaveReason;
  readonly values: EditValues;
  readonly committed: boolean;
}

/**
 * What Enter does in a field: a new line, a move to the next field, leaving the edit, or, in a
 * mind map node with a parent, ending the edit and adding a sibling after it (#166), a new line
 * otherwise.
 */
export type EnterAction = "newline" | "next" | "leave" | "sibling";

/**
 * What Tab does in a field (#138): indent the lines it touches by two spaces, Shift+Tab taking
 * them back (a note's text); end the edit and make the next block to the right, Shift+Tab below
 * and Ctrl or Cmd with D as Tab (a sticky's, #205); end the edit and add a mind map child to
 * the block (a shape's, #166); or nothing, the keyboard staying in the field.
 */
export type TabAction = "indent" | "next" | "stay" | "child";

/**
 * How one field behaves in its kind's editor.
 */
export interface FieldBehavior {
  /**
   * One line only: a pasted line break becomes a space.
   */
  readonly singleLine: boolean;
  /**
   * Whether long lines wrap inside the part; a field that does not wrap scrolls sideways.
   */
  readonly wraps: boolean;
  /**
   * The most characters the field holds; typing or pasting past it is refused with a note,
   * never cut, except a paste into a one line field, which is cut to fit with a note (#204).
   */
  readonly maxLength: number;
  readonly enter: EnterAction;
  readonly tab: TabAction;
  /**
   * Whether Backspace at the start of the empty field moves to the field before it.
   */
  readonly backToPrevious: boolean;
  /**
   * The field's name for assistive technology ("Sticky text").
   */
  readonly label: string;
  /**
   * What the empty field shows ("Untitled frame").
   */
  readonly placeholder: string;
  /**
   * The marks the field's text takes (ADR-0121): bold, italic and the rest, drawn in the editor
   * and set with their keys. Left out for a plain field: a title, a note's text.
   */
  readonly marks?: readonly InlineMark[];
  /**
   * Whether the field's lines can be list items (ADR-0121): a text block's text. Its lists are
   * drawn in the editor and set with their keys.
   */
  readonly lists?: boolean;
  /**
   * Whether the field's text is Markdown its toolbar writes into (#203): a note's text, whose
   * emphasis, headings, lists and links are the characters a person would type.
   */
  readonly markdown?: boolean;
  /**
   * Whether `/` typed alone on a line opens the slash menu that turns the block into another
   * kind (#489, ADR-0262): the text of a sticky, a text block and a note.
   */
  readonly slash?: boolean;
}

/**
 * The Markdown a note's slash menu writes on its line (#1839): Heading 1 to 3, a checklist item, a
 * divider and a quote.
 */
export type SlashFormat = Extract<
  MarkdownFormat,
  "heading1" | "heading2" | "heading3" | "check" | "divider" | "quote"
>;

/**
 * One row the slash menu offers: a kind, as the context toolbar's Switch type names it, or, in a
 * note, a Markdown format written on the line.
 */
export interface SlashChoiceView {
  readonly kind: ConvertibleKind | SlashFormat;
  readonly label: string;
  readonly icon: string;
}

/**
 * The slash menu of a field while it is open: where the slash is drawn on the page, the kinds
 * still matching what was typed after it, the one chosen, and what a choice or a dismissal does.
 */
export interface SlashMenuView {
  readonly anchor: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly choices: readonly SlashChoiceView[];
  readonly chosen: number;
  /**
   * Takes the slash and what follows it out of the text and turns the block into `kind`, or
   * writes the Markdown `format` on the line.
   */
  choose(kind: ConvertibleKind | SlashFormat): void;
  /**
   * Closes the menu and leaves the slash in the text.
   */
  dismiss(): void;
}

/**
 * A field's editor as an edit's link reads and drives it: the parts of CodeMirror's
 * `EditorView` the link uses. A field's real view is one; a test hands a typed stand-in.
 */
export interface FieldView {
  readonly state: EditorState;
  readonly hasFocus: boolean;
  /**
   * Whether an input method is composing in the field.
   */
  readonly composing: boolean;
  readonly dom: {
    getBoundingClientRect(): {
      readonly left: number;
      readonly top: number;
      readonly right: number;
      readonly bottom: number;
    };
    readonly isConnected: boolean;
  };
  /**
   * The editor's own element, which the keys pressed while the edit opened are sent to once its
   * caret is in place (#1862); left out where a test builds the view by hand.
   */
  readonly contentDOM?: { dispatchEvent(event: Event): boolean };
  focus(): void;
  dispatch(...changes: TransactionSpec[]): void;
  // CodeMirror's own names, quoted because the style check reads them as ours.
  "posAtCoords"(coords: { readonly x: number; readonly y: number }, precise: false): number;
  requestMeasure<Measured>(request: {
    read(view: EditorView): Measured;
    write?(measured: Measured, view: EditorView): void;
    key?: unknown;
  }): void;
}

/**
 * A change to a field's editor as an edit's link reads it: the parts of CodeMirror's
 * `ViewUpdate` the link uses. Every update a field's view sends is one.
 */
export interface FieldUpdate {
  readonly transactions: readonly Transaction[];
  readonly state: EditorState;
  readonly selectionSet: boolean;
  readonly "docChanged": boolean;
  /**
   * Whether the field took or lost the keyboard; left out where a test builds the update by hand.
   */
  readonly focusChanged?: boolean;
  readonly view: FieldView;
}

/**
 * The editor's side of a session: what a kind's editor and the shared fields talk to. Every
 * keystroke reaches the link as a CodeMirror update, which it keeps without building strings;
 * it sends what changed to the board as registered commands a few times a second, so others
 * see the typing as it happens.
 */
export interface EditLink {
  readonly session: EditSession;
  /**
   * The text a field opens with: the block's, or the draft kept from an edit that could not be
   * saved.
   */
  initial(field: EditField): string;
  /**
   * The marks a field opens with (ADR-0121), or null for a field whose text holds none.
   */
  initialMarks(field: EditField): readonly TextMark[] | null;
  /**
   * The list lines a field opens with (ADR-0121), or null for a field whose text holds none.
   */
  initialLines(field: EditField): readonly LineFormat[] | null;
  /**
   * A field's editor is on screen; answers the function that lets it go.
   */
  attach(field: EditField, view: FieldView, behavior: FieldBehavior): () => void;
  /**
   * A field's editor changed (its text, its selection or its focus).
   */
  changed(field: EditField, update: FieldUpdate): void;
  /**
   * Ends the edit, keeping everything typed.
   */
  leave(reason: LeaveReason): void;
  /**
   * Undoes or redoes the last step typed in any field of the edit; true when the key was the
   * edit's, which it always is, so undo past the start never reaches the board.
   */
  undo(): boolean;
  redo(): boolean;
  /**
   * Moves the caret to the start of the field after `field`, or the end of the one before it;
   * false when there is none on screen.
   */
  move(field: EditField, direction: "next" | "previous"): boolean;
  /**
   * Whether the block edited has a parent in a mind map: a line coming into it from a block
   * (#166), so Enter adds a sibling rather than a new line.
   */
  hasMapParent(): boolean;
  /**
   * Says why a keystroke or a paste was refused (too long, a broken character).
   */
  refuse(message: string): void;
  /**
   * An input method's composition in a field ended: the text it made is the person's now and
   * is sent, as one change (#212).
   */
  compositionEnded(field: EditField): void;
  /**
   * A field's slash menu opened, moved or narrowed, or closed with null (#489).
   */
  slashChanged(menu: SlashMenuView | null): void;
  /**
   * Ends the edit, keeping everything typed, and turns the block into `kind` once the typing has
   * reached the board (#489); the conversion is one undo step.
   */
  convert(kind: ConvertibleKind): void;
}

/**
 * What a kind's editor is given: the block, its Solve results, the session it edits and the
 * link its fields talk to.
 */
export interface BlockEditorProps {
  readonly block: SceneBlock;
  readonly results: readonly LineResult[];
  readonly session: EditSession;
  readonly link: EditLink;
}
