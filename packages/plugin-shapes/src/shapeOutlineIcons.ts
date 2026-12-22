/**
 * @module
 * Each outline's icon, drawn from the model's own shape geometry (ADR-0082) so the toolbar's shape
 * type, its menu and the Shapes flyout show the outline a shape is drawn as, never a near icon. An
 * outline is stroked by hand: every edge becomes a thin band, and every sharp corner a small
 * octagon, all wound the same way so the kit's icon fills them as one line. The drawings are
 * registered with the kit as `ms:shape_<outline>` (Material's `0 -960 960 960` box), once, when
 * this module loads.
 *
 * ```mermaid
 * flowchart LR
 *   OUTLINE["shapeOutline: polygon and inner lines"] --> BANDS["A band per edge, an octagon per corner"]
 *   BANDS --> PATH["Path data in Material's box"]
 *   PATH -->|"Nui.Icon.register"| ICON["ms:shape_rectangle, …"]
 * ```
 */
import {
  type GeometryPoint,
  SHAPE_TYPES,
  shapeOutline,
  type ShapeType,
} from "@notorious/model/blocks";
import { ICON_LINE } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import { piece, stroke } from "@notorious/app/plugin";

/**
 * The icon's box: Material's, 960 across.
 */
const BOX = 960;

/**
 * The line's width in the box: the set's one line, 1.5 pixels at the icon's 24 (ADR-0473).
 */
export { ICON_LINE };

/**
 * Each outline's proportions in its icon, as the reference whiteboard's flyout draws them: wide for
 * the boxes, the arrows and the flowchart shapes (so a decision is not a rhombus), tall for a can
 * and the braces, square for the rest.
 */
const WIDE: ReadonlySet<ShapeType> = new Set<ShapeType>([
  "rectangle",
  "round_rectangle",
  "parallelogram",
  "trapezoid",
  "wedge_round_rectangle_callout",
  "flow_chart_predefined_process",
  "cloud",
  "right_arrow",
  "left_arrow",
  "left_right_arrow",
  "flow_chart_process",
  "flow_chart_decision",
  "flow_chart_terminator",
  "flow_chart_document",
  "flow_chart_input_output",
  "flow_chart_manual_input",
  "flow_chart_preparation",
  "flow_chart_delay",
  "flow_chart_display",
  "flow_chart_magnetic_drum",
  "flow_chart_manual_operation",
  "flow_chart_multidocument",
  "flow_chart_predefined_process_2",
  "flow_chart_online_storage",
  "uml_use_case",
  "uml_component",
  "uml_package",
  "uml_state",
  "network_router",
  "network_switch",
  "network_firewall",
  "network_laptop",
  "bpmn_task",
  "bpmn_subprocess",
  "bpmn_pool",
  "bpmn_lane",
  "wireframe_browser",
  "wireframe_tablet",
  "wireframe_button",
  "wireframe_text_input",
  "wireframe_checkbox",
  "wireframe_radio",
  "wireframe_toggle",
  "wireframe_dropdown",
  "wireframe_image",
  "wireframe_nav_bar",
  "bpmn_task_user",
  "bpmn_task_service",
  "bpmn_task_script",
  "bpmn_task_manual",
  "bpmn_task_send",
  "bpmn_task_receive",
  "bpmn_task_business_rule",
  "bpmn_task_loop",
  "bpmn_task_multi_instance_parallel",
  "bpmn_task_multi_instance_sequential",
  "bpmn_task_compensation",
  "bpmn_call_activity",
  "bpmn_transaction",
]);

/**
 * The tall outlines.
 */
const TALL: ReadonlySet<ShapeType> = new Set<ShapeType>([
  "can",
  "left_brace",
  "right_brace",
  "flow_chart_magnetic_disk",
  "flow_chart_note_curly_left",
  "flow_chart_note_curly_right",
  "flow_chart_note_square",
  "uml_actor",
  "uml_lifeline",
  "network_server",
  "network_database",
  "network_phone",
  "network_user",
  "bpmn_data_object",
  "bpmn_data_store",
  "wireframe_phone",
  "bpmn_data_input",
  "bpmn_data_output",
]);

/**
 * The outline's size in the box.
 */
function iconSize(shape: ShapeType): { readonly w: number; readonly h: number } {
  if (WIDE.has(shape)) return { w: 760, h: 540 };
  if (TALL.has(shape)) return { w: 540, h: 760 };
  return { w: 680, h: 680 };
}

/**
 * Moves points from an outline's own box into the icon's place in Material's box.
 */
function placed(
  points: readonly GeometryPoint[],
  left: number,
  top: number,
): readonly GeometryPoint[] {
  return points.map((each) => ({ x: left + each.x, y: top + each.y - BOX }));
}

/**
 * An outline's icon: its line drawn `ICON_LINE` wide, and filled for the icon's filled form.
 */
export function outlineDrawing(shape: ShapeType): { readonly d: string; readonly filled: string } {
  const { w, h } = iconSize(shape);
  const outline = shapeOutline(shape, w, h, shape === "round_rectangle" ? 120 : 0);
  const left = (BOX - w) / 2;
  const top = (BOX - h) / 2;
  const half = ICON_LINE / 2;
  const edge = placed(outline.polygon, left, top);
  const lines = [
    ...stroke(edge, outline.closed, half),
    ...outline.details.flatMap((line) => stroke(placed(line, left, top), false, half)),
  ];
  const drawn = lines.join("");
  return { d: drawn, filled: outline.closed ? `${piece(edge)}${drawn}` : drawn };
}

/**
 * The kit icon name an outline is drawn as.
 */
export function outlineIcon(shape: ShapeType): string {
  return `ms:shape_${shape}`;
}

/**
 * Registers every outline's icon with the kit; the kit keeps the first drawing for a name, so a
 * second call adds nothing.
 */
export function registerOutlineIcons(): number {
  const drawings: Record<string, { d: string; filled: string }> = {};
  for (const shape of SHAPE_TYPES) drawings[`shape_${shape}`] = { ...outlineDrawing(shape) };
  return Nui.Icon.register(drawings);
}

registerOutlineIcons();
