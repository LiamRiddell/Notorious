/**
 * @module
 * The shapes plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The shapes plugin's English, by id.
 */
export const SHAPES_WORDS = {
  plugin: "shapes",
  english: {
    "shape.textLabel": "Shape text",
    "tool.shape.name":
      "{category, select, Basic {{shape, select, rectangle {Rectangle} round_rectangle {Rounded rectangle} circle {Oval} triangle {Triangle} rhombus {Rhombus} parallelogram {Parallelogram} trapezoid {Trapezoid} pentagon {Pentagon} hexagon {Hexagon} octagon {Octagon} wedge_round_rectangle_callout {Callout} star {Star} cloud {Cloud} cross {Cross} can {Can} other {{shape, select, right_arrow {Block arrow} left_arrow {Left arrow} left_right_arrow {Left and right arrow} left_brace {Left brace} right_brace {Right brace} other {{shape}}}}}} Flowchart {{shape, select, flow_chart_predefined_process {Predefined process} flow_chart_process {Process} flow_chart_decision {Decision} flow_chart_terminator {Terminator} flow_chart_document {Document} flow_chart_input_output {Data} flow_chart_manual_input {Manual input} flow_chart_preparation {Preparation} flow_chart_delay {Delay} flow_chart_offpage_connector {Off-page connector} flow_chart_connector {Connector} flow_chart_magnetic_disk {Database} flow_chart_display {Display} flow_chart_magnetic_drum {Direct access storage} flow_chart_internal_storage {Internal storage} other {{shape, select, flow_chart_manual_operation {Manual operation} flow_chart_merge {Merge} flow_chart_multidocument {Multiple documents} flow_chart_note_curly_left {Curly note, left} flow_chart_note_curly_right {Curly note, right} flow_chart_note_square {Annotation} flow_chart_or {Or} flow_chart_predefined_process_2 {Subprocess} flow_chart_online_storage {Stored data} flow_chart_summing_junction {Summing junction} other {{shape}}}}}} UML {{shape, select, uml_class {Class} uml_interface {Interface} uml_actor {Actor} uml_use_case {Use case} uml_component {Component} uml_package {Package} uml_note {UML note} uml_lifeline {Lifeline} uml_state {State} other {{shape}}}} Network {{shape, select, network_server {Server} network_database {Database server} network_router {Router} network_switch {Switch} network_firewall {Firewall} network_laptop {Laptop} network_phone {Phone} network_user {User} other {{shape}}}} BPMN {{shape, select, bpmn_start_event {Start event} bpmn_intermediate_event {Intermediate event} bpmn_end_event {End event} bpmn_task {Task} bpmn_subprocess {BPMN subprocess} bpmn_gateway_exclusive {Exclusive gateway} bpmn_gateway_parallel {Parallel gateway} bpmn_gateway_inclusive {Inclusive gateway} bpmn_data_object {Data object} bpmn_data_store {Data store} bpmn_pool {Pool} bpmn_lane {Lane} other {{shape}}}} Wireframe {{shape, select, wireframe_browser {Browser window} wireframe_phone {Phone frame} wireframe_tablet {Tablet frame} wireframe_button {Button} wireframe_text_input {Text input} wireframe_checkbox {Checkbox} wireframe_radio {Radio button} wireframe_toggle {Toggle} wireframe_dropdown {Dropdown} wireframe_image {Image placeholder} wireframe_avatar {Avatar} wireframe_nav_bar {Nav bar} other {{shape}}}} other {{shape}}}",
    "tool.shape.bpmnEventName":
      "{shape, select, bpmn_start_event_message {Message start event} bpmn_start_event_timer {Timer start event} bpmn_start_event_signal {Signal start event} bpmn_start_event_conditional {Conditional start event} bpmn_start_event_error {Error start event} bpmn_start_event_escalation {Escalation start event} bpmn_start_event_compensation {Compensation start event} bpmn_intermediate_event_message {Message intermediate event} bpmn_intermediate_event_timer {Timer intermediate event} bpmn_intermediate_event_signal {Signal intermediate event} bpmn_intermediate_event_conditional {Conditional intermediate event} bpmn_intermediate_event_error {Error intermediate event} bpmn_intermediate_event_escalation {Escalation intermediate event} bpmn_intermediate_event_compensation {Compensation intermediate event} bpmn_intermediate_event_link {Link intermediate event} other {{shape, select, bpmn_end_event_message {Message end event} bpmn_end_event_signal {Signal end event} bpmn_end_event_error {Error end event} bpmn_end_event_escalation {Escalation end event} bpmn_end_event_compensation {Compensation end event} bpmn_end_event_terminate {Terminate end event} other {{shape}}}}}",
    "tool.shape.bpmnSymbolName":
      "{shape, select, bpmn_task_user {User task} bpmn_task_service {Service task} bpmn_task_script {Script task} bpmn_task_manual {Manual task} bpmn_task_send {Send task} bpmn_task_receive {Receive task} bpmn_task_business_rule {Business rule task} bpmn_task_loop {Loop task} bpmn_task_multi_instance_parallel {Parallel multi-instance task} bpmn_task_multi_instance_sequential {Sequential multi-instance task} bpmn_task_compensation {Compensation task} bpmn_call_activity {Call activity} bpmn_transaction {Transaction} bpmn_gateway_event_based {Event-based gateway} bpmn_gateway_complex {Complex gateway} other {{shape, select, bpmn_data_input {Data input} bpmn_data_output {Data output} other {{shape}}}}}",
    "shape.label": "Shape, {shape}",
    "shape.mirrorName": "{shape}{has, select, yes {, {text}} other {}}",
    "bar.shape.search": "Search shapes",
    "tool.shape.category":
      "{category, select, Basic {Basic} Flowchart {Flowchart} UML {UML} Network {Network} BPMN {BPMN} Wireframe {Wireframe} other {{category}}}",
    "shape.name": "Shapes and lines",
    "shape.toolDescription": "Rectangles, ovals and over a hundred more, and lines",
    "shape.more": "More shapes",
    "tool.shape.mindMap": "Mind map",
    "tool.shape.mapLayout":
      "{layout, select, right_tree {Right tree} down_tree {Top down tree} right_elbows {Right elbows} down_elbows {Top down elbows} two_sided {Two sided} two_sided_colorful {Two sided colorful} other {{layout}}}",
    "bar.map.layout": "Layout",
    "bar.map.color": "Branch color",
    "menu.shape.change": "Change shape",
    "menu.shape.resetSize": "Reset size",
    "menu.shape.atDefaultSize": "Already its default size",
  },
} as const satisfies PluginWordsSlice;
