/**
 * @module
 * The text controls on the context toolbar (#203, ADR-0121), made from each kind's rich text rule
 * and style declaration, so a kind offers only the formats its export can carry.
 *
 * - **While a block is edited**, its `text` sections take the bar's place (selectionToolbar.ts):
 *   the size, bold to strikethrough, the alignment, a text block's lists and the link, as the
 *   reference whiteboard's text toolbar; a note's row is Markdown (`MARKDOWN_SECTIONS`): its text
 *   style, bold, italic, strikethrough, code, lists and link, each written into its text as typing
 *   would. The marks, lists and Markdown run the same view commands as their keys
 *   (`app.text.format`,
 *   `app.text.list`, `app.text.link`, `app.text.markdown`), on the selection or at the caret, and
 *   show their state there (`EditedText`): on, off, or mixed over a partly bold run. The size and
 *   the alignment are the kind's style items, one `board.block.style` for the block.
 * - **With stickies or text blocks selected**, `TEXT_MARKS_SECTION` offers bold to
 *   strikethrough over the whole text of every selected block, as one `board.blocks.format`.
 * - **Text color and highlight** (#211) join a text block's and a shape's edit in the appearance
 *   group, at `SECTION_ORDER.textColor` and `SECTION_ORDER.highlight`, after the link: each opens
 *   the palette popover (the highlight its pale colors and yellow) and a color chosen runs
 *   `app.text.color` over the selection or at the caret. With text blocks or shapes selected,
 *   `TEXT_HIGHLIGHT_SECTION` highlights their whole text as one `board.blocks.format`.
 *
 * ```mermaid
 * flowchart LR
 *   RULE["The kind's richText rule"] --> EDIT["text sections: size, marks, align, lists, link"]
 *   RULE --> COLORS["text color, highlight"]
 *   STYLE["The kind's style declaration"] -->|"size and align, as text"| EDIT
 *   EDIT -->|"app.text.format, app.text.list, app.text.link"| FIELD["The field being edited"]
 *   COLORS -->|"palette: app.text.color"| FIELD
 *   NOTE["A note"] --> MARKDOWN["Markdown sections"] -->|"app.text.markdown"| FIELD
 *   WHOLE["Marks, highlight: blocks"] -->|"board.blocks.format"| BOARD["Their whole text"]
 * ```
 */
import type { BlockDefinition, InlineMark } from "@notorious/model/blocks";
import {
  COLOR_MARKS,
  type ColorMark,
  type MarkdownFormat,
  type ToggledMark,
} from "@notorious/commands";
import { translate } from "../../language.ts";
import type { MessageId } from "../../messages/english.ts";
import type {
  ControlChoice,
  ControlEnabled,
  ControlState,
  EditedText,
  FormatState,
  SelectionView,
  ToolbarControl,
  ToolbarSection,
} from "./contract.ts";
import { SECTION_GROUP, SECTION_ORDER } from "./sections.ts";
import { styleSections } from "./styleSections.ts";
import { CHECKLIST_ICON, ORDERED_ICON, STRIKE_ICON, UNDERLINE_ICON } from "./textIcons.ts";
import { worded } from "./worded.ts";
import {
  colorTargets,
  formatSelectionCall,
  wholeTextColor,
  wholeTextState,
} from "../../textFormat.ts";

/**
 * How a format's control looks: the message of its words, its glyph and key, as the dispatcher
 * reads keys.
 */
interface FormatLook {
  readonly name: MessageId;
  readonly icon: string;
  readonly shortcut?: string;
}

/**
 * The glyph and key of a look, as a control carries them.
 */
function glyphOf(look: FormatLook): Pick<ToolbarControl, "icon" | "shortcut"> {
  return look.shortcut === undefined
    ? { icon: look.icon }
    : { icon: look.icon, shortcut: look.shortcut };
}

/**
 * The marks a toggle turns on and off, in the bar's order.
 */
