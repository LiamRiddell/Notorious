/**
 * @module
 * The controls a kind's module puts on the context toolbar, as data (#179): sections of controls,
 * each control bound to one registered command or to an edit, so the same data draws the
 * toolbar, fills its More menu when space runs short and can be listed for an agent. A section
 * id names one meaning across kinds: a section every selected kind offers shows once, and its
 * controls read the whole selection, `mixed` when the blocks disagree, as the reference whiteboard
 * and a design tool show a mixed selection. Sections are declared by the kind's view and checked
 * when the registry loads (toolbarRegistry.ts); the kind's instance offers them while it is
 * mounted.
 *
 * ```mermaid
 * flowchart LR
 *   VIEW["A kind's view: toolbar sections"] --> REGISTRY["Toolbar registry: checked on load"]
 *   VIEW -->|"mount"| INSTANCE["Kind instance: toolbarSections()"]
 *   INSTANCE --> COMPOSE["composeToolbar: shared ids, mixed state"]
 *   COMPOSE --> BAR["Context toolbar"]
 *   BAR -->|"command, inputs"| RUN["One board.run, one undo step"]
 * ```
 */
import type { ReactNode } from "react";
import type { InlineMark, PaletteName, StyleField } from "@notorious/model/blocks";
import type { SceneConnector } from "@notorious/canvas";
import type { ActionTarget, CommandName, EditRequest, MenuRow, SceneBlock } from "./contract.ts";

/**
 * On, off, or mixed over a selection that is partly so.
 */
export type FormatState = boolean | "mixed";

/**
 * Whether the lines a selection touches are bulleted, numbered or checklist items: each on when
 * every line is one, off when none is, mixed in between. A checklist item is on whether it is
 * open or done (#1740).
 */
export interface ListFormats {
  readonly bullet: FormatState;
  readonly ordered: FormatState;
  readonly check?: FormatState;
}

/**
 * What a note's Markdown holds where the person is (#203): whether the selection or the caret is
 * inside `**`, `*`, `~~` or backticks, the heading level of the lines it touches (0 for none,
 * mixed when they differ) and their list markers.
 */
export interface MarkdownFormats extends ListFormats {
  readonly bold: FormatState;
  readonly italic: FormatState;
  readonly strike: FormatState;
  readonly code: FormatState;
  readonly heading: number | "mixed";
}

/**
 * What the text being edited holds where the person is (#203), read from the field that has the
 * keyboard, or had it last: each mark the field takes, on, off or mixed over the selection, or at
 * a caret for the text typed next; a text block's list lines; a note's Markdown. A mark the field
 * does not take is left out, as are lists and Markdown where the field has none.
 */
export interface EditedText {
  readonly field: "title" | "text";
  readonly marks: Readonly<Partial<Record<InlineMark, FormatState>>>;
  /**
   * The color and the highlight where the person is, for a field that takes them (#211): the one
   * color over the whole selection, `mixed` over several or a partly colored run, null for none;
   * at a caret, what the next typed text takes. A mark the field does not take is left out.
   */
  readonly colors?: Readonly<Partial<Record<"color" | "highlight", string | null>>>;
  readonly lists?: ListFormats;
  readonly markdown?: MarkdownFormats;
}

/**
 * The selected blocks a control reads and acts on: those of every kind that offers its section;
 * the selected connectors, which the connector's sections read (#62); and while a block is
 * edited, what its text holds where the person is, which the `text` sections read (#203).
 */
export interface SelectionView {
  readonly blocks: readonly SceneBlock[];
  readonly connectors?: readonly SceneConnector[];
  readonly text?: EditedText | null;
  /**
   * The cell selected inside the one selected block (a table's, #1410), which the cell's own
   * sections read; left out, or null, while none is.
   */
  readonly cell?: SelectedCell | null;
}

/**
 * A cell selected inside a block: the block, and the cell's row and column.
 */
export interface SelectedCell {
  readonly table: string;
  readonly row: string;
  readonly column: string;
}

/**
 * What a control shows: on or off for a toggle, the chosen value of a segmented control, nothing
 * for a plain button, or `mixed` when the selected blocks disagree.
 */
export type ControlState = boolean | string | number | "mixed" | undefined;

