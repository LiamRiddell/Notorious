/**
 * @module
 * The context toolbar's cells, as the reference whiteboard draws them (ADR-0076): each composed
 * control as a cell of the kit's ContextToolbar, drawn with the kit's own cell classes (40 square,
 * 24 glyphs): the typeface's name and a chevron, the type size with its two steppers, the
 * alignment's glyph and a chevron, an A over a bar for a text color, a pen over a bar for a
 * highlight (#211), a colored donut ring for a border, a filled circle
 * for a fill (split in two over a selection of two colors), a glyph for a button or a toggle, and
 * More's three dots. Every cell keeps its control's `data-control`, its tooltip with the reason it
 * is dimmed, and runs what the control runs.
 *
 * This is the one place the bar's cells are drawn: when the kit's ContextToolbar draws the
 * board's palette and these cells from its `sections` data (the design thread's piece 4b-12),
 * this file becomes the mapping from composed controls to the kit's items.
 *
 * ```mermaid
 * flowchart LR
 *   CONTROL["ComposedControl"] --> KIND{"style panel or control kind"}
 *   KIND -->|"font, size, align"| MENU["Words or glyph, chevron: opens a menu"]
 *   KIND -->|"color, stroke"| SWATCH["Circle, ring, A over a bar: opens the style popover"]
 *   KIND -->|"button, toggle"| GLYPH["Glyph: runs its command or edit"]
 * ```
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { swatchLabel } from "@notorious/ui";
import { swatchFill } from "@notorious/ui/colors";
import type {
  ComposedControl,
  ComposedSection,
  MarkColorTarget,
  StyleTarget,
} from "./blocks/selectionToolbar.ts";
import { translate } from "./language.ts";
import type { ActionTarget, MenuRow, PopoverView } from "./blocks/shared/contract.ts";
import { choiceWords, fontSizeStep } from "./blocks/shared/styleSections.ts";
import type { StylePorts } from "./stylePanel.tsx";

/**
 * What the cells may do: run a control, open or close a cell's popup, and set a style.
 */
export interface CellTools {
  /**
   * The id of the cell whose popup is open, or null.
   */
  readonly open: string | null;
  /**
   * Opens the popup of cell `id`, or closes it when it is open; `keyboard` when it was opened
   * from the keyboard.
   */
  toggle(id: string, keyboard: boolean): void;
  run(does: ActionTarget): void;
  /**
   * What a style item may do, or undefined when the bar has no style popovers.
   */
  readonly ports: StylePorts | undefined;
}

/**
 * The id of a style cell's popup: what it sets, short enough for the kit's item ids.
 */
export function popupId(target: StyleTarget): string {
  return `style-${target.item.color ?? target.item.panel}`;
}

/**
 * The attributes every cell shares, as the kit's ContextToolbar draws its own cells. The kit's mark
 * `data-slot` is among them: its reduced motion form (`transition: none`, design specification 5.4)
 * and its focus ring are written for parts that carry it, so a cell without it kept its 120 ms
 * background transition with motion reduced.
 */
function cellAttributes(kind: string, active: boolean): Record<string, string> {
  return {
    "data-slot": "toolbar-button",
    "data-size": "lg",
    "data-orientation": "horizontal",
    "data-tone": "ink",
    "data-state": active ? "active" : "inactive",
    "data-label": "hidden",
    "data-kind": kind,
  };
}

/**
 * The class of a cell, with the kit's cell classes first.
 */
function cellClass(extra = ""): string {
  return `nui-toolbar-button nui-context-toolbar__btn nui-focus nui-hit ${extra}`.trim();
}

/**
 * A cell naming its choice (a line's look, a frame's format, #1319): the typeface cell's padding,
 * name and chevron, but as wide as the name it shows, up to `toolbar-choice-max-width`, so "One
 * to many" reads whole and "Arrow" leaves no gap before the next cell. The kit sizes the cell for
 * typeface names; its sheet sits under Tailwind's utilities (`@layer kit`), so the two widths win
 * over it. They go when the kit draws a choice cell of its own.
 */
