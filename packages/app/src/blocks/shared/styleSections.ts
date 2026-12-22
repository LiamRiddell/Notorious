/**
 * @module
 * A kind's style items on the context toolbar, made from its style declaration (#199, #214,
 * ADR-0076), drawn as the reference whiteboard draws its bar: the typeface's name and the type size
 * with steppers (the font group), the alignment (the text style group), then the text color, the
 * border's ring and the fill's circle (the appearance group), each where the kind declares the
 * fields. Two kinds that declare a field alike make the same section, which the toolbar then shows
 * once for a selection of both; a field declared differently (a sticky's sixteen colors, a note's
 * 23 with a custom color) makes its own section, so a mixed selection offers only what every kind
 * takes alike.
 *
 * ```mermaid
 * flowchart LR
 *   DECLARED["A kind's style declaration"] --> ITEMS["Style items: font, size, align, colors"]
 *   ITEMS --> SECTIONS["Toolbar sections: ids from the declaration, the reference whiteboard's groups"]
 *   SECTIONS --> BAR["The bar: a menu or the style popover per item"]
 *   BAR -->|"board.block.style { ids, patch }"| CHANGE["One change, one undo"]
 * ```
 */
import {
  BLOCK_BORDER_STYLES,
  blockDefinition,
  BORDER_STYLES,
  declarationOf,
  FONT_FAMILIES,
  fontEntry,
  isFontFamily,
  paletteNames,
  readStyle,
  resolveStyle,
  STYLE_FIELDS,
  type StyleDeclarations,
  type StyleField,
  TEXT_ALIGNS,
  VERTICAL_ALIGNS,
} from "@notorious/model/blocks";
import { swatchLabel } from "@notorious/ui";
import { translate } from "../../language.ts";
import type { MessageId } from "../../messages/english.ts";
import type {
  ControlKind,
  ControlState,
  MenuRow,
  SceneBlock,
  SelectionView,
  StyleItem,
  StylePanel,
  ToolbarControl,
  ToolbarSection,
} from "./contract.ts";
import { SECTION_GROUP, SECTION_ORDER } from "./sections.ts";
import { worded } from "./worded.ts";

/**
 * The type sizes the steppers and the size menu offer, as the reference whiteboard's and the kit's
 * font size cell step through them.
 */
export const FONT_SIZE_STEPS = Object.freeze([10, 12, 14, 18, 24, 36, 48, 64, 80, 144, 288]);

/**
 * The corner radii the More menu offers for Corners when the toolbar has no room for its slider.
 */
export const CORNER_STEPS = Object.freeze([0, 8, 16, 24, 48]);

/**
 * The size an Auto type size steps from: the kit's.
 */
export const AUTO_SIZE_STEP_FROM = 14;

/**
 * The type size one step up (`direction` 1) or down (-1) the steps from `size`, which reads as
 * AUTO_SIZE_STEP_FROM when it is Auto, mixed or no number (`NaN`, an infinity, text); null past
 * either end, where the stepper is dimmed and sends nothing. A size outside the steps (an agent's
 * 500, or 4) steps back inside them, never further out.
 */
export function fontSizeStep(size: unknown, direction: 1 | -1): number | null {
  const from = typeof size === "number" && Number.isFinite(size) ? size : AUTO_SIZE_STEP_FROM;
  if (direction === 1) return FONT_SIZE_STEPS.find((step) => step > from) ?? null;
  return FONT_SIZE_STEPS.findLast((step) => step < from) ?? null;
}

/**
 * A field's value across the selection: the one value every block reads (its own or its kind's
 * default), `mixed` when they differ, or undefined for no block that takes it.
 */
export function selectionValue(
  blocks: readonly SceneBlock[],
  field: StyleField,
): string | number | "mixed" | undefined {
  let found: string | number | undefined;
  for (const block of blocks) {
    const definition = blockDefinition(block.kind);
    if (definition === undefined) continue;
    const value = resolveStyle(definition, readStyle(definition, block.style))[field];
    // A toggle field is read by `selectionToggle`.
    if (value === undefined || typeof value === "boolean") continue;
    if (found === undefined) found = value;
    else if (found !== value) return "mixed";
  }
  return found;
}

