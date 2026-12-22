/**
 * @module
 * The rest of BPMN's common set (#1251, ADR-0241), built on the basics of bpmnOutlines.ts:
 * start, intermediate and end events with their triggers, the seven task types, activities with a
 * loop, many instances or compensation marked, a call activity and a transaction, the event-based
 * and complex gateways, and a data input and output. Each is the basic symbol's polygon with its
 * glyph (bpmnGlyphs.ts) among the lines drawn inside it, so it is found, hit, joined and exported
 * as the basic one is. An end event throws, so its trigger is drawn solid.
 *
 * ```mermaid
 * flowchart LR
 *   NAME["bpmn_* name, width, height"] --> TABLE{"Listed here?"}
 *   TABLE -->|"event"| EVENT["Circle and rings, trigger in the middle"]
 *   TABLE -->|"task"| TASK["Task, type in the corner or marker at the bottom"]
 *   TABLE -->|"gateway or data"| OTHER["Diamond or page, its marker"]
 *   TABLE -->|"no"| NULL["null: another library draws it"]
 * ```
 */
import type { ShapeType } from "@notorious/protocol";
import { dataObject, event, gateway, task } from "./bpmnOutlines.ts";
import {
  DATA_ARROW,
  type Glyph,
  type Marker,
  MARKER_GLYPHS,
  PENTAGON,
  placeGlyph,
  solid,
  TASK_GLYPHS,
  type TaskType,
  type Trigger,
  TRIGGER_GLYPHS,
} from "./bpmnGlyphs.ts";
import {
  arc,
  type GeometryPoint,
  type GeometryRect,
  type OutlinePoints,
  point,
  roundedRect,
  scaledBox,
} from "./outlineParts.ts";

/**
 * The rings inside each event's circle: none for a start, one for an intermediate event's double
 * line, two close ones for an end event's thick line.
 */
const RINGS = Object.freeze(
  {
    start: [],
    intermediate: [0.82],
    end: [0.92, 0.86],
  } satisfies Record<string, readonly number[]>,
);

/**
 * An event with a trigger: its circle and rings, the trigger in the middle half of the circle
 * (solid when the event throws), and its text in the band under the trigger.
 */
function triggerEvent(
  w: number,
  h: number,
  rings: readonly number[],
  glyph: Glyph,
): OutlinePoints {
  const circle = event(w, h, rings);
  return {
    ...circle,
    details: [...circle.details, ...placeGlyph(glyph, scaledBox(0.25, 0.25, 0.75, 0.75, w, h))],
    textBox: scaledBox(0.2, 0.76, 0.8, 0.9, w, h),
  };
}

/**
 * A task with its type drawn in its top left corner, a fifth of its shorter side, and its text
 * held clear of it on both sides, so it stays in the middle.
 */
function typedTask(w: number, h: number, type: TaskType): OutlinePoints {
  const shorter = Math.min(w, h);
  const side = shorter * 0.22;
  const inset = shorter * 0.08;
  const glyph = type === "send" ? solid(TASK_GLYPHS[type]) : TASK_GLYPHS[type];
  const clear = inset + side;
  return {
    ...task(w, h),
    details: placeGlyph(glyph, { x: inset, y: inset, w: side, h: side }),
    textBox: { x: clear, y: 0, w: Math.max(0, w - 2 * clear), h },
  };
}

/**
 * The box a marker sits in at the middle of an activity's bottom edge, as a subprocess's plus.
 */
function markerBox(w: number, h: number): GeometryRect {
  const shorter = Math.min(w, h);
  const side = shorter * 0.18;
  return { x: (w - side) / 2, y: h - side - shorter * 0.04, w: side, h: side };
}

/**
 * A task with its marker at the middle of its bottom edge, its text above it.
 */
function markedTask(w: number, h: number, marker: Marker): OutlinePoints {
  const area = markerBox(w, h);
  return {
    ...task(w, h),
    details: placeGlyph(MARKER_GLYPHS[marker], area),
    textBox: { x: 0, y: 0, w, h: area.y },
  };
}