export const CHOICE_CELL = "nui-context-toolbar__font w-auto " +
  "max-w-[var(--toolbar-choice-max-width)]";

/**
 * What a control tells the one tooltip (`IslandTooltips`, #1698): its name (`data-tip`, apart from
 * the longer name with its value that a screen reader hears), its shortcut and, in a second line
 * of words, what its selection lacks and why it is dimmed (`data-tip-note`). A control never sets
 * a native `title`, which would be a second tooltip with its own delay.
 */
function tipAttributes(entry: ComposedControl): Record<string, string> {
  const reason = entry.enabled === true ? undefined : entry.enabled.reason;
  const note = [entry.attention, reason].filter(Boolean).join(", ");
  return {
    "data-tip": entry.control.label,
    ...(note === "" ? {} : { "data-tip-note": note }),
    ...(entry.control.shortcut === undefined
      ? {}
      : { "aria-keyshortcuts": entry.control.shortcut.replaceAll(" ", "+") }),
  };
}

/**
 * A control's name with the value it shows, as a screen reader says it ("Font: Arial").
 */
function nameWith(entry: ComposedControl, value: string | number): string {
  return translate("bar.labelAndValue", { label: entry.control.label, value });
}

/**
 * The warning dot on a cell whose selection lacks what it gives (#180): drawn in the kit's
 * warning color at the cell's top right, and said by its tooltip and description.
 */
function attentionDot(entry: ComposedControl): ReactNode {
  if (entry.attention === undefined) return null;
  return (
    <span
      data-attention=""
      aria-hidden="true"
      style={{
        position: "absolute",
        top: 6,
        right: 6,
        width: 6,
        height: 6,
        borderRadius: "50%",
        background: "var(--warning)",
        pointerEvents: "none",
      }}
    />
  );
}

/**
 * The `aria-pressed` and look of a toggle: on, off, or mixed when the selected blocks disagree.
 */
function pressedOf(entry: ComposedControl): Record<string, string> {
  if (entry.control.kind !== "toggle") return {};
  if (entry.state === "mixed") return { "aria-pressed": "mixed", "data-mixed": "true" };
  return { "aria-pressed": entry.state === true ? "true" : "false" };
}

/**
 * A glyph at the cell's 24, as the kit draws them.
 */
function glyph(name: string): ReactNode {
  return (
    <Nui.Icon
      name={name}
      size="xl"
      className="nui-toolbar-button__icon nui-context-toolbar__icon"
    />
  );
}

/**
 * The bar's one labeled tool, Ask an agent (#107): the kit's ToolbarButton in the assistant tone
 * with its label shown beside the glyph, running its command.
 */
function labeledCell(id: string, entry: ComposedControl, tools: CellTools): ReactNode {
  return (
    <button
      key={id}
      type="button"
      className={cellClass("text-body-medium")}
      {...cellAttributes("button", false)}
      data-tone="assistant"
      data-label="shown"
      {...tipAttributes(entry)}
      disabled={entry.enabled !== true}
      data-control={id}
      onClick={() => tools.run(entry.does)}
    >
      {glyph(entry.control.icon)}
      <span className="nui-toolbar-button__label">{entry.control.label}</span>
    </button>
  );
}

/**
 * A button or a toggle: its glyph, running its command or edit.
 */
function plainCell(section: ComposedSection, entry: ComposedControl, tools: CellTools): ReactNode {
  const id = `${section.id}.${entry.control.id}`;
  if (entry.control.labeled === true) return labeledCell(id, entry, tools);
  const on = entry.control.kind === "toggle" && entry.state === true;
  const kind = entry.control.kind === "toggle" ? "toggle" : "button";
  return (
    <button
      key={id}
      type="button"
      className={cellClass()}
      {...cellAttributes(kind, on)}
      {...pressedOf(entry)}
      aria-label={entry.control.label}
      {...tipAttributes(entry)}
      disabled={entry.enabled !== true}
      data-control={id}
      {...(entry.attention === undefined
        ? {}
        : { "aria-description": entry.attention, style: { position: "relative" } })}
      onClick={() => tools.run(entry.does)}
    >
      {glyph(entry.control.icon)}
      {attentionDot(entry)}
    </button>
  );
}

