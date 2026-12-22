/**
 * @module
 * What the context toolbar holds for the selection, composed as the reference whiteboard composes
 * it (#179): the sections every selected kind offers, each once, its controls reading the whole
 * selection (a toggle `mixed` when the blocks disagree), left to right by `order`, first Filter for
 * a selection of two or more kinds (#56); while a block is edited, its kind's `text` sections in
 * place of its block sections (#203), reading what the text holds where the person is; and, when
 * the bar would be too wide, the sections of lowest `priority` moved to the top of the More menu.
 * More itself is the bar's own end and always there. Composing reads each selected block once, when
 * the selection or its blocks change, not when the bar draws, and names no kind.
 *
 * ```mermaid
 * flowchart LR
 *   OFFERS["Kind instances: sections, blocks"] --> SHARED["Ids every kind offers"]
 *   SHARED --> STATE["state, enabled, does: over the selection"]
 *   STATE --> FIT["fitSections: lowest priority into More"]
 *   FIT --> BAR["Bar sections"] & MORE["More: folded rows, then the menu"]
 * ```
 */
import { dimOutgrownSizes } from "./shared/fontSizes.ts";
import { editBarOrder } from "./editBarOrder.ts";
import {
  BOARD_COLORS,
  colorLabel,
  HIGHLIGHT_COLORS,
  isBoardColor,
  type Reactor,
} from "@notorious/model/blocks";
import { SIZE, SPACING } from "@notorious/ui";
import type { ToolbarOffer } from "./kindInstances.ts";
import type {
  ActionTarget,
  CommandName,
  ControlChoice,
  ControlEnabled,
  ControlState,
  EditedText,
  MarkColorItem,
  MenuRow,
  PopoverView,
  SceneBlock,
  SelectedCell,
  SelectionView,
  StyleItem,
  ToolbarControl,
  ToolbarSection,
} from "./shared/contract.ts";
import { selectionValue, selectionValues, styleRows } from "./shared/styleSections.ts";
import {
  connectorColors,
  connectorField,
  connectorValue,
  lineRows,
  selectedConnectors,
} from "./lineStyle.ts";
import { LOCK_SECTION_ID, UNLOCK_SECTION_ID } from "./shared/sections.ts";
import { filterSection, selectionKinds, selectionTags } from "./selectionFilter.ts";
import { askAgentSection } from "./askAgentSection.ts";
import { commentSection } from "./commentSection.ts";
import { reactionSection } from "./reactionSection.ts";
import { composedControlIsShown, kindIsShown } from "./pluginRows.ts";
import { isForeignBlock } from "./shared/foreignBlock.ts";
import { translate } from "./shared/worded.ts";

/**
 * One control as the bar draws it for the selection now.
 */
export interface ComposedControl {
  readonly control: ToolbarControl;
  readonly state: ControlState;
  readonly enabled: ControlEnabled;
  /**
   * What the selection lacks that the control would give it, shown as a warning dot, if anything.
   */
  readonly attention?: string;
  /**
   * What pressing it runs: the command once per input as one change, or an edit.
   */
  readonly does: ActionTarget;
  /**
   * For a style item, the popover it opens: the item, the blocks it changes and each field's
   * value across them (`mixed` where they differ). Its rows in More are in `does`.
   */
  readonly panel?: StyleTarget;
  /**
   * For a text color or highlight (#211), the palette it opens: what a color chosen runs. Its
   * rows in More are in `does`.
   */
  readonly markColor?: MarkColorTarget;
  /**
   * For the tags control, the blocks its popover tags and the tags each carries (ADR-0123).
   */
  readonly tags?: TagTarget;
  /**
   * For a popover a kind draws (#1410), the popover for the selection now. Its rows in More are
   * in `does`.
   */
  readonly popover?: PopoverView;
}

/**
 * What a text color or highlight's palette works on (#211): the item, the color now (a palette
 * name, `#rrggbb`, `none` or `mixed`), and the command's inputs for the selection without the
 * color, each of which takes the color chosen as its `value`.
 */
export interface MarkColorTarget {
  readonly item: MarkColorItem;
  readonly value: string;
  readonly each: readonly Readonly<Record<string, unknown>>[];
}

/**
 * What choosing `color` in a text color or highlight's palette runs: its command once per input
 * as one change, each input taking the color as its `value`, or null for `none` (No color).
 */
export function markColorRun(
  target: MarkColorTarget,
  color: string,
): { readonly command: CommandName; readonly each: readonly unknown[] } {
  const value = color === "none" ? null : color;
  return {
    command: target.item.command,
    each: target.each.map((input) => ({ ...input, value })),
  };
}