/**
 * A toggle field's value across the selection (#206): true when every block that takes it reads
 * true (its own or its kind's default), false when none does, `mixed` when they differ, and
 * undefined for no block that takes it.
 */
export function selectionToggle(
  blocks: readonly SceneBlock[],
  field: StyleField,
): boolean | "mixed" | undefined {
  let found: boolean | undefined;
  for (const block of blocks) {
    const definition = blockDefinition(block.kind);
    if (definition === undefined) continue;
    const value = resolveStyle(definition, readStyle(definition, block.style))[field];
    if (typeof value !== "boolean") continue;
    if (found === undefined) found = value;
    else if (found !== value) return "mixed";
  }
  return found;
}

/**
 * Each value a field takes across the selection, no value twice, in the selection's order: what
 * a mixed color button draws split.
 */
export function selectionValues(blocks: readonly SceneBlock[], field: StyleField): string[] {
  const values = new Set<string>();
  for (const block of blocks) {
    const definition = blockDefinition(block.kind);
    if (definition === undefined) continue;
    const value = resolveStyle(definition, readStyle(definition, block.style))[field];
    if (value !== undefined) values.add(String(value));
  }
  return [...values];
}

/**
 * The fields of `wanted` a declaration takes, in the protocol's order.
 */
function taken(style: StyleDeclarations, wanted: readonly StyleField[]): StyleField[] {
  return STYLE_FIELDS.filter((field) =>
    wanted.includes(field) && declarationOf(style, field) !== undefined
  );
}

/**
 * The color item for `color` with its opacity, when the kind takes the color.
 */
function colorItem(
  style: StyleDeclarations,
  color: StyleField,
  opacity: StyleField,
  panel: "color" | "stroke",
  extra: readonly StyleField[] = [],
): StyleItem | null {
  const declaration = declarationOf(style, color);
  if (declaration === undefined || declaration.type !== "color") return null;
  const takesOpacity = declarationOf(style, opacity) !== undefined;
  return Object.freeze({
    panel,
    color,
    opacity: takesOpacity ? opacity : null,
    fields: Object.freeze(taken(style, [color, opacity, ...extra])),
    palette: declaration.palette,
    allowNone: declaration.none,
    allowCustom: declaration.custom,
    autoSize: false,
    // A fill drawn from a fixed palette is a color swatch; the sticky palette stays one when it
    // also takes custom colors (#1800).
    swatch: color === "fill" && (!declaration.custom || declaration.palette === "sticky"),
  });
}

/**
 * The corners item (#180, ADR-0124): the corner radius, for a kind that declares one (an image, a
 * shape), its own popover so a kind with no corners shares every other item still.
 */
function cornersItem(style: StyleDeclarations): StyleItem | null {
  const declaration = declarationOf(style, "cornerRadius");
  if (declaration === undefined || declaration.type !== "number") return null;
  return Object.freeze({
    panel: "corners",
    color: null,
    opacity: null,
    fields: Object.freeze(["cornerRadius"] as const),
    palette: "board",
    allowNone: false,
    allowCustom: false,
    autoSize: false,
    swatch: false,
  });
}

/**
 * A text item, the typeface, the size or the alignment, for the fields of `wanted` the kind
 * takes, or null for none.
 */
function textItem(
  style: StyleDeclarations,
  panel: "font" | "size" | "align",
  wanted: readonly StyleField[],
): StyleItem | null {
  const fields = taken(style, wanted);
  if (fields.length === 0) return null;
  const size = declarationOf(style, "fontSize");
  return Object.freeze({
    panel,
    color: null,
    opacity: null,
    fields: Object.freeze(fields),
    palette: "board",
    allowNone: false,
    allowCustom: false,
    autoSize: panel === "size" && size?.type === "number" && size.auto,
    swatch: false,
  });
}

/**
 * A section's id from its item: the same for two kinds that declare it alike, another for any
 * difference, so the registry never meets one id declared two ways.
 */
