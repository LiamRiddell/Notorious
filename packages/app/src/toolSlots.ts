/**
 * @module
 * The tool rail's slots (#145, ADR-0051), in the reference whiteboard's order: Select and Hand in
 * one slot, then each kind's add tool from its view at the place its view gives, the line, and the
 * rest as their kinds arrive (Text, Shapes, Pen, Table, Mind map, Image, Link, Comment). A kind
 * registers its own slot through its view's `tool`, so this file names no kind. Each slot says what
 * it looks like for the tool in use, what a press runs (a registered command), the keys that pick
 * it, and the choices its flyout offers. A press on the Select slot while Select is in use switches
 * to Hand and back, as in the reference whiteboard.
 */
import type { Tool } from "@notorious/canvas";
import type { ThemeName } from "@notorious/ui";
import type { NuiFlyoutSection } from "@notorious/ui/kit";
import type { KeyBinding, NamedBinding } from "@notorious/commands";
import { onViewsJoined, viewsInOrder } from "./blocks/registry.ts";
import { translate } from "./language.ts";
import { LINE_PRESETS } from "./linePresets.ts";
import { foldLinesIntoShapes } from "./shapesAndLines.ts";
import type {
  AddTool,
  BlockKindView,
  FlyoutBrandColor,
  MakeRow,
  ToolGroup,
  ToolVariant,
} from "./blocks/shared/contract.ts";

/**
 * The command every slot runs.
 */
export const TOOL_COMMAND = "app.tool.set";

/**
 * A registered command with its input, as a slot runs it.
 */
export interface PageCall {
  readonly command: string;
  readonly input: unknown;
}

/**
 * How a slot looks: its icon, its name and the key shown in its tooltip.
 */
export interface SlotFace {
  readonly icon: string;
  readonly label: string;
  readonly key?: string;
  /**
   * The color its glyph is filled in, as CSS (a sticky's chosen color, #150); none when left out.
   */
  readonly tint?: string;
}

/**
 * One slot on the rail.
 */
export interface RailSlot {
  /**
   * Which slot it is, the same across releases, since its last flyout choice is kept.
   */
  readonly id: string;
  /**
   * Its place on the rail in the reference whiteboard's order: 1 Select and Hand, 6 Line, and each
   * kind's from its view (`AddTool.railPlace`).
   */
  readonly place: number;
  /**
   * The tools that light the slot as the one in use.
   */
  readonly tools: readonly Tool[];
  /**
   * The keys that pick its tools, each running `app.tool.set` with its tool.
   */
  readonly keys: readonly KeyBinding[];
  /**
   * The choices its flyout offers; none for a slot with no flyout.
   */
  readonly variants: readonly ToolVariant[];
  /**
   * The name of its flyout's row that opens its library (#131), when its choices name categories.
   */
  readonly library?: string | undefined;
  /**
   * The name of its flyout's last row that opens Bulk mode (#655), one sticky a line.
   */
  readonly bulk?: string | undefined;
  /**
   * The name of its flyout's row that turns Smart drawing on or off (#168), the pen's.
   */
  readonly smart?: string | undefined;
  readonly presets?: boolean | undefined;
  /**
   * The kit ToolRail's own flyout its choices fill, when the kit's rail draws one beside it
   * (ADR-0076); without it the slot's flyout is a kit ToolFlyout beside its button.
   */
  readonly kitFlyout?: AddTool["kitFlyout"];
  /**
   * Whether the slot also holds the line tool's presets (Shapes and lines, fiveStars 02).
   */
  readonly holdsLines?: boolean;
  /**
   * The More tools panel's group the slot is listed under; Essentials when absent (fiveStars 07).
   */
  readonly group?: ToolGroup;
  /**
   * One line saying what the slot's tool makes, read in the language shown (fiveStars 07).
   */
  readonly description?: string | undefined;
  /**
   * How it looks with `active` in use and `variant` its last flyout choice.
   */
  face(active: Tool, variant?: string): SlotFace;
  /**
   * What a press on it runs with `active` in use, or null for a slot whose press only opens its
   * flyout (More blocks).
   */
  press(active: Tool): PageCall | null;
  /**
   * What choosing `variant` in its flyout runs, for a slot whose choices each run a command of
   * their own (More blocks); without it a choice runs the slot's press.
   */
  pick?(variant: string): PageCall | null;
  /**
   * Its flyout's sections and current item for its last choice, in the theme shown, when its kind
   * draws its own (a sticky's colors and sizes, #150).
   */
  flyout?(variant: string | undefined, theme: ThemeName, brand?: readonly FlyoutBrandColor[]): {
    readonly sections: NuiFlyoutSection[];
    readonly value: string;
  };
  /**
   * Whether it takes `variant` as a choice although `variants` does not list it (a sticky in a
   * brand color, #1708).
   */
  accepts?(variant: string): boolean;
}