/**
 * A task's rounded box drawn again `inset` inside its edge, closed, as an inner line.
 */
function innerEdge(w: number, h: number, inset: number): GeometryPoint[] {
  const shorter = Math.min(w, h);
  const room = { x: inset, y: inset, w: Math.max(0, w - 2 * inset), h: Math.max(0, h - 2 * inset) };
  const edge = roundedRect(room, Math.max(0, shorter * 0.1 - inset));
  const first = edge[0];
  return first === undefined ? edge : [...edge, first];
}

/**
 * A call activity (two close inner lines, BPMN's thick edge) or a transaction (one inner line
 * further in, BPMN's double edge), its text inside the inner line.
 */
function edgedTask(w: number, h: number, insets: readonly number[]): OutlinePoints {
  const shorter = Math.min(w, h);
  const deepest = shorter * Math.max(0, ...insets);
  return {
    ...task(w, h),
    details: insets.map((inset) => innerEdge(w, h, shorter * inset)),
    textBox: {
      x: deepest,
      y: deepest,
      w: Math.max(0, w - 2 * deepest),
      h: Math.max(0, h - 2 * deepest),
    },
  };
}

/**
 * The event-based gateway (a diamond holding two rings and a pentagon) or the complex gateway (a
 * diamond holding an asterisk).
 */
function markedGateway(w: number, h: number, marker: "event" | "complex"): OutlinePoints {
  const diamond = gateway(w, h, "circle");
  const middle = point(w / 2, h / 2);
  const full = { from: 0, to: 2 * Math.PI };
  if (marker === "event") {
    return {
      ...diamond,
      details: [
        arc(middle, w * 0.2, h * 0.2, full, 48),
        arc(middle, w * 0.16, h * 0.16, full, 48),
        ...placeGlyph(PENTAGON, scaledBox(0.39, 0.39, 0.61, 0.61, w, h)),
      ],
    };
  }
  // The asterisk is the parallel gateway's plus and the exclusive gateway's X over each other.
  const [rx, ry] = [w * 0.2, h * 0.2];
  const [dx, dy] = [rx * 0.7, ry * 0.7];
  return {
    ...diamond,
    details: [
      [point(middle.x - rx, middle.y), point(middle.x + rx, middle.y)],
      [point(middle.x, middle.y - ry), point(middle.x, middle.y + ry)],
      [point(middle.x - dx, middle.y - dy), point(middle.x + dx, middle.y + dy)],
      [point(middle.x - dx, middle.y + dy), point(middle.x + dx, middle.y - dy)],
    ],
  };
}

/**
 * A data input (a hollow arrow in the page's top left corner) or a data output (the arrow
 * solid), its text under the arrow.
 */
function dataPort(w: number, h: number, output: boolean): OutlinePoints {
  const page = dataObject(w, h);
  const shorter = Math.min(w, h);
  const area = { x: shorter * 0.08, y: shorter * 0.08, w: shorter * 0.28, h: shorter * 0.28 };
  const top = Math.max(page.textBox.y, area.y + area.h);
  return {
    ...page,
    details: [...page.details, ...placeGlyph(output ? solid(DATA_ARROW) : DATA_ARROW, area)],
    textBox: { x: 0, y: top, w, h: Math.max(0, h - top) },
  };
}

/**
 * How one of this file's outlines is drawn at a size.
 */
type Builder = (w: number, h: number) => OutlinePoints;

/**
 * An event's builder: where it sits in a flow, and what triggers it.
 */
function eventOf(position: keyof typeof RINGS, trigger: Trigger): Builder {
  const glyph = position === "end" ? solid(TRIGGER_GLYPHS[trigger]) : TRIGGER_GLYPHS[trigger];
  return (w, h) => triggerEvent(w, h, RINGS[position], glyph);
}