/**
 * A text color or highlight's choices as rows of More (#211): No color, then the palette's
 * colors, the one now checked, each running what the palette's choice runs.
 */
export function markColorRows(target: MarkColorTarget): readonly MenuRow[] {
  const names: readonly string[] = target.item.palette === "highlight"
    ? HIGHLIGHT_COLORS
    : BOARD_COLORS;
  return ["none", ...names].map((color): MenuRow => ({
    id: color,
    label: isBoardColor(color) ? colorLabel(color) : translate("bar.noColor"),
    ...(target.value === color ? { checked: true } : {}),
    does: markColorRun(target, color),
  }));
}

/**
 * What the tags popover works on: the selected blocks it tags, and the ids of the tags each
 * carries, in the selection's order.
 */
export interface TagTarget {
  readonly ids: readonly string[];
  readonly carried: readonly (readonly string[])[];
}

/**
 * What a style item's popover works on: the item, the selected blocks it changes, each of its
 * fields' value across them, and each color the selection holds (a mixed button draws them
 * split).
 */
export interface StyleTarget {
  readonly item: StyleItem;
  readonly ids: readonly string[];
  readonly values: Readonly<Record<string, string | number | "mixed" | undefined>>;
  readonly colors: readonly string[];
}

/**
 * One section as the bar draws it.
 */
export interface ComposedSection {
  readonly id: string;
  readonly order: number;
  readonly priority: number;
  /**
   * The group it is drawn in, its section's or, with none, its own id: the bar draws a
   * full-height rule only where the group changes.
   */
  readonly group: string;
  readonly controls: readonly ComposedControl[];
}

/**
 * How the selection is composed: whether a block is edited, whether every selected block's kind
 * is mounted, and who holds each block.
 */
export interface ComposeOptions {
  readonly editing: boolean;
  /**
   * What the text being edited holds where the person is, which the `text` sections read (#203);
   * left out, or null, with no edit or before its field is on screen.
   */
  readonly text?: EditedText | null;
  /**
   * False while a selected block belongs to no mounted kind (a kind this build does not know):
   * that kind offers nothing, so no kind's own section shows.
   */
  readonly covers: boolean;
  lockedBy(id: string): string | undefined;
  /**
   * Who the viewer is on this board, which marks their own reactions (#232); null or left out
   * until the board says.
   */
  readonly self?: Reactor | null;
  /**
   * Whether an agent or a model is set up (#107), which is when Ask an agent shows; absent or
   * false, it does not.
   */
  readonly agents?: boolean;
  /**
   * The cell selected inside a selected block (a table's, #1410), which the cell's sections read;
   * left out, or null, while none is.
   */
  readonly cell?: SelectedCell | null;
}

/**
 * Nothing on the bar.
 */
const NONE: readonly ComposedSection[] = Object.freeze([]);

/**
 * Whether a control may run for the selection: it has blocks nobody else holds (`free`, #83), an
 * edit has exactly one block to open, and the control itself agrees.
 */
function enabledFor(
  control: ToolbarControl,
  selection: SelectionView,
  free: boolean,
  held: HeldOut | null,
): ControlEnabled {
  if (selection.blocks.length === 0 && selectedConnectors(selection).length === 0) {
    return { reason: translate("bar.nothingSelected") };
  }
  if (!free && held !== null) {
    return { reason: translate("bar.heldBy", { holder: holderNames(held.holders) }) };
  }
  if ("edit" in control.action && selection.blocks.length !== 1) {
    return { reason: translate("bar.selectOneBlock") };
  }
  return control.enabled(selection);
}

/**
 * The selected blocks someone else holds (#83): how many of how many, and who, each name once in
 * the order met.
 */
export interface HeldOut {
  readonly count: number;
  readonly total: number;
  readonly holders: readonly string[];
  readonly ids: ReadonlySet<string>;
}

/**
 * Who holds the selected blocks of `offers`, read once per block; null when nobody does.
 */
export function heldOut(
  offers: readonly ToolbarOffer[],
  lockedBy: (id: string) => string | undefined,
): HeldOut | null {
  const ids = new Set<string>();
  const holders: string[] = [];
  let total = 0;
  for (const offer of offers) {
    for (const block of offer.blocks) {
      total++;
      const holder = lockedBy(block.id);
      if (holder === undefined) continue;
      ids.add(block.id);
      if (!holders.includes(holder)) holders.push(holder);
    }
  }
  return ids.size === 0 ? null : { count: ids.size, total, holders, ids };
}

/**
 * The holders' names as a person reads them: "Ada", "Ada and Bo", "Ada and 2 others".
 */