/**
 * A call that picks a tool.
 */
function pick(tool: Tool): PageCall {
  return { command: TOOL_COMMAND, input: { tool } };
}

/**
 * Select and Hand share the first slot: its icon shows the one in use, and a press on it while
 * Select is in use switches to Hand, and back.
 */
export const SELECT_SLOT: RailSlot = Object.freeze({
  id: "select",
  get description() {
    return translate("slot.select.description");
  },
  place: 1,
  tools: Object.freeze(["select", "hand"] as const),
  keys: Object.freeze(
    [
      { keys: "V", when: "board", input: { tool: "select" } },
      { keys: "H", when: "board", input: { tool: "hand" } },
    ] as const,
  ),
  variants: Object.freeze([]),
  face: (active: Tool) =>
    active === "hand"
      ? { icon: "hand", label: translate("slot.hand"), key: "H" }
      : { icon: "mouse-pointer-2", label: translate("slot.select"), key: "V" },
  press: (active: Tool) => pick(active === "select" ? "hand" : "select"),
});

/**
 * The line slot: the connector tool, a line from one block to another or anywhere (L), and its
 * flyout's presets, Line, Arrow, Elbow arrow and Divider (#73), the last one picked shown on it.
 */
export const LINE_SLOT: RailSlot = Object.freeze({
  id: "line",
  get description() {
    return translate("slot.line.description");
  },
  place: 4.5,
  tools: Object.freeze(["connect"] as const),
  // L draws a Line, straight with no heads, as the reference whiteboard's L does (parity_15).
  keys: Object.freeze(
    [{ keys: "L", when: "board", input: { tool: "connect", variant: "line" } }] as const,
  ),
  variants: LINE_PRESETS,
  face: (_active: Tool, chosen?: string) => {
    const preset = LINE_PRESETS.find((entry) => entry.id === chosen);
    return preset === undefined
      ? { icon: "arrow-up-right", label: translate("slot.line"), key: "L" }
      : { icon: preset.icon, label: preset.label, key: "L" };
  },
  press: () => pick("connect"),
  // A preset picks the line tool with it, so a line drawn takes its style.
  pick: (variant: string) => ({ command: TOOL_COMMAND, input: { tool: "connect", variant } }),
});

/**
 * The comment slot: the comment tool, a click pins a comment thread (C, #208). It sits after the
 * frame, as in the reference whiteboard (fiveStars 02), and stays in use until another tool is
 * picked.
 */
export const COMMENT_SLOT: RailSlot = Object.freeze({
  id: "comment",
  get description() {
    return translate("slot.comment.description");
  },
  place: 7,
  tools: Object.freeze(["comment"] as const),
  keys: Object.freeze([{ keys: "C", when: "board", input: { tool: "comment" } }] as const),
  variants: Object.freeze([]),
  face: () => ({ icon: "message-square", label: translate("slot.comment"), key: "C" }),
  press: () => pick("comment"),
});

/**
 * How a kind's slot looks while `active` is the tool in use and `chosen` the last flyout choice.
 */