export function styleSectionId(item: StyleItem): string {
  const colors = item.color === null ? [] : [
    item.palette,
    item.allowNone ? "none" : "",
    item.allowCustom ? "custom" : "",
  ];
  const flags = [
    ...colors,
    item.autoSize ? "auto" : "",
    ...item.fields.filter((field) => field !== item.color),
  ].filter((part) => part !== "");
  return `style.${item.color ?? item.panel}.${flags.join(".")}`;
}

/**
 * How one item's control looks and where it sits: the message of its words, icon, kind, order,
 * priority and group.
 */
interface ItemLook {
  readonly name: MessageId;
  readonly icon: string;
  readonly kind: ControlKind;
  readonly order: number;
  readonly priority: number;
  readonly group: string;
}

/**
 * The look of the text items, by panel.
 */
const TEXT_LOOKS: Readonly<Record<"font" | "size" | "align", ItemLook>> = Object.freeze({
  font: {
    name: "bar.font",
    icon: "type",
    kind: "menu",
    order: SECTION_ORDER.font,
    priority: 13,
    group: SECTION_GROUP.font,
  },
  size: {
    name: "bar.fontSize",
    icon: "type",
    kind: "menu",
    order: SECTION_ORDER.fontSize,
    priority: 14,
    group: SECTION_GROUP.font,
  },
  align: {
    name: "bar.align",
    icon: "align-left",
    kind: "menu",
    order: SECTION_ORDER.align,
    priority: 15,
    group: SECTION_GROUP.text,
  },
});

/**
 * The words, icon, place and priority of each item's control, by what it sets.
 */
function lookOf(item: StyleItem): ItemLook {
  const panel: StylePanel = item.panel;
  if (panel === "font" || panel === "size" || panel === "align") return TEXT_LOOKS[panel];
  const appearance: Pick<ItemLook, "kind" | "group"> = {
    kind: "popover",
    group: SECTION_GROUP.appearance,
  };
  if (panel === "stroke") {
    const order = SECTION_ORDER.border;
    return { ...appearance, name: "bar.border", icon: "circle", order, priority: 25 };
  }
  if (panel === "corners") {
    const order = SECTION_ORDER.corners;
    return { ...appearance, name: "bar.corners", icon: "square", order, priority: 8 };
  }
  if (item.color === "textColor") {
    const order = SECTION_ORDER.textColor;
    return { ...appearance, name: "bar.textColor", icon: "type", order, priority: 20 };
  }
  const name = item.swatch ? "bar.color" : "bar.fill";
  return { ...appearance, name, icon: "palette", order: SECTION_ORDER.fill, priority: 30 };
}

/**
 * The control and section for one item, whose state is the item's main value across the
 * selection: its color, typeface, size or alignment across.
 */
function sectionOf(item: StyleItem): ToolbarSection {
  const look = lookOf(item);
  const main = item.color ?? item.fields[0] ?? null;
  const state = (selection: SelectionView): ControlState =>
    main === null ? undefined : selectionValue(selection.blocks, main);
  return Object.freeze({
    id: styleSectionId(item),
    order: look.order,
    priority: look.priority,
    group: look.group,
    mode: "block",
    controls: Object.freeze([
      worded<ToolbarControl>(look.name, {
        id: "style",
        kind: look.kind,
        icon: look.icon,
        action: Object.freeze({ style: item }),
        state,
        enabled: () => true,
      }),
    ]),
  });
}

/**
 * The sections made so far, by id: two kinds that declare an item alike share one section.
 */
const MADE = new Map<string, ToolbarSection>();

/**
 * The section for an item, the one made before for an item of the same id.
 */
function sharedSection(item: StyleItem): ToolbarSection {
  const id = styleSectionId(item);
  const made = MADE.get(id) ?? sectionOf(item);
  MADE.set(id, made);
  return made;
}

/**
 * The style sections a kind offers, from its declaration, left to right as the bar draws them.
 */
