/**
 * @module
 * The diagrams plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The diagrams plugin's English, by id.
 */
export const DIAGRAMS_WORDS = {
  plugin: "diagrams",
  english: {
    "mermaid.type.flowchart": "Flowchart",
    "mermaid.type.sequence": "Sequence diagram",
    "mermaid.type.class": "Class diagram",
    "mermaid.type.state": "State diagram",
    "mermaid.type.entityRelationship": "Entity relationship diagram",
    "mermaid.type.journey": "User journey",
    "mermaid.type.gantt": "Gantt chart",
    "mermaid.type.pie": "Pie chart",
    "mermaid.type.quadrant": "Quadrant chart",
    "mermaid.type.requirement": "Requirement diagram",
    "mermaid.type.gitGraph": "Git graph",
    "mermaid.type.c4": "C4 diagram",
    "mermaid.type.mindMap": "Mind map",
    "mermaid.type.timeline": "Timeline",
    "mermaid.type.sankey": "Sankey diagram",
    "mermaid.type.xyChart": "XY chart",
    "mermaid.type.block": "Block diagram",
    "mermaid.type.packet": "Packet diagram",
    "mermaid.type.kanban": "Kanban board",
    "mermaid.type.architecture": "Architecture diagram",
    "mermaid.type.radar": "Radar chart",
    "mermaid.type.treemap": "Treemap",
    "mermaid.type.venn": "Venn diagram",
    "mermaid.type.unknown": "Mermaid diagram",
    "mermaid.unshown": "The drawing could not be shown",
    "mermaid.drawing": "{type}: drawing…",
    "mermaid.cannotDraw": "{type}: can't be drawn",
    "mermaid.staleNote": "Its source can't be drawn now. {problem}",
    "mermaid.cardLabel": "{type}, a Mermaid diagram",
    "mermaid.sourceLabel": "Mermaid source",
    "mermaid.sourcePlaceholder": "Write a diagram, such as flowchart LR",
    "mermaid.noDrawings": "The drawing is not available here",
    "mermaid.notYetDrawn": "{type}: not drawn yet",
    "mermaid.lastGood": "{type}, its last drawing that worked",
    "mermaid.goToLine": "Go to line {line, number}",
    "mermaid.editSource": "Edit source",
    "mermaid.copySource": "Copy source",
    "mermaid.copiedSource": "Copied the source",
    "mermaid.copyRefused": "The clipboard did not take the source",
    "mermaid.noSource": "Select a diagram with a source to copy",
    "mermaid.export": "Export",
    "mermaid.exportSvg": "Export as SVG",
    "mermaid.exportPng": "Export as PNG",
    "mermaid.exportSource": "Export Mermaid source",
    "mermaid.nodes": "{count, plural, one {# node} other {# nodes}}",
    "mermaid.summary": "{type}, {nodes}",
    "mermaid.name": "Mermaid diagram",
    "mermaid.toolDescription": "A diagram drawn from Mermaid text",
    "mermaid.starter.flowchart": "Flowchart",
    "mermaid.starter.sequence": "Sequence",
    "mermaid.starter.class": "Class",
    "mermaid.starter.state": "State",
    "mermaid.starter.er": "ER",
    "mermaid.starter.gantt": "Gantt",
    "mermaid.starter.mindmap": "Mind map",
    "mermaid.starter.timeline": "Timeline",
    "mermaid.problemOnLine": "Line {line, number}: {message}",
    "mermaid.problemAt": "Line {line, number}, column {column, number}: {message}",
  },
} as const satisfies PluginWordsSlice;