/**
 * The events BPMN lists for each place in a flow: what a process starts on (a message, a timer, a
 * signal, a condition, and in an event subprocess an error, an escalation or a compensation), what
 * it waits for or meets along the way (those and a link), and how it ends.
 */
const EVENTS: readonly (readonly [ShapeType, Builder])[] = [
  ["bpmn_start_event_message", eventOf("start", "message")],
  ["bpmn_start_event_timer", eventOf("start", "timer")],
  ["bpmn_start_event_signal", eventOf("start", "signal")],
  ["bpmn_start_event_conditional", eventOf("start", "conditional")],
  ["bpmn_start_event_error", eventOf("start", "error")],
  ["bpmn_start_event_escalation", eventOf("start", "escalation")],
  ["bpmn_start_event_compensation", eventOf("start", "compensation")],
  ["bpmn_intermediate_event_message", eventOf("intermediate", "message")],
  ["bpmn_intermediate_event_timer", eventOf("intermediate", "timer")],
  ["bpmn_intermediate_event_signal", eventOf("intermediate", "signal")],
  ["bpmn_intermediate_event_conditional", eventOf("intermediate", "conditional")],
  ["bpmn_intermediate_event_error", eventOf("intermediate", "error")],
  ["bpmn_intermediate_event_escalation", eventOf("intermediate", "escalation")],
  ["bpmn_intermediate_event_compensation", eventOf("intermediate", "compensation")],
  ["bpmn_intermediate_event_link", eventOf("intermediate", "link")],
  ["bpmn_end_event_message", eventOf("end", "message")],
  ["bpmn_end_event_signal", eventOf("end", "signal")],
  ["bpmn_end_event_error", eventOf("end", "error")],
  ["bpmn_end_event_escalation", eventOf("end", "escalation")],
  ["bpmn_end_event_compensation", eventOf("end", "compensation")],
  ["bpmn_end_event_terminate", eventOf("end", "terminate")],
];

/**
 * The activities, gateways and data this file draws, after the events.
 */
const OTHERS: readonly (readonly [ShapeType, Builder])[] = [
  ["bpmn_task_user", (w, h) => typedTask(w, h, "user")],
  ["bpmn_task_service", (w, h) => typedTask(w, h, "service")],
  ["bpmn_task_script", (w, h) => typedTask(w, h, "script")],
  ["bpmn_task_manual", (w, h) => typedTask(w, h, "manual")],
  ["bpmn_task_send", (w, h) => typedTask(w, h, "send")],
  ["bpmn_task_receive", (w, h) => typedTask(w, h, "receive")],
  ["bpmn_task_business_rule", (w, h) => typedTask(w, h, "businessRule")],
  ["bpmn_task_loop", (w, h) => markedTask(w, h, "loop")],
  ["bpmn_task_multi_instance_parallel", (w, h) => markedTask(w, h, "parallel")],
  ["bpmn_task_multi_instance_sequential", (w, h) => markedTask(w, h, "sequential")],
  ["bpmn_task_compensation", (w, h) => markedTask(w, h, "compensation")],
  ["bpmn_call_activity", (w, h) => edgedTask(w, h, [0.02, 0.04])],
  ["bpmn_transaction", (w, h) => edgedTask(w, h, [0.06])],
  ["bpmn_gateway_event_based", (w, h) => markedGateway(w, h, "event")],
  ["bpmn_gateway_complex", (w, h) => markedGateway(w, h, "complex")],
  ["bpmn_data_input", (w, h) => dataPort(w, h, false)],
  ["bpmn_data_output", (w, h) => dataPort(w, h, true)],
];

/**
 * Each outline's builder, by its name.
 */
const BUILDERS: ReadonlyMap<ShapeType, Builder> = new Map([...EVENTS, ...OTHERS]);

/**
 * The points of one of the outlines this file draws at `w` by `h`, or null for any other name.
 */
export function bpmnSymbolOutline(shape: ShapeType, w: number, h: number): OutlinePoints | null {
  const builder = BUILDERS.get(shape);
  return builder === undefined ? null : builder(w, h);
}