const TOGGLED: readonly ToggledMark[] = Object.freeze(["bold", "italic", "underline", "strike"]);

/**
 * Where each toggled mark's section sits, in the same order: slots the one order names.
 */
const MARK_ORDERS: readonly number[] = Object.freeze([
  SECTION_ORDER.marks,
  SECTION_ORDER.italic,
  SECTION_ORDER.underline,
  SECTION_ORDER.strike,
]);

/**
 * How each mark's toggle looks.
 */
const MARK_LOOKS: Readonly<Record<ToggledMark, FormatLook>> = Object.freeze({
  bold: { name: "bar.bold", icon: "bold", shortcut: "Ctrl B" },
  italic: { name: "bar.italic", icon: "italic", shortcut: "Ctrl I" },
  underline: { name: "bar.underline", icon: UNDERLINE_ICON, shortcut: "Ctrl U" },
  strike: { name: "bar.strikethrough", icon: STRIKE_ICON, shortcut: "Ctrl Shift X" },
});

/**
 * Why a text control is dimmed: the field with the keyboard (a sticky's title) takes no such
 * format.
 */
export function noFormatHere(): string {
  return translate("bar.noFormatHere");
}

/**
 * Whether a text control can run: dimmed when what the edited field holds is known and lacks
 * what the control sets; usable before the field is on screen, where pressing does nothing.
 */
function takenHere(
  selection: SelectionView,
  takes: (text: EditedText) => boolean,
): ControlEnabled {
  const text = selection.text;
  if (text === undefined || text === null || takes(text)) return true;
  return { reason: noFormatHere() };
}

/**
 * A toggle's state from a format's state, off where the field holds none.
 */
function shown(state: FormatState | undefined): ControlState {
  return state ?? false;
}

/**
 * Bold to strikethrough over the whole text of every selected sticky and text block (#203), one
 * `board.blocks.format` each press, the blocks that take no such mark left out.
 */
function wholeTextToggle(mark: ToggledMark): ToolbarControl {
  const look = MARK_LOOKS[mark];
  return worded<ToolbarControl>(look.name, {
    id: mark,
    kind: "toggle",
    ...glyphOf(look),
    action: Object.freeze({
      command: "board.blocks.format",
      inputs: (selection: SelectionView) => {
        const call = formatSelectionCall(selection.blocks, mark);
        return call === null ? [] : [call.input];
      },
    }),
    state: (selection: SelectionView) => wholeTextState(selection.blocks, mark),
    enabled: (selection: SelectionView): ControlEnabled =>
      selection.blocks.some((block) => block.text.length > 0)
        ? true
        : { reason: translate("bar.noTextToFormat") },
  });
}

/**
 * How the Checklist button looks, in an edit and over whole blocks (#1740).
 */
const CHECKLIST_LOOK: FormatLook = Object.freeze({
  name: "bar.checklist",
  icon: CHECKLIST_ICON,
  shortcut: "Ctrl Alt 6",
});

/**
 * How the whole text list button looks: the bulleted list's own look.
 */
const LIST_LOOKS_WHOLE: FormatLook = Object.freeze({
  name: "bar.bulletedList",
  icon: "list",
  shortcut: "Ctrl Shift 8",
});

/**
 * How much the bar wants each mark's toggle (#1794): Bold as much as the reference whiteboard's bar
 * shows it, the rest less, so a bar held to its width folds Italic, Underline and Strikethrough
 * into More one by one.
 */
const MARK_PRIORITY: Readonly<Record<ToggledMark, number>> = Object.freeze({
  bold: 17,
  italic: 11,
  underline: 10,
  strike: 9,
});

/**
 * One mark's toggle over the whole text of the selected blocks as its own section, so it folds on
 * its own; `text.marks` is Bold's, as it was the section of all four.
 */
