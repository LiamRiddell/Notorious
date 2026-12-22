/**
 * @module
 * What the shapes plugin says about each outline, besides its drawing (#131, #1895): its library
 * category, the other words that find it, the message that holds its name, and the kit's own icon
 * and key for the few that have one. Data only, with no words said and nothing of the page, so
 * the rail and the toolbar (`shapeToolChoices.ts`) and the agent's list of outlines
 * (`board.shape.list`, `shapesCommands.ts`) read the one table in every process.
 */
import type { ShapeType } from "@notorious/model/blocks";

/**
 * The library's categories, in the order it lists them. The category a choice carries is its name
 * in the language shown, so two choices of one category group together by it wherever the
 * library lists them.
 */
export const SHAPE_CATEGORIES = Object.freeze(
  ["Basic", "Flowchart", "UML", "Network", "BPMN", "Wireframe"] as const,
);

/**
 * One of the library's categories.
 */
export type ShapeCategory = (typeof SHAPE_CATEGORIES)[number];

/**
 * The messages that hold outlines' names: one for most, chosen by category and outline, and two
 * for the rest of BPMN's common set (#1251), whose names would not fit in one message.
 */
export type NameMessage =
  | "tool.shape.name"
  | "tool.shape.bpmnEventName"
  | "tool.shape.bpmnSymbolName";

/**
 * What one outline's choice says about it: its icon when the kit draws its own, the key of the
 * two that have one, its category, the other words that find it in the library, and the message
 * that holds its name when it is not `tool.shape.name`.
 */
export interface OutlineChoice {
  readonly icon?: string;
  readonly key?: string;
  readonly category: ShapeCategory;
  readonly keywords: readonly string[];
  readonly message?: NameMessage;
}

/**
 * Each outline's choice, in the protocol's order.
 */