export function holderNames(holders: readonly string[]): string {
  const [first = translate("bar.someone"), second] = holders;
  if (second === undefined) return first;
  if (holders.length === 2) return translate("bar.holdersTwo", { first, second });
  return translate("bar.holdersMany", { first, others: holders.length - 1 });
}

/**
 * What the bar says over a selection someone else holds part of or all of (#83): "Held by Ada",
 * or "1 of 3 held by Ada" when the controls act on the rest (`whole` false).
 */
export interface HeldNotice {
  readonly text: string;
  readonly whole: boolean;
}

/**
 * The notice for `held`, or null when nobody holds a selected block.
 */
export function heldReadout(held: HeldOut | null): HeldNotice | null {
  if (held === null) return null;
  const names = holderNames(held.holders);
  const whole = held.count === held.total;
  return {
    text: whole
      ? translate("bar.heldBy", { holder: names })
      : translate("bar.heldPartly", { count: held.count, total: held.total, holders: names }),
    whole,
  };
}

/**
 * What pressing a control does for a selection: its command once per input as one change, or an
 * edit of the one block.
 */
export function actionFor(
  control: ToolbarControl,
  selection: SelectionView,
  state: ControlState,
): ActionTarget {
  const action = control.action;
  if ("edit" in action) return { edit: action.edit };
  // The tags popover runs its own commands; folded into More it opens nothing of its own.
  if ("tags" in action) return { items: [] };
  // A kind's popover folds into the rows a menu can run (#1410).
  if ("popover" in action) return { items: action.popover.rows(selection) };
  if ("style" in action) {
    // A line's style folds into rows of its own, each one `board.connector.style` (#62).
    if (action.style.on === "connectors") return { items: lineRows(selection) };
    const rows = styleRows(action.style, selection.blocks);
    // The sizes a sticky would outgrow are dimmed as the bar's own size menu dims them (#3417).
    return { items: dimOutgrownSizes(rows, selection.blocks) };
  }
  if ("markColor" in action) {
    return { items: markColorRows(markColorTarget(action.markColor, selection, state)) };
  }
  if ("choices" in action) return { items: choiceRows(action.choices, selection, state) };
  const runs = action.whenOn !== undefined && state === true ? action.whenOn : action;
  return { command: runs.command, each: runs.inputs(selection) };
}

/**
 * A menu control's choices as rows, each running its command once per input as one change, the
 * one the selection has checked; choices naming a submenu are gathered into its row (#1264).
 */
export function choiceRows(
  choices: readonly ControlChoice[],
  selection: SelectionView,
  state: ControlState,
): readonly MenuRow[] {
  const rows: MenuRow[] = [];
  const submenus = new Map<string, MenuRow[]>();
  for (const choice of choices) {
    const enabled = choice.enabled?.(selection) ?? true;
    const row: MenuRow = {
      id: choice.id,
      label: choice.label,
      ...(choice.icon === undefined ? {} : { icon: choice.icon }),
      ...(choice.swatch === undefined ? {} : { swatch: choice.swatch }),
      ...(choice.listed === true ? { listed: true as const } : {}),
      ...(state === choice.id ? { checked: true } : {}),
      ...(enabled === true ? {} : { disabled: enabled.reason }),
      ...(choice.shortcut === undefined ? {} : { kbd: choice.shortcut }),
      does: { command: choice.command, each: choice.inputs(selection) },
    };
    // A choice in a submenu joins its row, which stands where the first of its choices would.
    const submenu = choice.submenu;
    const held = submenu === undefined ? rows : submenus.get(submenu.id);
    if (submenu === undefined || held !== undefined) {
      (held ?? rows).push(row);
      continue;
    }
    const items = [row];
    submenus.set(submenu.id, items);
    const icon = submenu.icon === undefined ? {} : { icon: submenu.icon };
    rows.push({ id: submenu.id, label: submenu.label, ...icon, does: { items } });
  }
  return rows;
}

/**
 * What a text color or highlight's palette works on for the selection (#211): the color the
 * control's state names, `none` when it names none.
 */
function markColorTarget(
  item: MarkColorItem,
  selection: SelectionView,
  state: ControlState,
): MarkColorTarget {
  return {
    item,
    value: typeof state === "string" ? state : "none",
    each: item.inputs(selection),
  };
}

/**
 * The popover a style control or a text color opens for the selection, or nothing for any other
 * control.
 */