function markSection(mark: ToggledMark): ToolbarSection {
  return Object.freeze({
    id: mark === "bold" ? "text.marks" : `text.${mark}`,
    order: MARK_ORDERS[TOGGLED.indexOf(mark)] ?? SECTION_ORDER.marks,
    priority: MARK_PRIORITY[mark],
    group: SECTION_GROUP.marks,
    mode: "block",
    controls: Object.freeze([wholeTextToggle(mark)]),
  });
}

/**
 * Bold, italic, underline and strikethrough over the whole text of the selected stickies, shapes
 * and text blocks, as Ctrl+B and the others do with blocks selected (#170, #203), each its own
 * section in one group, so they sit together and fold one by one (#1794).
 */
export const TEXT_MARK_SECTIONS: readonly ToolbarSection[] = Object.freeze(
  TOGGLED.map(markSection),
);

/**
 * Bold's section, `text.marks`, the first of TEXT_MARK_SECTIONS.
 */
export const TEXT_MARKS_SECTION: ToolbarSection = TEXT_MARK_SECTIONS[0] ?? markSection("bold");

/**
 * The button that makes every line of each selected text block a `list` item.
 */
function wholeTextList(id: string, look: FormatLook, list: "bullet" | "check"): ToolbarControl {
  return worded<ToolbarControl>(look.name, {
    id,
    kind: "button",
    ...glyphOf(look),
    action: Object.freeze({
      command: "board.text.list",
      inputs: (selection: SelectionView) =>
        selection.blocks
          .filter((block) => block.text.length > 0)
          .map((block) => ({ id: block.id, from: 0, to: block.text.length, list })),
    }),
    state: () => undefined,
    enabled: (selection: SelectionView): ControlEnabled =>
      selection.blocks.some((block) => block.text.length > 0)
        ? true
        : { reason: translate("bar.noTextToFormat") },
  });
}

/**
 * A bulleted list or a checklist over the whole text of each selected text block (#1794, #1740),
 * as the reference whiteboard's text bar offers: one `board.text.list` a block, every line of it a
 * bulleted or a checklist item.
 */
export const TEXT_LIST_SECTION: ToolbarSection = Object.freeze({
  id: "text.list",
  order: SECTION_ORDER.lists,
  priority: 16,
  group: SECTION_GROUP.text,
  mode: "block",
  controls: Object.freeze([
    wholeTextList("list", LIST_LOOKS_WHOLE, "bullet"),
    wholeTextList("checklist", CHECKLIST_LOOK, "check"),
  ]),
});

/**
 * One mark's toggle in an edit: `app.text.format` over the selection or at the caret, showing the
 * mark there.
 */
function editToggle(mark: ToggledMark): ToolbarControl {
  return worded<ToolbarControl>(MARK_LOOKS[mark].name, {
    id: mark,
    kind: "toggle",
    ...glyphOf(MARK_LOOKS[mark]),
    action: Object.freeze({ command: "app.text.format", inputs: () => [{ mark }] }),
    state: (selection: SelectionView) => shown(selection.text?.marks[mark]),
    enabled: (selection: SelectionView) =>
      takenHere(selection, (text) => text.marks[mark] !== undefined),
  });
}

/**
 * The sections made so far by id, so every kind that takes the same marks shares one section.
 */
const MADE = new Map<string, ToolbarSection>();

/**
 * The section made before under `id`, or `make`'s, kept.
 */
function shared(id: string, make: () => ToolbarSection): ToolbarSection {
  const found = MADE.get(id) ?? make();
  MADE.set(id, found);
  return found;
}

/**
 * The marks of `marks` a toggle turns on and off, in the bar's order, as one edit section.
 */
function editMarksSection(marks: readonly InlineMark[]): ToolbarSection | null {
  const toggled = TOGGLED.filter((mark) => marks.includes(mark));
  if (toggled.length === 0) return null;
  const id = `edit.marks.${toggled.join(".")}`;
  return shared(id, () =>
    Object.freeze({
      id,
      order: SECTION_ORDER.marks,
      priority: 40,
      group: SECTION_GROUP.marks,
      mode: "text",
      controls: Object.freeze(toggled.map(editToggle)),
    }));
}