export const OUTLINE_CHOICES: Readonly<Record<ShapeType, OutlineChoice>> = Object.freeze({
  rectangle: {
    icon: "glyph:rectangle",
    key: "R",
    category: "Basic",
    keywords: ["box", "square"],
  },
  round_rectangle: {
    category: "Basic",
    keywords: ["rounded", "round", "box"],
  },
  circle: {
    icon: "glyph:oval",
    key: "O",
    category: "Basic",
    keywords: ["circle", "ellipse", "round"],
  },
  triangle: {
    icon: "glyph:triangle",
    category: "Basic",
    keywords: [],
  },
  rhombus: {
    icon: "glyph:rhombus",
    category: "Basic",
    keywords: ["diamond"],
  },
  parallelogram: {
    category: "Basic",
    keywords: ["slanted"],
  },
  trapezoid: { category: "Basic", keywords: ["trapezium"] },
  pentagon: { category: "Basic", keywords: [] },
  hexagon: { category: "Basic", keywords: ["hex"] },
  octagon: { category: "Basic", keywords: ["stop"] },
  wedge_round_rectangle_callout: {
    category: "Basic",
    keywords: ["speech", "bubble", "comment"],
  },
  star: { category: "Basic", keywords: [] },
  flow_chart_predefined_process: {
    category: "Flowchart",
    keywords: ["subroutine", "function"],
  },
  cloud: { category: "Basic", keywords: [] },
  cross: { category: "Basic", keywords: ["plus"] },
  can: {
    category: "Basic",
    keywords: ["cylinder", "database", "storage"],
  },
  right_arrow: {
    icon: "glyph:block-arrow",
    category: "Basic",
    keywords: ["arrow", "right"],
  },
  left_arrow: { category: "Basic", keywords: ["arrow"] },
  left_right_arrow: {
    category: "Basic",
    keywords: ["arrow", "both", "double"],
  },
  left_brace: {
    category: "Basic",
    keywords: ["curly", "bracket"],
  },
  right_brace: {
    category: "Basic",
    keywords: ["curly", "bracket"],
  },
  flow_chart_process: {
    category: "Flowchart",
    keywords: ["step", "task", "action"],
  },
  flow_chart_decision: {
    category: "Flowchart",
    keywords: ["diamond", "question", "choice", "if"],
  },
  flow_chart_terminator: {
    category: "Flowchart",
    keywords: ["start", "end", "stadium", "pill"],
  },
  flow_chart_document: {
    category: "Flowchart",
    keywords: ["page", "report", "doc"],
  },
  flow_chart_input_output: {
    category: "Flowchart",
    keywords: ["input", "output", "parallelogram"],
  },
  flow_chart_manual_input: {
    category: "Flowchart",
    keywords: ["keyboard", "entry", "form"],
  },
  flow_chart_preparation: {
    category: "Flowchart",
    keywords: ["setup", "initialize", "loop", "hexagon"],
  },
  flow_chart_delay: {
    category: "Flowchart",
    keywords: ["wait", "pause"],
  },
  flow_chart_offpage_connector: {
    category: "Flowchart",
    keywords: ["off page", "continue", "link"],
  },
  flow_chart_connector: {
    category: "Flowchart",
    keywords: ["on page", "circle", "jump", "link"],
  },
  flow_chart_magnetic_disk: {
    category: "Flowchart",
    keywords: ["magnetic disk", "disk", "storage", "cylinder", "db"],
  },
  flow_chart_display: {
    category: "Flowchart",
    keywords: ["screen", "monitor", "output"],
  },
  flow_chart_magnetic_drum: {
    category: "Flowchart",
    keywords: ["magnetic drum", "drum", "storage", "cylinder", "hard drive"],
  },
  flow_chart_internal_storage: {
    category: "Flowchart",
    keywords: ["memory", "ram", "storage"],
  },
  flow_chart_manual_operation: {
    category: "Flowchart",
    keywords: ["manual", "hand", "trapezoid"],
  },
  flow_chart_merge: {
    category: "Flowchart",
    keywords: ["combine", "join", "triangle"],
  },
  flow_chart_multidocument: {
    category: "Flowchart",
    keywords: ["documents", "pages", "files", "multidocument"],
  },
  flow_chart_note_curly_left: {
    category: "Flowchart",
    keywords: ["note", "annotation", "comment", "brace"],
  },
  flow_chart_note_curly_right: {
    category: "Flowchart",
    keywords: ["note", "annotation", "comment", "brace"],
  },
  flow_chart_note_square: {
    category: "Flowchart",
    keywords: ["note", "comment", "bracket"],
  },
  flow_chart_or: {
    category: "Flowchart",
    keywords: ["circle", "plus", "either"],
  },
  flow_chart_predefined_process_2: {
    category: "Flowchart",
    keywords: ["predefined process", "subroutine", "function"],
  },
  flow_chart_online_storage: {
    category: "Flowchart",
    keywords: ["online storage", "storage", "data"],
  },
  flow_chart_summing_junction: {
    category: "Flowchart",
    keywords: ["and", "sum", "cross", "circle"],
  },
  uml_class: {
    category: "UML",
    keywords: ["uml", "object", "attributes", "methods"],
  },
  uml_interface: {
    category: "UML",
    keywords: ["uml", "contract"],
  },
  uml_actor: {
    category: "UML",
    keywords: ["uml", "person", "user", "stick figure"],
  },
  uml_use_case: {
    category: "UML",
    keywords: ["uml", "ellipse", "goal"],
  },
  uml_component: {
    category: "UML",
    keywords: ["uml", "module", "part"],
  },
  uml_package: {
    category: "UML",
    keywords: ["uml", "folder", "namespace"],
  },
  uml_note: {
    category: "UML",
    keywords: ["uml", "comment", "folded"],
  },
  uml_lifeline: {
    category: "UML",
    keywords: ["uml", "sequence", "participant"],
  },
  uml_state: {
    category: "UML",
    keywords: ["uml", "status", "state machine"],
  },
  network_server: {
    category: "Network",
    keywords: ["network", "host", "tower", "computer"],
  },
  network_database: {
    category: "Network",
    keywords: ["network", "database", "db", "storage"],
  },
  network_router: {
    category: "Network",
    keywords: ["network", "gateway"],
  },
  network_switch: {
    category: "Network",
    keywords: ["network", "hub", "lan"],
  },
  network_firewall: {
    category: "Network",
    keywords: ["network", "security", "wall", "bricks"],
  },
  network_laptop: {
    category: "Network",
    keywords: ["network", "computer", "client", "notebook"],
  },
  network_phone: {
    category: "Network",
    keywords: ["network", "mobile", "device", "smartphone"],
  },
  network_user: {
    category: "Network",
    keywords: ["network", "person", "people", "account"],
  },
  bpmn_start_event: {
    category: "BPMN",
    keywords: ["bpmn", "event", "begin", "circle"],
  },
  bpmn_intermediate_event: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "throw"],
  },
  bpmn_end_event: {
    category: "BPMN",
    keywords: ["bpmn", "event", "finish", "stop"],
  },
  bpmn_task: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "step"],
  },
  bpmn_subprocess: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "collapsed", "subprocess"],
  },
  bpmn_gateway_exclusive: {
    category: "BPMN",
    keywords: ["bpmn", "gateway", "xor", "decision"],
  },
  bpmn_gateway_parallel: {
    category: "BPMN",
    keywords: ["bpmn", "gateway", "and", "fork", "join"],
  },
  bpmn_gateway_inclusive: {
    category: "BPMN",
    keywords: ["bpmn", "gateway", "or"],
  },
  bpmn_data_object: {
    category: "BPMN",
    keywords: ["bpmn", "data", "document", "file"],
  },
  bpmn_data_store: {
    category: "BPMN",
    keywords: ["bpmn", "data", "database", "storage"],
  },
  bpmn_pool: {
    category: "BPMN",
    keywords: ["bpmn", "participant", "swimlane"],
  },
  bpmn_lane: {
    category: "BPMN",
    keywords: ["bpmn", "swimlane", "role"],
  },
  wireframe_browser: {
    category: "Wireframe",
    keywords: ["wireframe", "web", "page", "desktop", "window"],
  },
  wireframe_phone: {
    category: "Wireframe",
    keywords: ["wireframe", "mobile", "screen", "device"],
  },
  wireframe_tablet: {
    category: "Wireframe",
    keywords: ["wireframe", "ipad", "screen", "device"],
  },
  wireframe_button: {
    category: "Wireframe",
    keywords: ["wireframe", "control", "action", "cta"],
  },
  wireframe_text_input: {
    category: "Wireframe",
    keywords: ["wireframe", "control", "field", "form", "textbox"],
  },
  wireframe_checkbox: {
    category: "Wireframe",
    keywords: ["wireframe", "control", "tick", "form"],
  },
  wireframe_radio: {
    category: "Wireframe",
    keywords: ["wireframe", "control", "option", "form"],
  },
  wireframe_toggle: {
    category: "Wireframe",
    keywords: ["wireframe", "control", "switch", "on off"],
  },
  wireframe_dropdown: {
    category: "Wireframe",
    keywords: ["wireframe", "control", "select", "combo", "menu"],
  },
  wireframe_image: {
    category: "Wireframe",
    keywords: ["wireframe", "picture", "photo", "media"],
  },
  wireframe_avatar: {
    category: "Wireframe",
    keywords: ["wireframe", "profile", "person", "user"],
  },
  wireframe_nav_bar: {
    category: "Wireframe",
    keywords: ["wireframe", "navigation", "header", "menu", "hamburger"],
  },
  bpmn_start_event_message: {
    category: "BPMN",
    keywords: ["bpmn", "event", "begin", "envelope", "mail"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_start_event_timer: {
    category: "BPMN",
    keywords: ["bpmn", "event", "begin", "clock", "time", "schedule", "wait"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_start_event_signal: {
    category: "BPMN",
    keywords: ["bpmn", "event", "begin", "broadcast", "triangle"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_start_event_conditional: {
    category: "BPMN",
    keywords: ["bpmn", "event", "begin", "condition", "rule"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_start_event_error: {
    category: "BPMN",
    keywords: ["bpmn", "event", "begin", "exception", "fault", "lightning"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_start_event_escalation: {
    category: "BPMN",
    keywords: ["bpmn", "event", "begin", "escalate", "raise"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_start_event_compensation: {
    category: "BPMN",
    keywords: ["bpmn", "event", "begin", "undo", "rollback", "compensate"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_intermediate_event_message: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "boundary", "envelope", "mail"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_intermediate_event_timer: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "boundary", "clock", "time", "schedule", "wait"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_intermediate_event_signal: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "boundary", "broadcast", "triangle"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_intermediate_event_conditional: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "boundary", "condition", "rule"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_intermediate_event_error: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "boundary", "exception", "fault", "lightning"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_intermediate_event_escalation: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "boundary", "escalate", "raise"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_intermediate_event_compensation: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "boundary", "undo", "rollback", "compensate"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_intermediate_event_link: {
    category: "BPMN",
    keywords: ["bpmn", "event", "catch", "boundary", "jump", "go to"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_end_event_message: {
    category: "BPMN",
    keywords: ["bpmn", "event", "finish", "throw", "envelope", "mail"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_end_event_signal: {
    category: "BPMN",
    keywords: ["bpmn", "event", "finish", "throw", "broadcast", "triangle"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_end_event_error: {
    category: "BPMN",
    keywords: ["bpmn", "event", "finish", "throw", "exception", "fault", "lightning"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_end_event_escalation: {
    category: "BPMN",
    keywords: ["bpmn", "event", "finish", "throw", "escalate", "raise"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_end_event_compensation: {
    category: "BPMN",
    keywords: ["bpmn", "event", "finish", "throw", "undo", "rollback", "compensate"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_end_event_terminate: {
    category: "BPMN",
    keywords: ["bpmn", "event", "finish", "throw", "abort", "kill", "halt"],
    message: "tool.shape.bpmnEventName",
  },
  bpmn_task_user: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "person", "human"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_service: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "automated", "gear", "system"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_script: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "code", "automated"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_manual: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "hand", "offline"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_send: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "message", "envelope"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_receive: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "message", "envelope", "wait"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_business_rule: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "decision table", "dmn"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_loop: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "marker", "repeat", "standard loop"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_multi_instance_parallel: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "marker", "for each"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_multi_instance_sequential: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "marker", "for each"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_task_compensation: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "marker", "undo", "rollback"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_call_activity: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "reusable", "global"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_transaction: {
    category: "BPMN",
    keywords: ["bpmn", "activity", "atomic"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_gateway_event_based: {
    category: "BPMN",
    keywords: ["bpmn", "gateway", "race", "deferred choice"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_gateway_complex: {
    category: "BPMN",
    keywords: ["bpmn", "gateway", "asterisk"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_data_input: {
    category: "BPMN",
    keywords: ["bpmn", "data", "parameter", "argument"],
    message: "tool.shape.bpmnSymbolName",
  },
  bpmn_data_output: {
    category: "BPMN",
    keywords: ["bpmn", "data", "result"],
    message: "tool.shape.bpmnSymbolName",
  },
});
