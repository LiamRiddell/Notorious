/**
 * @module
 * The name of a diagram's type said in the language shown (#1838): the id the model reads from the
 * source's first keyword, spoken from the diagrams plugin's catalog. The model's English
 * (`mermaidType`) stays for what is not said to a person, a file name or a table row of an export.
 */
import { type MermaidTypeId, mermaidTypeId } from "@notorious/model/blocks";
import { type DiagramsWordId, translate } from "./diagramsWords.ts";

/**
 * The message that says each type id. Written out, so the compiler refuses an id the model adds
 * with no message, and the catalog's ids each appear in this package.
 */
const TYPE_MESSAGE: Readonly<Record<MermaidTypeId, DiagramsWordId>> = Object.freeze({
  flowchart: "mermaid.type.flowchart",
  sequence: "mermaid.type.sequence",
  class: "mermaid.type.class",
  state: "mermaid.type.state",
  entityRelationship: "mermaid.type.entityRelationship",
  journey: "mermaid.type.journey",
  gantt: "mermaid.type.gantt",
  pie: "mermaid.type.pie",
  quadrant: "mermaid.type.quadrant",
  requirement: "mermaid.type.requirement",
  gitGraph: "mermaid.type.gitGraph",
  c4: "mermaid.type.c4",
  mindMap: "mermaid.type.mindMap",
  timeline: "mermaid.type.timeline",
  sankey: "mermaid.type.sankey",
  xyChart: "mermaid.type.xyChart",
  block: "mermaid.type.block",
  packet: "mermaid.type.packet",
  kanban: "mermaid.type.kanban",
  architecture: "mermaid.type.architecture",
  radar: "mermaid.type.radar",
  treemap: "mermaid.type.treemap",
  venn: "mermaid.type.venn",
});

/**
 * The type of diagram `source` draws, in the language shown, or "Mermaid diagram" for a source
 * that opens with no keyword this build knows. Never throws, whatever the source.
 */
export function diagramTypeName(source: string): string {
  const id = mermaidTypeId(source);
  return translate(id === null ? "mermaid.type.unknown" : TYPE_MESSAGE[id]);
}