export function styleSections(style: StyleDeclarations): readonly ToolbarSection[] {
  const items = [
    textItem(style, "font", ["fontFamily"]),
    textItem(style, "size", ["fontSize"]),
    textItem(style, "align", ["textAlign", "verticalAlign"]),
    colorItem(style, "textColor", "textOpacity", "color"),
    colorItem(style, "border", "borderOpacity", "stroke", ["borderStyle", "borderWidth"]),
    cornersItem(style),
    colorItem(style, "fill", "fillOpacity", "color"),
  ].filter((item) => item !== null);
  return Object.freeze(items.map(sharedSection));
}

/**
 * A row that sets one field to one value on every selected block, as one change.
 */
function setRow(
  ids: readonly string[],
  field: StyleField,
  value: string | number,
  label: string,
  checked: boolean,
): MenuRow {
  return {
    id: `${field}.${value}`,
    label,
    ...(checked ? { checked: true } : {}),
    does: { command: "board.block.style", input: { ids, patch: { [field]: value } } },
  };
}

/**
 * The choices a field offers as a menu: a border's styles, the typefaces, the sizes (Auto first
 * where the item takes it) or the alignments.
 */
export function fieldChoices(item: StyleItem, field: StyleField): readonly (string | number)[] {
  switch (field) {
    case "borderStyle":
      return BORDER_STYLES;
    case "fontFamily":
      return FONT_FAMILIES;
    case "fontSize":
      return item.autoSize ? ["auto", ...FONT_SIZE_STEPS] : FONT_SIZE_STEPS;
    case "textAlign":
      return TEXT_ALIGNS;
    case "verticalAlign":
      return VERTICAL_ALIGNS;
    case "cornerRadius":
      return CORNER_STEPS;
    default:
      return [];
  }
}

/**
 * The words for one choice of a field.
 */
export function choiceWords(value: string | number): string {
  if (typeof value === "number") return `${value}`;
  // A typeface is named as the list names it (ADR-0252); a look-alike or prototype name is none.
  if (isFontFamily(value)) return fontEntry(value).label;
  // One message holds the words of every choice that is one of a few; any other is as it is.
  return translate("bar.choice", { word: value });
}

/**
 * The fields an item's rows set when it folds into More: its color's palette for a color item,
 * else its choices.
 */
function foldedFields(item: StyleItem): readonly StyleField[] {
  if (item.panel === "stroke") return item.fields.filter((field) => field === "borderStyle");
  return item.fields;
}

/**
 * A style item as rows of the More menu, for when the toolbar has no room for its control: each
 * color of its palette (No color first where it takes none), a border's styles, the typefaces,
 * the sizes or the alignments, each row one `board.block.style` for the whole selection.
 */
export function styleRows(item: StyleItem, blocks: readonly SceneBlock[]): MenuRow[] {
  const ids = blocks.map((block) => block.id);
  if (item.color !== null && item.panel === "color") {
    const now = selectionValue(blocks, item.color);
    const values = [...(item.allowNone ? ["none"] : []), ...paletteNames(item.palette)];
    return values.map((value) =>
      setRow(ids, item.color ?? "fill", value, swatchLabel(value), now === value)
    );
  }
  return foldedFields(item).flatMap((field) => {
    const now = selectionValue(blocks, field);
    const choices = [...fieldChoices(item, field), ...extraChoices(field, blocks)];
    return choices.map((value) => setRow(ids, field, value, choiceWords(value), now === value));
  });
}

/**
 * The choices of a field beyond the ones every kind shares, which every selected block's kind
 * declares (#558): a border's sweeps of colors, for a selection of kinds that take them.
 */
export function extraChoices(
  field: StyleField,
  blocks: readonly SceneBlock[],
): readonly string[] {
  if (field !== "borderStyle") return [];
  const own = new Set<string>(BORDER_STYLES);
  const definitions = blocks.map((block) => blockDefinition(block.kind));
  return BLOCK_BORDER_STYLES.filter((choice) =>
    !own.has(choice) && definitions.length > 0 && definitions.every((definition) => {
      const declared = definition === undefined
        ? undefined
        : declarationOf(definition.style, field);
      return declared?.type === "choice" && declared.choices.includes(choice);
    })
  );
}
