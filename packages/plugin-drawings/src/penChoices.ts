/**
 * @module
 * The pen's choices (#167, ADR-0106): the Pen flyout on the tool rail, as the reference
 * whiteboard's, with the pen (P) and the highlighter (Shift+P). Each choice is a tool's name, the
 * id the rail remembers as the slot's last choice, so P picks the pen with it again. A line the pen
 * draws takes the choice's style: the chosen preset of its tool (#1100), which starts as the pen in
 * the theme's ink, 4 units wide, and the highlighter in yellow, 16 units wide and drawn at 35
 * percent. The eraser (E, #201) is a tool of its own in the same flyout, erasing whole drawings or,
 * with precision, only the parts it passes over, and so is the lasso (#169), which selects what a
 * loop drawn around it holds whole. The lasso is Shift+L (#1899), the reference whiteboard's key
 * for it (L alone is the Line); it is also picked from the flyout, or by `app.tool.set` with
 * `lasso`. The eraser's and the lasso's ids are the app's (`eraserChoices.ts`), which the board's
 * controller reads; the flyout that offers them beside the pen is the drawings plugin's (ADR-0390).
 */
import { ERASER, LASSO, PRECISE_ERASER, type ToolVariant } from "@notorious/app/plugin";
import { worded } from "./drawingsWords.ts";

/**
 * The Pen flyout's choices: the pen, then the highlighter on Shift+P, the erasers, and the lasso.
 */
export const PEN_CHOICES: readonly ToolVariant[] = Object.freeze([
  worded<ToolVariant>("tool.stroke.pen", { id: "pen", icon: "pen-line" }),
  worded<ToolVariant>("tool.stroke.highlighter", {
    id: "highlighter",
    icon: "highlighter",
    key: "Shift+P",
  }),
  // The eraser is a tool of its own (#201): it removes whole drawings, or with precision only
  // the parts it passes over.
  worded<ToolVariant>("tool.stroke.eraser", {
    id: ERASER,
    icon: "eraser",
    key: "E",
    tool: "erase",
  }),
  worded<ToolVariant>("tool.stroke.preciseEraser", {
    id: PRECISE_ERASER,
    icon: "eraser-part",
    tool: "erase",
  }),
  // The lasso selects rather than draws (#169); it sits with the pen tools, as in the reference
  // whiteboard.
  worded<ToolVariant>("tool.stroke.lasso", {
    id: LASSO,
    icon: "lasso",
    key: "Shift+L",
    tool: "lasso",
  }),
]);