/**
 * The attributes of a cell that opens a popup: what it opens, whether it is open, and the press
 * that opens or closes it.
 */
function opener(
  item: string,
  popup: "menu" | "dialog",
  tools: CellTools,
): Record<string, string | ((event: React.MouseEvent<HTMLButtonElement>) => void)> {
  const open = tools.open === item;
  return {
    "data-item": item,
    "aria-haspopup": popup,
    "aria-expanded": open ? "true" : "false",
    "data-open": open ? "true" : "false",
    // A click with no pointer behind it (detail 0) is Enter or Space: the popup takes the keyboard.
    onClick: (event) => tools.toggle(item, event.detail === 0),
  };
}

/**
 * The circle, ring or A a color cell draws, in the color now, split for two colors.
 */
function colorMark(target: StyleTarget): ReactNode {
  const [first = "none", second] = target.colors;
  // A sticky's fill is drawn as its paper, as the sticky itself is (ADR-0442).
  const fill = (value: string) =>
    value === "auto" ? "var(--border-strong)" : swatchFill(value, target.item.palette);
  const none = second === undefined && first === "none" ? "true" : undefined;
  if (target.item.color === "textColor") {
    return [
      <span key="a" aria-hidden="true" className={TEXT_LETTER}>
        {translate("bar.textColorLetter")}
      </span>,
      <span
        key="bar"
        aria-hidden="true"
        className="nui-context-toolbar__color-bar"
        data-none={none}
        style={none === undefined ? { background: fill(first) } : undefined}
      />,
    ];
  }
  if (target.item.panel === "stroke") {
    const color = second === undefined
      ? fill(first)
      : `${fill(first)} ${fill(first)} ${fill(second)} ${fill(second)}`;
    return (
      <span
        aria-hidden="true"
        className="nui-context-toolbar__ring"
        data-ring-button={second === undefined ? first : "mixed"}
        data-none={none}
        style={{
          borderWidth: "var(--space-1)",
          ...(none === undefined ? { borderColor: color } : {}),
        }}
      />
    );
  }
  const background = second === undefined
    ? fill(first)
    : `linear-gradient(to right, ${fill(first)} 50%, ${fill(second)} 50%)`;
  return (
    <span
      aria-hidden="true"
      className="nui-context-toolbar__swatch"
      data-swatch-button={second === undefined ? first : "mixed"}
      data-none={none}
      style={none === undefined ? { background } : undefined}
    />
  );
}

/**
 * The A of a text color cell.
 */
const TEXT_LETTER = "nui-context-toolbar__letter nui-context-toolbar__letter--a text-body-medium";

/**
 * The kit's cell kind for a style item.
 */
function styleKind(target: StyleTarget): string {
  if (target.item.color === "textColor") return "textColor";
  return target.item.panel === "stroke" ? "borderColor" : "color";
}

/**
 * A color cell: a text color's A, a border's ring or a fill's circle, opening the style popover.
 */
function colorCell(
  id: string,
  entry: ComposedControl,
  target: StyleTarget,
  tools: CellTools,
): ReactNode {
  return (
    <button
      key={id}
      type="button"
      className={cellClass()}
      {...cellAttributes(styleKind(target), false)}
      {...opener(popupId(target), "dialog", tools)}
      aria-label={entry.control.label}
      {...tipAttributes(entry)}
      disabled={entry.enabled !== true}
      data-control={id}
    >
      {colorMark(target)}
    </button>
  );
}

/**
 * The id of a text color or highlight's popup (#211): its section's and its own.
 */
export function markColorPopupId(section: ComposedSection, entry: ComposedControl): string {
  return `palette-${section.id}.${entry.control.id}`;
}

/**
 * The bar under a text color's A or a highlight's pen, in the color now: No color's slashed
 * swatch for none, a neutral bar over a mixed selection.
 */