/**
 * Whether a control can run now, or why not (shown dimmed with the reason as its hint).
 */
export type ControlEnabled = true | { readonly reason: string };

/**
 * What a control does when pressed: run one registered command once per input as one change (so
 * one undo step), open an edit of the one selected block, open a style item's popover or menu,
 * open the palette of a text color or highlight (#211), open a menu of choices, or open a popover
 * the kind draws (#1410). Opening an edit changes no board data, so it is not a command; what the
 * edit types runs commands.
 */
export type ControlAction =
  | CommandAction & {
    /**
     * What a toggle runs instead while it is on, when its two ways are two commands (a frame's
     * Hide contents runs `board.frame.hide`, and `board.frame.show` once every frame is hidden).
     */
    readonly whenOn?: CommandAction;
  }
  | { readonly edit: EditRequest }
  | { readonly style: StyleItem }
  | { readonly markColor: MarkColorItem }
  | {
    /**
     * A menu control's choices (#179): the press opens them under the cell, each a row that runs
     * its own command, and folded into More they are a submenu. The one checked is the one
     * whose id the control's state names.
     */
    readonly choices: readonly ControlChoice[];
    /**
     * What the cell shows: the chosen choice's name (`choice`, the default, as a frame's format),
     * the control's own glyph (`icon`, for a menu of actions such as Align), or the chosen
     * choice's glyph (`chosen`, as a shape's type shows its outline, #92), the control's own
     * glyph over a mixed selection; `grid` shows as `chosen` and opens its choices as a grid of
     * their glyphs, each named for a screen reader (a line's caps, #90); `tiles` shows as `icon`
     * and opens its choices as a grid of glyphs, four to a row, over a rule and the choices that
     * are `listed` as labeled rows (Align, #1737, design specification 4.21).
     */
    readonly shows?: "choice" | "icon" | "chosen" | "grid" | "tiles";
    /**
     * Opens the choices as a library rather than a list (the shape's type, #1029): one category
     * at a time, chosen from a dropdown, under the ones used last, with a search across every
     * category; folded into More, a submenu for each category. Each choice names its category.
     */
    readonly library?: MenuLibrary;
  }
  | {
    /**
     * The tags popover (#231, ADR-0123): the board's tags as a checklist over the selected
     * blocks, with a field to search for a tag or make one, each change one command.
     */
    readonly tags: true;
  }
  | {
    /**
     * A popover the kind draws itself under the cell (a table's Sort or Filter, #1410), whose
     * every choice runs a registered command.
     */
    readonly popover: KindPopover;
  };

/**
 * A popover a kind draws under its control's cell (#1410): a menu (a table's Sort, Group, Column
 * and Row) or a dialog of fields (its Filter), read from the selection each time the bar is
 * composed, so a change someone else makes shows in it while it is open. Every choice in it runs
 * a registered command, one change and one undo step.
 */
export interface KindPopover {
  /**
   * What the cell opens, as assistive technology is told: a menu or a dialog.
   */
  readonly popup: "menu" | "dialog";
  /**
   * The popover for the selection now, or null when the selection gives it nothing to show.
   */
  open(selection: SelectionView): PopoverView | null;
  /**
   * Its choices as rows of More, when the control is folded into it: the ones a menu row can
   * run.
   */
  rows(selection: SelectionView): readonly MenuRow[];
}

/**
 * A kind's popover for the selection now.
 */
export interface PopoverView {
  /**
   * Text naming everything the popover draws, so the bar is drawn again only when it changes: two
   * views with the same key draw the same.
   */
  readonly key: string;
  /**
   * Whether the cell is drawn on, as a toggle that is on (a table that is sorted).
   */
  readonly active: boolean;
  /**
   * What the cell says beside its name for assistive technology ("Weight, ascending"), if
   * anything.
   */
  readonly says?: string;
  draw(props: PopoverProps): ReactNode;
}

/**
 * What a kind's popover is given when it is drawn.
 */
export interface PopoverProps {
  /**
   * Its control's name, which names the popover.
   */
  readonly label: string;
  /**
   * Whether it was opened from the keyboard, when it takes the keyboard at once.
   */
  readonly keyboard: boolean;
  run(does: ActionTarget): void;
  onClose(): void;
}