function panelOf(
  control: ToolbarControl,
  selection: SelectionView,
  state: ControlState,
): {
  readonly panel?: StyleTarget;
  readonly markColor?: MarkColorTarget;
  readonly tags?: TagTarget;
  readonly popover?: PopoverView;
} {
  const action = control.action;
  if ("popover" in action) {
    const view = action.popover.open(selection);
    return view === null ? {} : { popover: view };
  }
  if ("markColor" in action) {
    return { markColor: markColorTarget(action.markColor, selection, state) };
  }
  if ("tags" in action) {
    const blocks = selection.blocks;
    return {
      tags: {
        ids: blocks.map((block) => block.id),
        carried: blocks.map((block) => block.tags ?? []),
      },
    };
  }
  if (!("style" in action)) return {};
  const item = action.style;
  if (item.on === "connectors") return { panel: linePanel(item, selection) };
  const values: Record<string, string | number | "mixed" | undefined> = {};
  for (const field of item.fields) values[field] = selectionValue(selection.blocks, field);
  return {
    panel: {
      item,
      ids: selection.blocks.map((block) => block.id),
      values,
      colors: item.color === null ? [] : selectionValues(selection.blocks, item.color),
    },
  };
}

/**
 * The line style popover for the selected connectors (#62): each stroke field the item names
 * read as the line field it stands for.
 */
function linePanel(item: StyleItem, selection: SelectionView): StyleTarget {
  const connectors = selectedConnectors(selection);
  const values: Record<string, string | number | "mixed" | undefined> = {};
  for (const field of item.fields) {
    const line = connectorField(field);
    values[field] = line === null ? undefined : connectorValue(connectors, line);
  }
  return {
    item,
    ids: connectors.map((connector) => connector.id),
    values,
    colors: connectorColors(connectors),
  };
}

/**
 * The Edit button's section id, which an open edit needs no more.
 */
const EDIT_SECTION_ID = "edit";

/**
 * The sections that mark a block's whole text, which an edit's marks stand in for.
 */
const WHOLE_MARK_IDS: ReadonlySet<string> = new Set([
  "text.marks",
  "text.italic",
  "text.underline",
  "text.strike",
]);

/**
 * The sections every offer holds, by id, each with the blocks of every kind that offers it. While
 * a block is edited, its kind's `text` sections take the bar in place of its block sections
 * (#203); a kind that offers none (a frame's name) keeps its block sections. A block locked in
 * place takes part only in the lock sections (#136): a selection locked whole shows Unlock
 * alone, and otherwise every other section acts on the unlocked blocks, Lock on the whole
 * selection.
 */
function sharedSections(
  offers: readonly ToolbarOffer[],
  editing: boolean,
): { readonly section: ToolbarSection; readonly blocks: readonly SceneBlock[] }[] {
  const [first, ...others] = offers;
  if (first === undefined) return [];
  const blocks = offers.length === 1 ? first.blocks : offers.flatMap((offer) => offer.blocks);
  const free = blocks.some((block) => block.locked)
    ? blocks.filter((block) => !block.locked)
    : blocks;
  // Locked whole when every block and every line is locked; a selection of none is not (#1099).
  const lines = offers.flatMap((offer) => offer.connectors ?? []);
  const whole = blocks.length + lines.length > 0 && free.length === 0 &&
    lines.every((line) => line.locked === true);
  const mode = editing && first.sections.some((section) => section.mode === "text")
    ? "text"
    : "block";
  const shared = first.sections.filter((section) =>
    shownInMode(section, mode, first.sections) &&
    (section.minBlocks === undefined || blocks.length >= section.minBlocks) &&
    (section.id === UNLOCK_SECTION_ID) === whole &&
    others.every((offer) => offer.sections.some((other) => other.id === section.id))
  );
  return shared.map((section) => ({
    section,
    blocks: section.id === LOCK_SECTION_ID || section.id === UNLOCK_SECTION_ID ? blocks : free,
  }));
}

/**
 * The block sections an edit's own section stands in for (#1794): Edit, which the edit already
 * is; the whole text marks and list, which the edit's marks and lists set where the person is; a
 * style item the edit sets as `edit.<its id>`; and the whole text's color and highlight, which the
 * edit's Text color and Highlight set where the person is (parity pass 8), so a shape's bar
 * keeps one of each while its text is edited.
 */
function standsIn(section: ToolbarSection, sections: readonly ToolbarSection[]): boolean {
  if (section.id === EDIT_SECTION_ID) return true;
  const edits = sections.filter((each) => each.mode === "text").map((each) => each.id);
  if (edits.includes(`edit.${section.id}`)) return true;
  // Link to sits beside Align, as the reference whiteboard's Insert link does; while text is typed
  // the edit's link, which links the words where the person is, takes its place.
  if (section.id === "link-to") return edits.includes("edit.link");
  if (section.id === "text.highlight") return edits.includes("edit.highlight");
  if (section.id.startsWith("style.textColor.")) return edits.includes("edit.textColor");
  if (WHOLE_MARK_IDS.has(section.id)) return edits.some((id) => id.startsWith("edit.marks"));
  return section.id === "text.list" && edits.includes("edit.lists");
}