/**
 * How the list toggles look.
 */
const LIST_LOOKS: Readonly<Record<"bullet" | "ordered" | "check", FormatLook>> = Object.freeze({
  bullet: { name: "bar.bulletedList", icon: "list", shortcut: "Ctrl Shift 8" },
  ordered: { name: "bar.numberedList", icon: ORDERED_ICON, shortcut: "Ctrl Shift 7" },
  check: CHECKLIST_LOOK,
});

/**
 * A text block's lists in an edit: bulleted, numbered and a checklist, as Ctrl+Shift+8,
 * Ctrl+Shift+7 and the Checklist button (#1740).
 */
const EDIT_LISTS_SECTION: ToolbarSection = Object.freeze({
  id: "edit.lists",
  order: SECTION_ORDER.lists,
  priority: 35,
  group: SECTION_GROUP.text,
  mode: "text",
  controls: Object.freeze(
    (["bullet", "ordered", "check"] as const).map((list): ToolbarControl =>
      worded<ToolbarControl>(LIST_LOOKS[list].name, {
        id: list,
        kind: "toggle",
        ...glyphOf(LIST_LOOKS[list]),
        action: Object.freeze({ command: "app.text.list", inputs: () => [{ list }] }),
        state: (selection: SelectionView) => shown(selection.text?.lists?.[list]),
        enabled: (selection: SelectionView) =>
          takenHere(selection, (text) => text.lists !== undefined),
      })
    ),
  ),
});

/**
 * The link in an edit: the link field under the selection or at the caret, as Ctrl+K.
 */
const EDIT_LINK_SECTION: ToolbarSection = Object.freeze({
  id: "edit.link",
  order: SECTION_ORDER.textLink,
  priority: 30,
  group: SECTION_GROUP.text,
  mode: "text",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.link", {
      id: "link",
      kind: "button",
      icon: "link",
      shortcut: "Ctrl K",
      action: Object.freeze({ command: "app.text.link", inputs: () => [{}] }),
      state: () => undefined,
      enabled: (selection: SelectionView) =>
        takenHere(selection, (text) => text.marks.link !== undefined),
    }),
  ]),
});

/**
 * How the text color and the highlight look, and what they offer: the board's colors and a
 * custom one for the text, the pale colors and yellow for a highlight, which keep its text
 * readable (#211).
 */
const COLOR_LOOKS = Object.freeze(
  {
    color: {
      section: "textColor",
      name: "bar.textColor",
      icon: "type",
      palette: "board",
      allowCustom: true,
      order: SECTION_ORDER.textColor,
      priority: 28,
    },
    highlight: {
      section: "highlight",
      name: "bar.highlight",
      icon: "pen-line",
      palette: "highlight",
      allowCustom: false,
      order: SECTION_ORDER.highlight,
      priority: 27,
    },
  } as const,
);

/**
 * The color a control shows: the one named, or `none` for no color or one not known yet.
 */
function colorShown(value: string | null | undefined): ControlState {
  return value === null || value === undefined ? "none" : value;
}

/**
 * The text color's or the highlight's control in an edit (#211): its palette, each choice one
 * `app.text.color` over the selection or at the caret, showing the color there.
 */
function editColorControl(mark: ColorMark): ToolbarControl {
  const look = COLOR_LOOKS[mark];
  const item = Object.freeze(
    {
      mark,
      palette: look.palette,
      allowCustom: look.allowCustom,
      command: "app.text.color",
      inputs: () => [{ mark }],
    } as const,
  );
  return worded<ToolbarControl>(look.name, {
    id: mark,
    kind: "popover",
    icon: look.icon,
    action: Object.freeze({ markColor: item }),
    state: (selection: SelectionView) => colorShown(selection.text?.colors?.[mark]),
    enabled: (selection: SelectionView) =>
      takenHere(selection, (text) => text.colors?.[mark] !== undefined),
  });
}