/**
 * A text color or highlight control (#211): it opens the palette popover over the text, and a
 * color chosen, or No color, runs one command once per input as one change, each input taking
 * the color as its `value` (null for No color). Its state is the color now: a palette name,
 * `#rrggbb`, `none` or `mixed`.
 */
export interface MarkColorItem {
  readonly mark: "color" | "highlight";
  /**
   * The colors offered: the board's for a text color, the pale ones and yellow for a highlight.
   */
  readonly palette: "board" | "highlight";
  /**
   * Whether a custom color may be chosen with the popover's +.
   */
  readonly allowCustom: boolean;
  readonly command: CommandName;
  /**
   * The command's inputs for the selection without the color, which the choice adds as `value`;
   * none to run nothing.
   */
  inputs(selection: SelectionView): readonly Readonly<Record<string, unknown>>[];
}

/**
 * A menu control shown as a library (#1029): what its search field asks for and whose Recent it
 * shares.
 */
export interface MenuLibrary {
  /**
   * What the empty search field shows ("Search shapes").
   */
  readonly search: string;
  /**
   * The rail slot whose Recent the library shows and adds to, so the toolbar's menu and the
   * slot's own library list the same ones used last.
   */
  readonly recent: string;
}

/**
 * One registered command and its inputs for the selection, one per change it makes: run once per
 * input as one change, so one undo step.
 */
export interface CommandAction {
  readonly command: CommandName;
  /**
   * The command's inputs for the selection, one per block it changes, or none to run nothing.
   */
  inputs(selection: SelectionView): readonly unknown[];
}

/**
 * One choice of a menu control: its row's words and what it runs.
 */
export interface ControlChoice extends CommandAction {
  /**
   * Which choice it is within its control; the control's state names it when it is the one the
   * selection has.
   */
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  /**
   * A color the choice is drawn as, in a grid of choices, in place of an icon: a palette color's
   * name, `#rrggbb`, or `auto` for the theme's text color (a label's Text color, #108).
   */
  readonly swatch?: string;
  /**
   * The category a library menu lists it under (a shape's Basic or Flowchart, #1029).
   */
  readonly category?: string;
  /**
   * Drawn as a labeled row under the glyphs of a `tiles` popover rather than as a glyph among
   * them (Align's Tidy up and Match size, #1737; Match size is held back for the MVP, ADR-0421).
   */
  readonly listed?: true;
  /**
   * Other words that find it in a library menu's search ("diamond" for a rhombus), besides its
   * name.
   */
  readonly keywords?: readonly string[];
  /**
   * The block kind the choice makes (Switch type's sticky), so the choice is not offered while
   * the kind's plugin is off (ADR-0357); left out by a choice that makes no block.
   */
  readonly makes?: string;
  /**
   * Whether the choice can run for the selection now, or why not (its row dimmed with the reason);
   * always when left out.
   */
  enabled?(selection: SelectionView): ControlEnabled;
  /**
   * The submenu the choice is listed in (a layout engine, whose choices are its directions,
   * #1264): the choices naming one submenu id are gathered into one row with its words and
   * glyph, where the first of them would be.
   */
  readonly submenu?: ChoiceSubmenu;
  /**
   * The key that does what the choice does, as its row shows it ("Alt A" for Align left, #1307);
   * none when no key does.
   */
  readonly shortcut?: string;
  /**
   * The held feature (ADR-0421) the choice belongs to, by its id: the choice is offered only while
   * that feature is on. Every choice is offered when left out.
   */
  readonly feature?: string;
}

/**
 * A submenu of a menu control's choices: its id, words and glyph.
 */
export interface ChoiceSubmenu {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
}

/**
 * What a style item is on the bar, as the reference whiteboard draws it (#202, #214, ADR-0076):
 * `color` a fill (a filled circle) or a text color (an A over a bar) opening the style popover's
 * colors; `stroke` a border (a ring) opening its line style, thickness, opacity and colors; `font`
 * the typeface's name opening a menu of typefaces; `size` the type size with steppers, opening a
 * menu of sizes;
 * `align` the alignment's icon opening a menu of alignments across and down.
 */