/**
 * Whether `section` shows in `mode` (#1794): one bar, as the reference whiteboard keeps one while
 * text is edited. With no edit, the block sections; in an edit, the edit's sections and every block
 * section none of them stands in for, so the bar keeps its place and only what the edit sets
 * changes.
 */
function shownInMode(
  section: ToolbarSection,
  mode: "block" | "text",
  sections: readonly ToolbarSection[],
): boolean {
  if (mode === "block") return section.mode === "block";
  return section.mode === "text" || (section.mode === "block" && !standsIn(section, sections));
}

/**
 * A group's bar beside its own sections (#1794, fiveStars 59): the sections every kind among its
 * members shares, acting on the members, as the reference whiteboard's group bar is its members'
 * bar. None while an edit is open, for several blocks selected, or for a section the group draws
 * itself (its Lock, Align and Group among them).
 */
function memberSections(
  offers: readonly ToolbarOffer[],
  options: ComposeOptions,
): ComposedSection[] {
  const [only] = offers;
  const members = offers.length === 1 ? only?.members ?? [] : [];
  if (only === undefined || members.length === 0 || options.editing) return [];
  // Edit opens one block's text, which a group's bar has none of (parity pass 8).
  const own = new Set([
    LOCK_SECTION_ID,
    UNLOCK_SECTION_ID,
    EDIT_SECTION_ID,
    ...only.sections.map((section) => section.id),
  ]);
  const held = heldOut(members, options.lockedBy);
  return sharedSections(members, false)
    .filter(({ section }) => !own.has(section.id))
    .flatMap(({ section, blocks }) =>
      composedSection(section, blocks, { held, connectors: [], options })
    );
}

/**
 * The lines a section reads (#1099): a line locked in place takes part only in the lock sections,
 * as a locked block does, so every other section reads the lines that are free.
 */
function linesFor(
  connectors: NonNullable<ToolbarOffer["connectors"]>,
  section: ToolbarSection,
): NonNullable<ToolbarOffer["connectors"]> {
  if (section.id === LOCK_SECTION_ID || section.id === UNLOCK_SECTION_ID) return connectors;
  return connectors.some((line) => line.locked === true)
    ? connectors.filter((line) => line.locked !== true)
    : connectors;
}

/**
 * One shared section as the bar draws it over `blocks`, its controls reading the blocks nobody
 * else holds (all of them, dimmed, when every one is held); none when the section does not show
 * for the selection.
 */
function composedSection(
  section: ToolbarSection,
  blocks: readonly SceneBlock[],
  context: {
    readonly held: HeldOut | null;
    readonly connectors: NonNullable<ToolbarOffer["connectors"]>;
    readonly options: ComposeOptions;
  },
): ComposedSection[] {
  const { held, options } = context;
  const rest = held === null ? blocks : blocks.filter((block) => !held.ids.has(block.id));
  const free = rest.length > 0;
  // Every block held: the controls read the whole selection, dimmed naming who holds it.
  const shown = free ? rest : blocks;
  const selection: SelectionView = {
    blocks: shown,
    connectors: linesFor(context.connectors, section),
    ...(options.editing && options.text !== undefined ? { text: options.text } : {}),
    ...cellIn(options.cell, shown),
  };
  if (section.shows?.(selection) === false) return [];
  return [{
    id: section.id,
    order: section.order,
    priority: section.priority,
    group: section.group ?? section.id,
    controls: section.controls.map((control) => {
      const state = control.state(selection);
      const attention = control.attention?.(selection);
      return {
        control,
        state,
        ...(attention === undefined ? {} : { attention }),
        enabled: enabledFor(control, selection, free, held),
        does: actionFor(control, selection, state),
        ...panelOf(control, selection, state),
      };
    }),
  }];
}

/**
 * The bar's sections for the selection, left to right.
 */
