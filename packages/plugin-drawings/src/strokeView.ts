/**
 * @module
 * The drawing's view (#167, ADR-0106): its card fills the line's outline as SVG, the same polygon
 * the canvas fills below 35%. It has no text to edit, so a double click and Enter do nothing. Its
 * add tool is the rail's Pen slot (P), whose flyout picks the pen or the highlighter (Shift+P);
 * a press draws a line freehand until the release, every press one drawing, and the tool stays
 * the pen until another is picked, as in the reference whiteboard. Its toolbar is its tool (the pen
 * or the highlighter), its ink and width, its opacity, then Group and Lock, or Unlock alone on a
 * drawing locked in place; its menu's own rows are Turn into shape, while its line is clearly a
 * shape or a line, and the flips (#1899). The drawings plugin hands it to the
 * page with the stroke's drawing (`drawingsPage.ts`, ADR-0390).
 */
import { recognizeStroke, strokePointsInBox, strokePointsOf } from "@notorious/model/blocks";
import {
  type AddTool,
  type BlockContext,
  type BlockKindView,
  GROUP_SECTION,
  keptRows,
  type KindInstance,
  LOCK_SECTION,
  type MenuRow,
  penStyleFor,
  plainInstance,
  type SceneBlock,
  styleSections,
  UNLOCK_SECTION,
} from "@notorious/app/plugin";
import { translate, worded } from "./drawingsWords.ts";
import { StrokeCard } from "./strokeCard.tsx";
import { STROKE } from "./strokeDefinition.ts";
import { PEN_CHOICES } from "./penChoices.ts";
import { OPACITY_SECTION, TOOL_SECTION } from "./strokeToolbar.ts";

/**
 * The priority of the drawing's ink and width, above Tool, Opacity and the shared cells, so the
 * bar keeps the reference whiteboard's ink, Lock and More and folds the rest into More first
 * (parity, 20 November 2026).
 */
const INK_PRIORITY = 70;

/**
 * The drawing's toolbar: its style from its declaration, run through `board.block.style`, then
 * Lock, or Unlock alone on a drawing locked in place. Tool and Opacity fold into More at the bar's
 * width, each still a command.
 */
const STROKE_TOOLBAR = Object.freeze([
  TOOL_SECTION,
  ...styleSections(STROKE.style).map((section) =>
    Object.freeze({ ...section, priority: INK_PRIORITY })
  ),
  OPACITY_SECTION,
  GROUP_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * A drawing's points in board units as the flat x, y and pressure list `board.stroke.recognize`
 * reads: its points placed in its box, from the box's corner.
 */
export function boardPoints(block: SceneBlock): number[] {
  return strokePointsInBox({ ...block, points: block.points ?? [] }).flatMap((point) => [
    block.x + point.x,
    block.y + point.y,
    point.pressure,
  ]);
}

/**
 * The Turn into shape row for one selected drawing, or none: offered only for a drawing that is
 * not turned and whose line recognition reads as a shape, a line or a scribble (rule N2: a row
 * that cannot apply is left out). It runs `board.stroke.recognize` on the drawing's points,
 * replacing the drawing in the same change, so one undo step brings it back.
 */
export function turnIntoShapeRows(blocks: readonly SceneBlock[]): readonly MenuRow[] {
  const [only, ...others] = blocks;
  if (only === undefined || others.length > 0) return [];
  if (only.rotation !== undefined && only.rotation !== 0) return [];
  const points = boardPoints(only);
  if (recognizeStroke(strokePointsOf(points)).type === "none") return [];
  return [worded<MenuRow>("stroke.turnIntoShape", {
    id: "turn-into-shape",
    icon: "square",
    does: { command: "board.stroke.recognize", input: { points, replaces: only.id } },
  })];
}

/**
 * The drawing's instance: its menu's rows read again each time the selected drawings change, and
 * its toolbar fixed.
 */
function strokeInstance(context: BlockContext<"stroke">): KindInstance {
  const kept = keptRows(() => turnIntoShapeRows(context.blocks()));
  return { ...plainInstance([], STROKE_TOOLBAR), changed: kept.renew, menuRows: kept.rows };
}

/**
 * What a screen reader hears after a drawing's name (#1888): how many points it was drawn through,
 * from its points (x, y and pressure for each); empty for a drawing with none.
 */
export function strokeAccessibleSummary(block: SceneBlock): string {
  const count = Math.floor((block.points?.length ?? 0) / 3);
  return count < 1 ? "" : translate("stroke.mirrorPoints", { count });
}

/**
 * The drawing's view.
 */
export const STROKE_VIEW: BlockKindView<"stroke"> = Object.freeze({
  kind: "stroke",
  definition: STROKE,
  tool: worded<AddTool>("pen.name", {
    get description() {
      return translate("pen.toolDescription");
    },
    key: "P",
    named: true,
    railPlace: 5,
    icon: "pen-line",
    variants: PEN_CHOICES,
    // The flyout is a kit ToolFlyout beside the slot, filled with the pen's choices: the kit rail's
    // own "pen" flyout belongs to a tool of the id "pen", and this slot's id is "stroke", so the
    // kit would draw nothing for it.
    // The last row turns the device's Smart drawing on or off (#168).
    get smart() {
      return translate("pen.smart");
    },
    presets: true,
    addStyle: penStyleFor,
  }),
  card: Object.freeze({ Body: StrokeCard, offsetTop: 0, measuresHeight: false }),
  editing: null,
  opens: null,
  makes: Object.freeze([]),
  toolbar: STROKE_TOOLBAR,
  // The most its bar is wide (#1794): the reference whiteboard's 245 for ink and width, Lock and
  // More, plus a little. Tool and Opacity fold into More, each still a command (#1899).
  toolbarWidth: 260,
  accessibleSummary: strokeAccessibleSummary,
  mount: (context: BlockContext<"stroke">) => strokeInstance(context),
});