function colorBar(value: string): ReactNode {
  const none = value === "none" ? "true" : undefined;
  const background = value === "mixed" ? "var(--border-strong)" : swatchFill(value);
  return (
    <span
      key="bar"
      aria-hidden="true"
      className="nui-context-toolbar__color-bar"
      data-none={none}
      style={none === undefined ? { background } : undefined}
    />
  );
}

/**
 * A text color or highlight cell (#211), as the kit draws them: an A or a pen over a bar of the
 * color now, opening the palette popover; its name says the color for assistive technology.
 */
function markColorCell(
  section: ComposedSection,
  entry: ComposedControl,
  target: MarkColorTarget,
  tools: CellTools,
): ReactNode {
  const id = `${section.id}.${entry.control.id}`;
  const text = target.item.mark === "color";
  return (
    <button
      key={id}
      type="button"
      className={cellClass()}
      {...cellAttributes(text ? "textColor" : "highlight", false)}
      {...opener(markColorPopupId(section, entry), "dialog", tools)}
      aria-label={nameWith(entry, swatchLabel(target.value))}
      {...tipAttributes(entry)}
      disabled={entry.enabled !== true}
      data-control={id}
      data-color={target.value}
    >
      {text
        ? (
          <span key="a" aria-hidden="true" className={TEXT_LETTER}>
            {translate("bar.textColorLetter")}
          </span>
        )
        : (
          <Nui.Icon
            key="pen"
            name={entry.control.icon}
            size="lg"
            className="nui-context-toolbar__icon"
          />
        )}
      {colorBar(target.value)}
    </button>
  );
}

/**
 * What a menu cell shows of the value now: its words, or Mixed.
 */
function shownValue(value: unknown): string {
  if (value === "mixed") return translate("bar.mixed");
  return typeof value === "string" || typeof value === "number" ? choiceWords(value) : "";
}

/**
 * The glyph of each alignment across, as the kit's Align dropdown draws them.
 */
const ALIGN_GLYPHS: Readonly<Record<string, string>> = Object.freeze({
  left: "align-left",
  center: "text-align-center",
  right: "text-align-end",
});

/**
 * A typeface or alignment cell: its name or glyph and a chevron, opening the kit's Menu.
 */
function menuCell(
  id: string,
  entry: ComposedControl,
  target: StyleTarget,
  tools: CellTools,
): ReactNode {
  const font = target.item.panel === "font";
  const value = shownValue(target.values[target.item.fields[0] ?? "fontFamily"]);
  const align = target.values["textAlign"];
  return (
    <button
      key={id}
      type="button"
      className={cellClass(font ? "nui-context-toolbar__font" : "nui-context-toolbar__dropdown")}
      {...cellAttributes(font ? "font" : "dropdown", false)}
      {...opener(popupId(target), "menu", tools)}
      aria-label={nameWith(entry, value)}
      {...tipAttributes(entry)}
      disabled={entry.enabled !== true}
      data-control={id}
    >
      {font
        ? <span className="nui-context-toolbar__font-name text-body-medium">{value}</span>
        : glyph(typeof align === "string" ? ALIGN_GLYPHS[align] ?? "align-left" : "align-left")}
      <Nui.Icon name="chevron-down" size="sm" className="nui-context-toolbar__chevron" />
    </button>
  );
}

/**
 * The type size cell: its value, opening the kit's Menu of sizes, and two steppers that set the
 * next size up or down at once.
 */
function sizeCell(
  id: string,
  entry: ComposedControl,
  target: StyleTarget,
  tools: CellTools,
): ReactNode {
  const size = target.values["fontSize"];
  const value = shownValue(size);
  const mixed = size === "mixed";
  const dimmed = entry.enabled !== true;
  const up = fontSizeStep(size, 1);
  const down = fontSizeStep(size, -1);
  // A stepper with no size past it is dimmed and sends nothing.
  const step = (next: number | null) => () => {
    if (next !== null) tools.ports?.restyle(target.ids, { fontSize: next });
  };
  return (
    <span
      key={id}
      className="nui-context-toolbar__size"
      role="group"
      aria-label={translate("bar.fontSize")}
    >
      <button
        type="button"
        className={cellClass("nui-context-toolbar__size-value nui-tabular text-body-medium")}
        {...cellAttributes("fontSize", false)}
        {...opener(popupId(target), "menu", tools)}
        aria-label={nameWith(entry, value)}
        {...tipAttributes(entry)}
        disabled={dimmed}
        data-control={id}
      >
        {mixed ? <span className="text-caption">{value}</span> : value}
      </button>
      <span className="nui-context-toolbar__steppers">
        <Stepper
          label={translate("bar.increaseFontSize")}
          glyph="chevron-up"
          dimmed={dimmed || up === null}
          onPress={step(up)}
        />
        <Stepper
          label={translate("bar.decreaseFontSize")}
          glyph="chevron-down"
          dimmed={dimmed || down === null}
          onPress={step(down)}
        />
      </span>
    </span>
  );
}