export function composeToolbar(
  offers: readonly ToolbarOffer[],
  options: ComposeOptions,
): readonly ComposedSection[] {
  if (!options.covers) return NONE;
  // A placeholder's block (#1561), and a later version's (#1570), is edited by nothing on the bar;
  // its menu locks or deletes it.
  if (offers.some((offer) => !kindIsShown(offer.kind) || offer.blocks.some(isForeignBlock))) {
    return NONE;
  }
  // Who holds what is read once for the whole selection; the controls act on the rest (#83).
  const held = heldOut(offers, options.lockedBy);
  // Connectors are never held (#62).
  const connectors = offers.flatMap((offer) => offer.connectors ?? []);
  const composed = [
    ...sharedSections(offers, options.editing).flatMap(({ section, blocks }) =>
      composedSection(section, blocks, { held, connectors, options })
    ),
    ...memberSections(offers, options),
  ];
  // A selection of two or more kinds can be filtered down to one (#56), or to the blocks carrying a
  // tag (#231), unless an edit is open.
  const selected = offers.length === 1 && offers[0] !== undefined
    ? offers[0].blocks
    : offers.flatMap((offer) => offer.blocks);
  const filter = options.editing
    ? null
    : filterSection(selectionKinds(selected, connectors.length), selectionTags(selected));
  // Any selection of blocks can be reacted to, locked blocks and held ones too, and an edit leaves
  // the button where it is, so typing draws the bar no more (ADR-0184).
  const react = reactionSection(selected, options.self ?? null);
  // Ask an agent reads the selected blocks, so it sits on any selection, only with an agent set up.
  const ask = askAgentSection(selected, options.agents === true);
  // One block can be commented on, locked or held, as its right-click menu offers (#208).
  const comment = commentSection(selected, connectors);
  // A section the bar adds itself is not shown while its plugin is off (#1560).
  const own = [filter, react, comment, ask].flatMap((section) =>
    section === null ||
      !section.controls.every((each) => composedControlIsShown(each.control, each.does))
      ? []
      : [section]
  );
  const sorted = [...composed, ...own].sort((one, other) =>
    one.order - other.order || (one.id < other.id ? -1 : one.id > other.id ? 1 : 0)
  );
  // While text is edited, its controls are one run in the one bar's order (K4, #1740).
  return editBarOrder(sorted, options.editing);
}

/**
 * The selected cell as a section's selection carries it: only a cell of one of `blocks`.
 */
function cellIn(
  cell: SelectedCell | null | undefined,
  blocks: readonly SceneBlock[],
): { readonly cell?: SelectedCell } {
  if (cell === null || cell === undefined) return {};
  return blocks.some((block) => block.id === cell.table) ? { cell } : {};
}

/**
 * Whether two kinds' popovers draw the same (#1410): the same key, which names everything each
 * draws.
 */
function samePopover(one: PopoverView | undefined, other: PopoverView | undefined): boolean {
  if (one === undefined || other === undefined) return one === other;
  return one.key === other.key && one.active === other.active && one.says === other.says;
}

/**
 * How deep two controls' actions are compared before they count as different, so an input that
 * nests without end (or refers to itself) costs a bounded walk and only draws the bar again.
 */
export const MAX_COMPARE_DEPTH = 8;

/**
 * Whether two values are the same data: the same value, or arrays and plain objects whose items
 * and own keys are the same data, MAX_COMPARE_DEPTH levels down at most. Anything else (a Map,
 * a class instance, a function) is the same only as itself, so a doubt always counts as a change.
 */
export function sameData(one: unknown, other: unknown, depth = 0): boolean {
  if (Object.is(one, other)) return true;
  if (depth >= MAX_COMPARE_DEPTH || !plainData(one) || !plainData(other)) return false;
  if (Array.isArray(one) || Array.isArray(other)) {
    if (!Array.isArray(one) || !Array.isArray(other) || one.length !== other.length) return false;
    for (let index = 0; index < one.length; index++) {
      if (!sameData(one[index], other[index], depth + 1)) return false;
    }
    return true;
  }
  const keys = Object.keys(one);
  if (keys.length !== Object.keys(other).length) return false;
  // Own keys only: "__proto__" read from JSON is an own key here, never the prototype.
  return keys.every((key) =>
    Object.hasOwn(other, key) &&
    sameData(Reflect.get(one, key), Reflect.get(other, key), depth + 1)
  );
}

/**
 * Whether a value is an array or an object made as a literal (or with no prototype).
 */