/**
 * The text color or the highlight in an edit (#211), in the appearance group: the palette over
 * the selection or at the caret, each choice one step of the edit's undo.
 */
function editColorSection(mark: ColorMark): ToolbarSection {
  const look = COLOR_LOOKS[mark];
  const id = `edit.${look.section}`;
  return shared(id, () =>
    Object.freeze({
      id,
      order: look.order,
      priority: look.priority,
      group: SECTION_GROUP.appearance,
      mode: "text",
      controls: Object.freeze([editColorControl(mark)]),
    }));
}

/**
 * The highlight over the whole text of every selected text block and shape (#211), one
 * `board.blocks.format` for the color chosen, the blocks that take no highlight left out, as
 * `app.text.color` does with blocks selected. The text color of selected blocks stays their style
 * item, `board.block.style`, which colors the text no color mark covers.
 */
export const TEXT_HIGHLIGHT_SECTION: ToolbarSection = Object.freeze({
  id: "text.highlight",
  order: SECTION_ORDER.highlight,
  priority: 19,
  group: SECTION_GROUP.appearance,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>(COLOR_LOOKS.highlight.name, {
      id: "highlight",
      kind: "popover",
      icon: COLOR_LOOKS.highlight.icon,
      action: Object.freeze({
        markColor: Object.freeze({
          mark: "highlight",
          palette: "highlight",
          allowCustom: false,
          command: "board.blocks.format",
          inputs: (selection: SelectionView) => {
            const ids = colorTargets(selection.blocks, "highlight");
            return ids.length === 0 ? [] : [{ ids, mark: "highlight" }];
          },
        }),
      }),
      state: (selection: SelectionView) => wholeTextColor(selection.blocks, "highlight"),
      enabled: (selection: SelectionView): ControlEnabled =>
        colorTargets(selection.blocks, "highlight").length > 0
          ? true
          : { reason: translate("bar.noTextToHighlight") },
    }),
  ]),
});

/**
 * A style section as an edit's: the same controls, shown while the block is edited.
 */
function editTwin(section: ToolbarSection): ToolbarSection {
  const id = `edit.${section.id}`;
  return shared(id, () => Object.freeze({ ...section, id, mode: "text" }));
}

/**
 * The kind's style sections for `panel` (the size, the alignment), as an edit's.
 */
function styleTwins(definition: BlockDefinition, panel: "size" | "align"): ToolbarSection[] {
  return styleSections(definition.style)
    .filter((section) =>
      section.controls.some((control) => {
        const action = control.action;
        return "style" in action && action.style.panel === panel;
      })
    )
    .map(editTwin);
}

/**
 * The sections a kind's bar shows while one of its blocks is edited, from its rich text rule and
 * style: the size, the marks it takes, the alignment, a text block's lists and the link. None
 * for a kind whose text takes no marks; a note's are `MARKDOWN_SECTIONS`.
 */
export function textSections(definition: BlockDefinition): readonly ToolbarSection[] {
  const rule = definition.fields.richText;
  if (rule === undefined) return [];
  const marks = editMarksSection(rule.marks);
  return Object.freeze([
    ...styleTwins(definition, "size"),
    ...(marks === null ? [] : [marks]),
    ...styleTwins(definition, "align"),
    ...(rule.lists ? [EDIT_LISTS_SECTION] : []),
    ...(rule.marks.includes("link") ? [EDIT_LINK_SECTION] : []),
    ...COLOR_MARKS.filter((mark) => rule.marks.includes(mark)).map(editColorSection),
  ]);
}

/**
 * Whether the edited note's Markdown is known and its field is Markdown.
 */
function markdownHere(selection: SelectionView): ControlEnabled {
  return takenHere(selection, (text) => text.markdown !== undefined);
}

/**
 * A button's state: none.
 */
const NO_STATE = (): ControlState => undefined;

/**
 * One Markdown toggle of a note's row, or a button where it shows no state (the link).
 */