function faceOf(tool: AddTool, active: Tool, chosen: string | undefined): SlotFace {
  const variants = tool.variants ?? [];
  // A tool of a choice's own in use shows that choice (the eraser).
  const own = variants.find((entry) => entry.tool !== undefined && entry.tool === active);
  const variant = own ?? variants.find((entry) => entry.id === chosen && entry.tool === undefined);
  // A tint shows the choice in the slot's own glyph, named (a sticky's color, #150).
  if (tool.tint !== undefined) {
    const label = variant?.label ?? tool.label;
    return { icon: tool.icon, label, key: tool.key, tint: tool.tint(chosen) };
  }
  // A choice drawn as a tile (a frame preset, #86) leaves the slot its own face.
  return variant === undefined || variant.tile === true
    ? { icon: tool.icon, label: tool.label, key: tool.key }
    : {
      icon: variant.icon,
      label: tool.named === true ? tool.label : variant.label,
      key: tool.key,
    };
}

/**
 * The flyout a kind draws itself (a sticky's colors and sizes, #150), with the vault's brand
 * colors to offer first (#1708), and the unlisted choices it takes; nothing for a kind whose
 * flyout the rail makes from its choices.
 */
function ownFlyout(tool: AddTool): Pick<RailSlot, "flyout" | "accepts"> {
  return {
    ...(tool.flyout === undefined ? {} : {
      flyout: (
        variant: string | undefined,
        theme: ThemeName,
        brand?: readonly FlyoutBrandColor[],
      ) => ({
        sections: tool.flyout?.(variant, theme, brand) ?? [],
        value: tool.flyoutValue?.(variant) ?? variant ?? "",
      }),
    }),
    ...(tool.accepts === undefined
      ? {}
      : { accepts: (variant: string) => tool.accepts?.(variant) === true }),
  };
}

/**
 * A kind's slot, from its view and its add tool: the tool's key and flyout choices, each choice
 * with a key of its own picking the tool with that choice (a shape's R and O, #63).
 */
export function kindSlot(view: BlockKindView, tool: AddTool): RailSlot {
  const variants = tool.variants ?? [];
  const when = tool.keyWhen ?? "board";
  // A choice with a tool of its own (the eraser, #201) picks that tool rather than the kind's.
  const toolOf = (variant: ToolVariant): Tool => variant.tool ?? view.kind;
  const choiceKeys = variants.flatMap((variant) =>
    variant.key === undefined
      ? []
      : [{ keys: variant.key, when, input: { tool: toolOf(variant), variant: variant.id } }]
  );
  const ownTools = [...new Set(variants.flatMap((variant) => variant.tool ?? []))];
  const slot = {
    id: view.kind,
    place: tool.railPlace,
    tools: Object.freeze([view.kind, ...ownTools]),
    keys: Object.freeze([{ keys: tool.key, when, input: { tool: view.kind } }, ...choiceKeys]),
    variants,
    // The words of the rows its flyout ends with are read from the tool each time they are asked
    // for, since the tool says them in the language shown then and this slot is made once, when
    // the module loads. A slot with none reads undefined.
    get library() {
      return variants.some((variant) => variant.category !== undefined)
        ? tool.library ?? translate("slot.more")
        : undefined;
    },
    get bulk() {
      return tool.bulk;
    },
    get smart() {
      return tool.smart;
    },
    get presets() {
      return tool.presets;
    },
    ...(tool.kitFlyout === undefined ? {} : { kitFlyout: tool.kitFlyout }),
    ...(tool.holdsLines === true ? { holdsLines: true } : {}),
    ...(tool.group === undefined ? {} : { group: tool.group }),
    get description() {
      return tool.description;
    },
    face: (active: Tool, chosen?: string) => faceOf(tool, active, chosen),
    ...ownFlyout(tool),
    press: () => pick(view.kind),
    // A choice picks the tool with it, so the add tool knows it (a shape's outline, #63).
    ...(variants.length === 0 ? {} : {
      pick: (variant: string) => {
        const choice = variants.find((entry) => entry.id === variant);
        const picked = choice === undefined ? view.kind : toolOf(choice);
        return { command: TOOL_COMMAND, input: { tool: picked, variant } };
      },
    }),
  };
  return Object.freeze(slot);
}