/**
 * One of the type size's steppers.
 */
function Stepper(
  props: {
    readonly label: string;
    readonly glyph: string;
    readonly dimmed: boolean;
    onPress(): void;
  },
): ReactNode {
  return (
    <button
      type="button"
      className="nui-context-toolbar__step nui-focus"
      aria-label={props.label}
      data-tip={props.label}
      disabled={props.dimmed}
      onClick={props.onPress}
    >
      <Nui.Icon name={props.glyph} size="sm" />
    </button>
  );
}

/**
 * The id of a menu control's popup: its section's and its own.
 */
export function choicePopupId(section: ComposedSection, entry: ComposedControl): string {
  return `menu-${section.id}.${entry.control.id}`;
}

/**
 * The id of the tags control's popup (#231).
 */
export function tagsPopupId(section: ComposedSection, entry: ComposedControl): string {
  return `tags-${section.id}.${entry.control.id}`;
}

/**
 * The tags control (#231): the control's glyph, opening the tags popover, named with how many
 * tags the selected blocks carry between them.
 */
function tagsCell(section: ComposedSection, entry: ComposedControl, tools: CellTools): ReactNode {
  const id = `${section.id}.${entry.control.id}`;
  const count = new Set(entry.tags?.carried.flat() ?? []).size;
  const named = count === 0 ? entry.control.label : nameWith(entry, count);
  return (
    <button
      key={id}
      type="button"
      className={cellClass()}
      {...cellAttributes("button", false)}
      {...opener(tagsPopupId(section, entry), "dialog", tools)}
      aria-label={named}
      {...tipAttributes(entry)}
      disabled={entry.enabled !== true}
      data-control={id}
    >
      {glyph(entry.control.icon)}
    </button>
  );
}

/**
 * The id of a kind's popover's popup (#1410): its section's and its own.
 */
export function popoverPopupId(section: ComposedSection, entry: ComposedControl): string {
  return `popover-${section.id}.${entry.control.id}`;
}

/**
 * A kind's popover cell (#1410): the control's glyph and a chevron, lit while what it sets is on
 * (a table sorted), opening the kind's menu or dialog; its name says the value it shows.
 */
function popoverCell(
  section: ComposedSection,
  entry: ComposedControl,
  view: PopoverView,
  tools: CellTools,
): ReactNode {
  const id = `${section.id}.${entry.control.id}`;
  const action = entry.control.action;
  const popup = "popover" in action ? action.popover.popup : "menu";
  return (
    <button
      key={id}
      type="button"
      className={cellClass("nui-context-toolbar__dropdown")}
      {...cellAttributes("dropdown", view.active)}
      {...opener(popoverPopupId(section, entry), popup, tools)}
      aria-label={view.says === undefined ? entry.control.label : nameWith(entry, view.says)}
      {...tipAttributes(entry)}
      disabled={entry.enabled !== true}
      data-control={id}
      data-active={view.active ? "true" : "false"}
    >
      {glyph(entry.control.icon)}
      <Nui.Icon name="chevron-down" size="sm" className="nui-context-toolbar__chevron" />
    </button>
  );
}

/**
 * The rows a menu control opens, or undefined for a control that opens none.
 */
export function choicesOf(entry: ComposedControl): readonly MenuRow[] | undefined {
  return "choices" in entry.control.action && "items" in entry.does ? entry.does.items : undefined;
}