function markdownControl(
  format: MarkdownFormat,
  look: FormatLook,
  state?: (selection: SelectionView) => ControlState,
): ToolbarControl {
  return worded<ToolbarControl>(look.name, {
    id: format,
    kind: state === undefined ? "button" : "toggle",
    ...glyphOf(look),
    action: Object.freeze({ command: "app.text.markdown", inputs: () => [{ format }] }),
    state: state ?? NO_STATE,
    enabled: markdownHere,
  });
}

/**
 * The state of one of a note's Markdown formats where the person is.
 */
function markdownState(
  format: "bold" | "italic" | "strike" | "code" | "bullet" | "ordered" | "check",
): (selection: SelectionView) => ControlState {
  return (selection) => shown(selection.text?.markdown?.[format]);
}

/**
 * A text style choice of a note's: Paragraph, or Heading 1 to 3.
 */
function styleChoice(format: MarkdownFormat, label: MessageId): ControlChoice {
  return worded<ControlChoice>(label, {
    id: format,
    command: "app.text.markdown",
    inputs: () => [{ format }],
  });
}

/**
 * Which text style the note's lines have where the person is.
 */
function headingState(selection: SelectionView): ControlState {
  const heading = selection.text?.markdown?.heading;
  if (heading === undefined || heading === 0) return "paragraph";
  if (heading === "mixed") return "mixed";
  return heading <= 3 ? `heading${heading}` : "mixed";
}

/**
 * A note's Markdown row while it is edited (#203): its text style, bold, italic, strikethrough
 * and code, the lists, and the link, each written into its text as Markdown. A note has no
 * underline, which Markdown cannot carry, and no size or color of its text.
 */
export const MARKDOWN_SECTIONS: readonly ToolbarSection[] = Object.freeze([
  Object.freeze({
    id: "edit.markdown.style",
    order: SECTION_ORDER.textStyle,
    priority: 20,
    group: SECTION_GROUP.font,
    mode: "text",
    controls: Object.freeze([
      worded<ToolbarControl>("bar.textStyle", {
        id: "style",
        kind: "menu",
        icon: "heading",
        action: Object.freeze({
          choices: Object.freeze([
            styleChoice("paragraph", "bar.paragraph"),
            styleChoice("heading1", "bar.heading1"),
            styleChoice("heading2", "bar.heading2"),
            styleChoice("heading3", "bar.heading3"),
          ]),
        }),
        state: headingState,
        enabled: markdownHere,
      }),
    ]),
  }),
  Object.freeze({
    id: "edit.markdown.marks",
    order: SECTION_ORDER.marks,
    priority: 40,
    group: SECTION_GROUP.marks,
    mode: "text",
    controls: Object.freeze([
      markdownControl("bold", MARK_LOOKS.bold, markdownState("bold")),
      markdownControl("italic", MARK_LOOKS.italic, markdownState("italic")),
      markdownControl("strike", MARK_LOOKS.strike, markdownState("strike")),
      markdownControl(
        "code",
        { name: "bar.code", icon: "code", shortcut: "Ctrl E" },
        markdownState("code"),
      ),
    ]),
  }),
  Object.freeze({
    id: "edit.markdown.lists",
    order: SECTION_ORDER.lists,
    priority: 35,
    group: SECTION_GROUP.text,
    mode: "text",
    controls: Object.freeze([
      markdownControl("bullet", LIST_LOOKS.bullet, markdownState("bullet")),
      markdownControl("ordered", LIST_LOOKS.ordered, markdownState("ordered")),
      markdownControl("check", LIST_LOOKS.check, markdownState("check")),
    ]),
  }),
  Object.freeze({
    id: "edit.markdown.link",
    order: SECTION_ORDER.textLink,
    priority: 30,
    group: SECTION_GROUP.text,
    mode: "text",
    controls: Object.freeze([
      markdownControl("link", { name: "bar.link", icon: "link", shortcut: "Ctrl K" }),
    ]),
  }),
]);