export type StylePanel = "color" | "stroke" | "corners" | "font" | "size" | "align";

/**
 * A style control, made from a kind's style declaration (styleSections.ts): the popover it
 * opens, the fields that popover sets, and how its colors are offered. Every choice in it runs
 * `board.block.style` once for the whole selection, one change and one undo step.
 */
export interface StyleItem {
  readonly panel: StylePanel;
  /**
   * The color field it sets (`fill`, `border`, `textColor`), or null for the text popover.
   */
  readonly color: StyleField | null;
  /**
   * The opacity field beside the color, or null when the kind takes none.
   */
  readonly opacity: StyleField | null;
  /**
   * Every field the popover may set, in the protocol's order.
   */
  readonly fields: readonly StyleField[];
  readonly palette: PaletteName;
  readonly allowNone: boolean;
  readonly allowCustom: boolean;
  /**
   * Whether the type size may be `auto`, the kind's own (a sticky's, as in the reference
   * whiteboard).
   */
  readonly autoSize: boolean;
  /**
   * Whether the item is the block's one color, a sticky's, which the bar names Color rather than
   * Fill (its circle is drawn either way).
   */
  readonly swatch: boolean;
  /**
   * What it styles: the selected blocks, through `board.block.style` (when left out), or the
   * selected connectors, through `board.connector.style` (#62), its stroke fields standing for
   * the line's color, opacity, style and width.
   */
  readonly on?: "connectors";
}

/**
 * The kinds of control: a button runs once, a toggle shows on, off or mixed, a popover and a menu
 * open a panel or a list, and a segmented control picks one value. Steppers and readouts are
 * segmented or popover controls (#179).
 */
export type ControlKind = "button" | "toggle" | "popover" | "menu" | "segmented";

/**
 * One control on the toolbar.
 */
export interface ToolbarControl {
  /**
   * Which control it is within its section.
   */
  readonly id: string;
  readonly kind: ControlKind;
  /**
   * Its name: the tooltip and the accessible name.
   */
  readonly label: string;
  /**
   * A kit icon name.
   */
  readonly icon: string;
  /**
   * The key that does the same on the board, shown in the tooltip, as the dispatcher reads it
   * ("Enter", "Ctrl A").
   */
  readonly shortcut?: string;
  /**
   * Whether the cell shows its label beside its glyph, in the assistant color: only Ask an agent,
   * the bar's one labeled tool; icon-only when left out.
   */
  readonly labeled?: boolean;
  readonly action: ControlAction;
  /**
   * What the control shows for the selection.
   */
  state(selection: SelectionView): ControlState;
  /**
   * Whether it can run for the selection now.
   */
  enabled(selection: SelectionView): ControlEnabled;
  /**
   * What the selection lacks that the control would give it, or undefined when nothing: a
   * button then carries a warning dot and says it in its tooltip ("No alt text yet", #180).
   */
  attention?(selection: SelectionView): string | undefined;
}

/**
 * When a section shows: while blocks are selected and none is edited, or while one is edited
 * (text formatting, #203), when the edited kind's `text` sections take the bar's place.
 */
export type SectionMode = "block" | "text";

/**
 * A group of controls a kind contributes, drawn between separators.
 */
export interface ToolbarSection {
  /**
   * The section's meaning, shared across kinds ("collapse", "fill"): a section id every selected
   * kind offers shows once for all of them.
   */
  readonly id: string;
  /**
   * Left to right, lower first.
   */
  readonly order: number;
  /**
   * Higher stays on the bar longest when space is short; the lowest move into More first.
   */
  readonly priority: number;
  /**
   * The group it is drawn in: sections of one group next to each other sit between the same two
   * full-height rules, as the reference whiteboard groups a border and a fill. A section with none
   * is a group of its own.
   */
  readonly group?: string;
  readonly mode: SectionMode;
  /**
   * The fewest selected blocks it shows over (Align, two); one when left out.
   */
  readonly minBlocks?: number;
  /**
   * Whether it shows for the selection now (a table's cell sections, only while one of its cells
   * is selected, #1410); always when left out.
   */
  shows?(selection: SelectionView): boolean;
  readonly controls: readonly ToolbarControl[];
}
