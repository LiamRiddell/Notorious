/**
 * @module
 * The sticky's view: its card is the kit's Sticky, edited inside the sticky itself at every
 * zoom. A double click or a click on it selected puts the caret where it was clicked, Enter and
 * adding one open its text with the caret at the end, and a key typed with it selected alone
 * replaces its text, as in the reference whiteboard. The stickies plugin hands it to the page with
 * the sticky's drawing (`stickiesPage.ts`, #1544).
 */
import {
  type AddTool,
  ALIGN_SECTION,
  type BlockContext,
  type BlockKindView,
  caretAt,
  type EditRequest,
  GROUP_SECTION,
  keptRows,
  type KindInstance,
  lazyEditing,
  LINK_SECTION,
  LOCK_SECTION,
  plainInstance,
  styleSections,
  SWITCH_TYPE_SECTION,
  TEXT_MARK_SECTIONS,
  textSections,
  type ToolbarSection,
  UNLOCK_SECTION,
} from "@notorious/app/plugin";
import { translate, worded } from "./stickyWords.ts";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { colorLabel, DEFAULT_STICKY_COLOR, STICKY_COLORS } from "@notorious/model/blocks";
import { STICKY } from "./stickyDefinition.ts";
import { fittedSticky } from "./stickyFittedText.ts";
import { StickyCard } from "./stickyCard.tsx";
import { stickyMenuRows, stickyShapesOf } from "./stickyMenu.ts";
import {
  STICKY_AUTHOR_SECTION,
  STICKY_FONT_STYLE_SECTION,
  STICKY_SHAPE_SECTION,
  STICKY_SIZE_SECTION,
  STICKY_TAGS_SECTION,
} from "./stickyToolbar.ts";
import {
  STICKY_CHOICES,
  stickyFlyout,
  stickyFlyoutValue,
  stickyPastedOf,
  stickySizeFor,
  stickyStyleFor,
  stickyTakes,
} from "./stickyToolChoices.ts";

/**
 * The sticky's editor, loaded on the first edit or when the board is idle (#95, ADR-0122), its
 * read-only card shown until then.
 */
const EDITOR = lazyEditing(
  "sticky",
  () => import("./stickyEditor.tsx").then((module) => module.StickyEditor),
  StickyCard,
);

/**
 * The size of a sticky's text, in board units at 100%: the kit Sticky's type.
 */
const STICKY_TEXT_SIZE = 16;

/**
 * The sticky's text with the caret at its end.
 */
const TEXT_AT_END: EditRequest = Object.freeze({ field: "text", entry: "end" });

/**
 * The sticky's running instance: its toolbar, and its kind rows (Edit, Color, Shape and Size,
 * #1891) for the selected stickies, read again when they change.
 */
function stickyInstance(context: BlockContext<"sticky">): KindInstance {
  const kept = keptRows(() => {
    const blocks = context.blocks();
    return stickyMenuRows(blocks.map((block) => block.id), stickyShapesOf(blocks));
  });
  return { ...plainInstance([], STICKY_TOOLBAR), changed: kept.renew, menuRows: kept.rows };
}

/**
 * The id of the Font dropdown the style declaration makes: a sticky has the Aa switch in its
 * place (#125).
 */
const FONT_SECTION_ID = "style.font.fontFamily";

/**
 * Where the sticky's own bar sections sit, as the reference whiteboard's bar orders them
 * (parity/rail/sticky.md): Font style beside Switch type, Size just before Fill, and Show author in
 * a group of its own after them. Only the sticky's own sections move: a section another kind
 * declares by the same id must agree with it (kindComposition.ts), so Switch type, Align, Fill and
 * Lock keep the shared bar's places. Edit and the Shape cell are gone from the bar: Enter and the
 * menu's Edit row edit, and the menu's Shape row, the flyout and the command set the shape.
 */
const BAR_PLACES: Readonly<Record<string, { readonly order: number; readonly group: string }>> =
  Object.freeze({
    "sticky.fontStyle": { order: 11, group: "shape" },
    "sticky.size": { order: 41, group: "appearance" },
    "sticky.author": { order: 43, group: "content" },
    "sticky.tags": { order: 56, group: "content" },
  });