function plainData(value: unknown): value is object {
  if (typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return true;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Whether two composed controls draw and do the same: the same declared control, state, warning,
 * reason it is off, and action with the same inputs.
 */
function sameControl(one: ComposedControl, other: ComposedControl): boolean {
  if (one.control !== other.control || !Object.is(one.state, other.state)) return false;
  if (one.attention !== other.attention) return false;
  const enabled = one.enabled === true || other.enabled === true
    ? one.enabled === other.enabled
    : one.enabled.reason === other.enabled.reason;
  return enabled && sameData(one.does, other.does) && sameData(one.panel, other.panel) &&
    sameData(one.markColor, other.markColor) && sameData(one.tags, other.tags) &&
    samePopover(one.popover, other.popover);
}

/**
 * Whether two compositions of the bar are the same, section by section and control by control,
 * so the bar is drawn again only when what it shows or does changed: a block moved, or text
 * typed into it, leaves the bar as it was.
 */
export function sameSections(
  one: readonly ComposedSection[],
  other: readonly ComposedSection[],
): boolean {
  if (one === other) return true;
  if (one.length !== other.length) return false;
  return one.every((section, index) => {
    const twin = other[index];
    if (twin === undefined) return false;
    return section.id === twin.id && section.order === twin.order &&
      section.priority === twin.priority && section.group === twin.group &&
      section.controls.length === twin.controls.length &&
      section.controls.every((control, at) => {
        const match = twin.controls[at];
        return match !== undefined && sameControl(control, match);
      });
  });
}

/**
 * The kit's ContextToolbar, in pixels, as the reference whiteboard's bar is sized and the kit's
 * geometry draws it (`KIT_AMENDMENTS_CSS`): `island-size` 48 high, `island-control` 40 cells
 * `space-0-5` 2 apart inside
 * `island-padding` 4 at each end, a 1 wide rule between groups with `space-1` clear either side (its
 * margin `ruleMargin` plus the gap); the typeface's name 112 wide, the type size and its steppers
 * 64, and a dropdown with its chevron 52 (the kit's `cellWidth`). A cell naming its choice (a line's
 * look, a frame's format) is as wide as its name (#1319): 8 either side, the name, 4 and the 12
 * chevron (`choiceChrome`), at most `choiceMax` (the `toolbar-choice-max-width` token). Its name is
 * reckoned `character` wide a letter, a little over the 15 pixel medium face's widest run of
 * letters, so the bar folds a section into More before it would overflow, never after.
 */
export const TOOLBAR_METRICS = Object.freeze({
  tool: SIZE["island-control"],
  gap: SPACING["space-0-5"],
  inset: SPACING["island-padding"],
  rule: 1,
  ruleMargin: SPACING["space-1"] - SPACING["space-0-5"],
  height: SIZE["island-size"],
  font: 112,
  size: 64,
  dropdown: 52,
  labeled: 132,
  choiceChrome: 32,
  choiceMax: 200,
  character: 9,
});

/**
 * How wide a cell naming one of `choices` is reckoned: room for the longest name it may show
 * (any choice's, Mixed, or the control's own when none is chosen), between a square cell and
 * `choiceMax`, where a longer name ends in an ellipsis.
 */
export function choiceCellWidth(
  label: string,
  choices: readonly { readonly label: string }[],
): number {
  const metrics = TOOLBAR_METRICS;
  let longest = Math.max(label.length, translate("bar.mixed").length);
  for (const choice of choices) longest = Math.max(longest, choice.label.length);
  const width = metrics.choiceChrome + longest * metrics.character;
  return Math.min(metrics.choiceMax, Math.max(metrics.tool, width));
}

/**
 * How wide one control's cell is drawn.
 */
export function controlWidth(control: ToolbarControl): number {
  const action = control.action;
  if (control.labeled === true) return TOOLBAR_METRICS.labeled;
  // A menu of choices names the one chosen, as wide as its name, or shows a glyph.
  if ("choices" in action) {
    return action.shows === "icon" || action.shows === "chosen" || action.shows === "grid" ||
        action.shows === "tiles"
      ? TOOLBAR_METRICS.dropdown
      : choiceCellWidth(control.label, action.choices);
  }
  if (!("style" in action)) return TOOLBAR_METRICS.tool;
  switch (action.style.panel) {
    case "font":
      return TOOLBAR_METRICS.font;
    case "size":
      return TOOLBAR_METRICS.size;
    case "align":
      return TOOLBAR_METRICS.dropdown;
    default:
      return TOOLBAR_METRICS.tool;
  }
}

/**
 * The sections in runs of one group each, in their order: the bar draws a rule between runs.
 */
export function groupRuns(
  sections: readonly ComposedSection[],
): readonly (readonly ComposedSection[])[] {
  const runs: ComposedSection[][] = [];
  let last: string | null = null;
  for (const section of sections) {
    const run = runs.at(-1);
    if (run === undefined || section.group !== last) runs.push([section]);
    else run.push(section);
    last = section.group;
  }
  return runs;
}

/**
 * How wide a bar holding `sections` and More is: each run of one group its cells `gap` apart, a
 * rule with `gap` and `ruleMargin` clear either side after each run, and More a run of its own.
 */
export function barWidth(sections: readonly ComposedSection[]): number {
  const metrics = TOOLBAR_METRICS;
  const runs = groupRuns(sections);
  let width = metrics.inset * 2 + metrics.tool;
  for (const run of runs) {
    const controls = run.flatMap((section) => section.controls);
    const cells = controls.reduce((sum, entry) => sum + controlWidth(entry.control), 0);
    const gaps = Math.max(0, controls.length - 1);
    width += cells + gaps * metrics.gap + 2 * (metrics.gap + metrics.ruleMargin) + metrics.rule;
  }
  return width;
}

/**
 * A width cap that is a number above 0, or infinity for none.
 */
function capOf(cap: number | undefined): number {
  return cap !== undefined && Number.isFinite(cap) && cap > 0 ? cap : Number.POSITIVE_INFINITY;
}

/**
 * The most the bar for `offers` is wide (#1794): the kind's `toolbarWidth` when every offer is
 * of one kind that names one, a number above 0; for one group, the narrowest of its own and its
 * members' kinds' (parity pass 8), since its bar is its members' bar; any other selection is held
 * only by its room.
 */
export function toolbarWidthCap(offers: readonly ToolbarOffer[]): number {
  const [only] = offers;
  if (offers.length !== 1 || only === undefined) return Number.POSITIVE_INFINITY;
  const members = (only.members ?? []).map((member) => capOf(member.widthCap));
  return Math.min(capOf(only.widthCap), ...members);
}

/**
 * The sections that fit a bar `room` pixels wide, and those moved into More, lowest priority
 * first and listed in their order; a room that is not a number keeps every section on the bar.
 */
export function fitSections(
  sections: readonly ComposedSection[],
  room: number,
): { readonly shown: readonly ComposedSection[]; readonly folded: readonly ComposedSection[] } {
  if (!Number.isFinite(room)) return { shown: sections, folded: NONE };
  const byPriority = [...sections].sort((one, other) => one.priority - other.priority);
  const folded = new Set<ComposedSection>();
  // Fold the least wanted first until the rest, with More, fits.
  for (const section of byPriority) {
    const shown = sections.filter((entry) => !folded.has(entry));
    if (barWidth(shown) <= room) break;
    folded.add(section);
  }
  return {
    shown: sections.filter((entry) => !folded.has(entry)),
    folded: sections.filter((entry) => folded.has(entry)),
  };
}

/**
 * A library menu's rows as More lists them (#1029): a submenu for each category, in the order its
 * choices first name them, holding that category's rows in their order, so no submenu holds more
 * than a category does; a row whose choice names no category follows them as it is.
 */
export function libraryRows(
  choices: readonly ControlChoice[],
  rows: readonly MenuRow[],
): readonly MenuRow[] {
  const categoryOf = new Map(choices.map((choice) => [choice.id, choice.category]));
  const byCategory = new Map<string, MenuRow[]>();
  const loose: MenuRow[] = [];
  for (const row of rows) {
    const category = categoryOf.get(row.id);
    if (category === undefined) {
      loose.push(row);
      continue;
    }
    const held = byCategory.get(category);
    if (held === undefined) byCategory.set(category, [row]);
    else held.push(row);
  }
  const submenus = [...byCategory].map(([category, items]): MenuRow => ({
    id: `category:${category}`,
    label: category,
    does: { items },
  }));
  return [...submenus, ...loose];
}

/**
 * What a folded control's row does: a library menu's choices by category, anything else as the
 * bar's cell does it.
 */
function foldedAction(entry: ComposedControl): ActionTarget {
  const action = entry.control.action;
  if (!("choices" in action) || action.library === undefined || !("items" in entry.does)) {
    return entry.does;
  }
  return { items: libraryRows(action.choices, entry.does.items) };
}

/**
 * Folded sections as rows at the top of the More menu: each control a row with its state as a
 * check (a toggle states on or off, #3552), dimmed with its reason when it cannot run.
 */
export function foldedRows(sections: readonly ComposedSection[]): readonly MenuRow[] {
  return sections.flatMap((section) =>
    section.controls.map((entry): MenuRow => {
      // A toggle folded into More is a checkable row that says on or off; another control shows a
      // check only while it is on.
      const checked = entry.control.kind === "toggle"
        ? { checked: entry.state === true }
        : entry.state === true
        ? { checked: true }
        : {};
      const shortcut = entry.control.shortcut === undefined ? {} : { kbd: entry.control.shortcut };
      const dimmed = entry.enabled === true ? {} : { disabled: entry.enabled.reason };
      return {
        id: `${section.id}.${entry.control.id}`,
        label: entry.control.label,
        icon: entry.control.icon,
        ...shortcut,
        ...dimmed,
        ...checked,
        does: foldedAction(entry),
      };
    })
  );
}
