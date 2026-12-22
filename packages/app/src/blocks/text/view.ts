/**
 * @module
 * The text block's view (#171, ADR-0079): its card is the kit's TextBlock, edited where it sits
 * at every zoom. The T tool adds one where the board is clicked, its caret where the click was,
 * or at the width a drag draws; a double click or a click on it selected puts the caret where
 * it was clicked, Enter and adding one open its text with the caret at the end, and a key typed
 * with it selected alone replaces its text, as in the reference whiteboard. Its toolbar is its
 * typeface, size, alignment and color.
 */
import { resolveStyle, TEXT, TEXT_INSET } from "@notorious/model/blocks";
import type { AddTool, BlockKindView, EditRequest, SceneBlock } from "../shared/contract.ts";
import { caretAt } from "../shared/fieldBehaviors.ts";
import { translate, worded } from "../shared/worded.ts";
import { editRow, keptRows, plainInstance } from "../shared/plainInstance.ts";
import { styleSections } from "../shared/styleSections.ts";
import {
  TEXT_HIGHLIGHT_SECTION,
  TEXT_LIST_SECTION,
  TEXT_MARK_SECTIONS,
  textSections,
} from "../shared/textSections.ts";
import {
  ALIGN_SECTION,
  GROUP_SECTION,
  LINK_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
} from "../shared/sections.ts";
import { SWITCH_TYPE_SECTION } from "../shared/switchType.ts";
import { TextCard } from "./card.tsx";
import { lazyEditing } from "../shared/lazyEditor.tsx";
import { autoWidth } from "./look.ts";
import { AUTO_WIDTH_SECTION, autoWidthRow } from "./widthToggle.ts";
import type { BlockContext, KindInstance } from "../shared/contract.ts";

/**
 * The text block's editor, loaded on the first edit or when the board is idle (#95, ADR-0122), its
 * read-only card shown until then.
 */
const EDITOR = lazyEditing(
  "textBlock",
  () => import("./inlineEditor.tsx").then((module) => module.TextEditor),
  TextCard,
);

/**
 * The text with the caret at its end.
 */
const TEXT_AT_END: EditRequest = Object.freeze({ field: "text", entry: "end" });

/**
 * The text block's toolbar: its typeface, size, alignment and color, each made from its style
 * declaration and run through `board.block.style`, bold to strikethrough (#203) and the
 * highlight (#211) over its whole text, then Lock, or Unlock alone on a text block locked in
 * place (#136). While it is edited, its text sections take the bar: its size, bold to
 * strikethrough, its alignment, its lists, the link (#203), the text color and the highlight
 * (#211).
 */
const TEXT_TOOLBAR = Object.freeze([
  SWITCH_TYPE_SECTION,
  ...styleSections(TEXT.style),
  ...TEXT_MARK_SECTIONS,
  TEXT_LIST_SECTION,
  TEXT_HIGHLIGHT_SECTION,
  ...textSections(TEXT),
  AUTO_WIDTH_SECTION,
  ALIGN_SECTION,
  GROUP_SECTION,
  LINK_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * A text block's type size in board units, to zoom in when it would be too small to read.
 */
function textSize(block: SceneBlock): number {
  const size = resolveStyle(TEXT, block.style).fontSize;
  return typeof size === "number" ? size : 24;
}

/**
 * The text block's instance: its rows, Edit and Auto width (checked while every selected block
 * follows its text), made again as the selection changes, and its toolbar fixed.
 */
function textInstance(context: BlockContext<"textBlock">): KindInstance {
  const read = () => [editRow({ edit: TEXT_AT_END }), ...autoWidthRow(context.blocks())];
  const kept = keptRows(
    read,
    (first, second) =>
      first.length === second.length &&
      first.every((row, at) => row.id === second[at]?.id && row.checked === second[at]?.checked),
  );
  return { ...plainInstance([], TEXT_TOOLBAR), changed: kept.renew, menuRows: kept.rows };
}

/**
 * The text block's view.
 */
export const TEXT_VIEW: BlockKindView<"textBlock"> = Object.freeze({
  kind: "textBlock",
  definition: TEXT,
  tool: worded<AddTool>("text.name", {
    get description() {
      return translate("text.toolDescription");
    },
    key: "T",
    railPlace: 3,
    icon: "type",
    // The point clicked is where the caret's top left goes, just inside the box.
    origin: Object.freeze({ x: TEXT_INSET.x, y: TEXT_INSET.y }),
    drawnStyle: Object.freeze({ widthMode: "fixed" }),
  }),
  card: Object.freeze({ Body: TextCard, offsetTop: 0, measuresHeight: true, autoWidth }),
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["text"] as const),
    onEnter: TEXT_AT_END,
    onPointer: caretAt,
    textSize,
    sizesToText: true,
    removesWhenEmpty: true,
  }),
  opens: null,
  makes: Object.freeze([]),
  toolbar: TEXT_TOOLBAR,
  // The most its bar is wide (#1794): the reference whiteboard's text bar is 774; 10% more is 851.
  toolbarWidth: 851,
  mount: (context: BlockContext<"textBlock">) => textInstance(context),
});