/**
 * Where More blocks sits: last, after every kind's slot and the line.
 */
export const MORE_PLACE = 99;

/**
 * The More blocks slot: a press opens its flyout, which holds the ways to make the kinds that
 * have no slot of their own (a board link's New sub board and Link a board, ADR-0072), each
 * running its command with no point, so the block goes in the middle of the view. None when no
 * kind offers one.
 */
export function moreSlot(views: readonly BlockKindView[]): RailSlot | null {
  const rows: readonly MakeRow[] = views.flatMap((view) => view.makes);
  if (rows.length === 0) return null;
  const byId = new Map(rows.map((row) => [row.id, row]));
  return Object.freeze({
    id: "more",
    place: MORE_PLACE,
    tools: Object.freeze([]),
    keys: Object.freeze([]),
    // Each label is read from the row when asked for, since the rows say it in the language shown.
    variants: Object.freeze(rows.map((row) => ({
      id: row.id,
      icon: row.icon,
      get label() {
        return row.label;
      },
    }))),
    face: () => ({ icon: "square-plus", label: translate("slot.moreBlocks") }),
    press: () => null,
    pick: (variant: string) => {
      const row = byId.get(variant);
      return row === undefined ? null : { command: row.command, input: {} };
    },
  });
}

/**
 * Where a slot goes on the rail: its place, or after every other for a place that is not a
 * finite number.
 */
function railPlace(slot: RailSlot): number {
  return Number.isFinite(slot.place) ? slot.place : Number.MAX_SAFE_INTEGER;
}

/**
 * The rail's slots for the kinds' views, in the reference whiteboard's order: Select, the kinds and
 * the line by their places, and two slots with the same place in the kinds' order.
 */
export function railSlots(views: readonly BlockKindView[] = viewsInOrder()): readonly RailSlot[] {
  // A kind with no add tool of its own (a board link) has no slot.
  const kinds = views.flatMap((view) => view.tool === null ? [] : [kindSlot(view, view.tool)]);
  const more = moreSlot(views);
  // The line's presets join the Shapes slot, as the reference whiteboard's Shapes and lines
  // (fiveStars 02).
  const slots = foldLinesIntoShapes([
    SELECT_SLOT,
    ...kinds,
    LINE_SLOT,
    COMMENT_SLOT,
    ...(more === null ? [] : [more]),
  ], LINE_SLOT);
  // A stable sort keeps the kinds' own order among those the order does not name.
  return Object.freeze(
    slots.map((slot, index) => ({ slot, index }))
      .sort((left, right) =>
        railPlace(left.slot) - railPlace(right.slot) || left.index - right.index
      )
      .map((entry) => entry.slot),
  );
}

/**
 * The rail's slots for the app's kinds. It is made again when a plugin package's view joins, as
 * the page is composed and before the first draw (ADR-0364 addendum), and every importer reads the
 * slots of the latest, since a module's binding is live.
 */
export let RAIL_SLOTS: readonly RailSlot[] = railSlots();

onViewsJoined(() => {
  RAIL_SLOTS = railSlots();
});

/**
 * Every slot's keys, as the key map takes them.
 */
export function slotBindings(slots: readonly RailSlot[]): NamedBinding[] {
  return slots.flatMap((slot) => slot.keys.map((binding) => ({ command: TOOL_COMMAND, binding })));
}

/**
 * The slot a tool lights, or undefined.
 */
export function slotOf(slots: readonly RailSlot[], tool: Tool): RailSlot | undefined {
  return slots.find((slot) => slot.tools.includes(tool));
}