/**
 * A menu of choices: the one the selection has (or Mixed) and a chevron, opening its rows in the
 * kit's Menu, as the reference whiteboard's frame format cell names the format; or a glyph and a
 * chevron, the control's own for a menu of actions, the chosen choice's for a shape's type (#92),
 * whose library opens as a dialog (#1029).
 */
function choiceCell(
  section: ComposedSection,
  entry: ComposedControl,
  rows: readonly MenuRow[],
  tools: CellTools,
): ReactNode {
  const id = `${section.id}.${entry.control.id}`;
  const action = entry.control.action;
  if ("choices" in action && action.shows !== undefined && action.shows !== "choice") {
    // `icon` and `tiles` (Align, #1737) show the control's own glyph, the others the choice's.
    const drawn = action.shows !== "icon" && action.shows !== "tiles";
    const chosen = drawn && entry.state !== "mixed"
      ? rows.find((row) => row.checked === true)
      : undefined;
    const value = entry.state === "mixed" ? translate("bar.mixed") : chosen?.label;
    const named = drawn && value !== undefined ? nameWith(entry, value) : entry.control.label;
    const popup = action.library === undefined ? "menu" : "dialog";
    return (
      <button
        key={id}
        type="button"
        className={cellClass("nui-context-toolbar__dropdown")}
        {...cellAttributes("dropdown", false)}
        {...opener(choicePopupId(section, entry), popup, tools)}
        aria-label={named}
        {...tipAttributes(entry)}
        disabled={entry.enabled !== true}
        data-control={id}
      >
        {glyph(chosen?.icon ?? entry.control.icon)}
        <Nui.Icon name="chevron-down" size="sm" className="nui-context-toolbar__chevron" />
      </button>
    );
  }
  const chosen = entry.state === "mixed"
    ? translate("bar.mixed")
    : rows.find((row) => row.checked === true)?.label ?? entry.control.label;
  return (
    <button
      key={id}
      type="button"
      className={cellClass(CHOICE_CELL)}
      {...cellAttributes("choice", false)}
      {...opener(choicePopupId(section, entry), "menu", tools)}
      aria-label={nameWith(entry, chosen)}
      {...tipAttributes(entry)}
      disabled={entry.enabled !== true}
      data-control={id}
    >
      <span className="nui-context-toolbar__font-name text-body-medium">{chosen}</span>
      <Nui.Icon name="chevron-down" size="sm" className="nui-context-toolbar__chevron" />
    </button>
  );
}

/**
 * One composed control as its cell.
 */
export function controlCell(
  section: ComposedSection,
  entry: ComposedControl,
  tools: CellTools,
): ReactNode {
  const id = `${section.id}.${entry.control.id}`;
  const rows = choicesOf(entry);
  if (rows !== undefined) return choiceCell(section, entry, rows, tools);
  if (entry.markColor !== undefined) return markColorCell(section, entry, entry.markColor, tools);
  if (entry.popover !== undefined) return popoverCell(section, entry, entry.popover, tools);
  if (entry.tags !== undefined && tools.ports !== undefined) return tagsCell(section, entry, tools);
  const target = entry.panel;
  if (target === undefined || tools.ports === undefined) return plainCell(section, entry, tools);
  switch (target.item.panel) {
    case "font":
    case "align":
      return menuCell(id, entry, target, tools);
    case "size":
      return sizeCell(id, entry, target, tools);
    default:
      return colorCell(id, entry, target, tools);
  }
}

/**
 * More: three dots, opening the selection's menu.
 */
export function moreCell(open: boolean, onPress: (cell: HTMLElement) => void): ReactNode {
  return (
    <button
      key="more"
      type="button"
      className={cellClass()}
      {...cellAttributes("menu", false)}
      aria-label={translate("bar.more")}
      data-tip={translate("bar.more")}
      aria-haspopup="menu"
      aria-expanded={open}
      data-open={open ? "true" : "false"}
      data-control="more"
      onClick={(event) => onPress(event.currentTarget)}
    >
      {glyph("more-vertical")}
    </button>
  );
}