/**
 * The sticky's bar with its own sections placed as the reference whiteboard's bar orders them, the
 * Shape and Edit cells left out.
 */
function stickyBar(sections: readonly ToolbarSection[]): readonly ToolbarSection[] {
  return Object.freeze(
    sections.flatMap((section) => {
      if (section.id === "edit" || section.id === STICKY_SHAPE_SECTION.id) return [];
      const place = Object.hasOwn(BAR_PLACES, section.id) ? BAR_PLACES[section.id] : undefined;
      return [place === undefined ? section : Object.freeze({ ...section, ...place })];
    }),
  );
}

/**
 * The sticky's toolbar: its size, S, M or L (#43), its color, a 20 pixel circle of the color now that opens its sixteen
 * colors (#214), and its typeface, size and alignment, each made from its style declaration and
 * run through `board.block.style`, bold to strikethrough over its whole text (#203), Show author (#206), then Lock,
 * or Unlock alone on a sticky locked in place (#136). While it is edited, its text sections
 * take the bar: its size, bold to strikethrough, its alignment and the link (#203).
 */
const STICKY_TOOLBAR = stickyBar([
  SWITCH_TYPE_SECTION,
  ...styleSections(STICKY.style).map((section) =>
    section.id === FONT_SECTION_ID ? STICKY_FONT_STYLE_SECTION : section
  ),
  ...TEXT_MARK_SECTIONS,
  ...textSections(STICKY),
  STICKY_SIZE_SECTION,
  STICKY_AUTHOR_SECTION,
  ALIGN_SECTION,
  GROUP_SECTION,
  STICKY_TAGS_SECTION,
  LINK_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * What a screen reader hears after a sticky's text (#1888): the name of its color, "Light yellow",
 * from its style; empty for a brand color, which has no name in the board's palette.
 */
export function stickyAccessibleSummary(block: SceneBlock): string {
  const fill = block.style.fill;
  if (fill === undefined) return colorLabel(DEFAULT_STICKY_COLOR);
  const named = STICKY_COLORS.find((name) => name === fill);
  return named === undefined ? "" : colorLabel(named);
}

/**
 * The sticky's view.
 */
export const STICKY_VIEW: BlockKindView<"sticky"> = Object.freeze({
  kind: "sticky",
  definition: STICKY,
  tool: worded<AddTool>("sticky.name", {
    get description() {
      return translate("sticky.toolDescription");
    },
    key: "N",
    railPlace: 2,
    icon: "sticky-note",
    kitFlyout: "sticky",
    // The reference whiteboard's pack: the sixteen colors and S, M and L, the pair kept as the
    // slot's choice (#150).
    variants: STICKY_CHOICES,
    flyout: stickyFlyout,
    flyoutValue: stickyFlyoutValue,
    addStyle: stickyStyleFor,
    addSize: stickySizeFor,
    // The color and size a paste's stickies and Bulk mode's take: the slot's choice (#655).
    pasted: stickyPastedOf,
    // A sticky in one of the vault's brand colors, which no fixed list holds (#1708).
    accepts: stickyTakes,
    // The reference whiteboard's Bulk mode: one sticky for each line typed (#655).
    get bulk() {
      return translate("sticky.bulk");
    },
  }),
  card: Object.freeze({ Body: StickyCard, offsetTop: 0, measuresHeight: false }),
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["title", "text"] as const),
    onEnter: TEXT_AT_END,
    onPointer: caretAt,
    textSize: () => STICKY_TEXT_SIZE,
  }),
  opens: null,
  makes: Object.freeze([]),
  toolbar: STICKY_TOOLBAR,
  // The most its bar is wide (#1794): the sticky's bar is held to 672, the reference whiteboard's measured sticky bar (fiveStars parity contextToolbar.md).
  toolbarWidth: 672,
  // A sticky keeps its size, so a type size its text would outgrow is dimmed (#217).
  fitsAtSize: (block: SceneBlock, size: number) =>
    fittedSticky({ ...block, style: { ...block.style, fontSize: size } }).fits,
  accessibleSummary: stickyAccessibleSummary,
  // Its rows name the selected stickies, so they are read again when the selection changes.
  mount: (context: BlockContext<"sticky">) => stickyInstance(context),
});
