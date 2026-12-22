/**
 * @module
 * The Mermaid diagram tool's starters (#1905, ADR-0466): the rail slot's flyout lists Flowchart,
 * Sequence, Class, State, ER, Gantt, Mind map and Timeline, and a click with one chosen places a
 * diagram holding that starter's source, opened on its source. The last one used is kept on the
 * slot as every slot's last choice is, so Shift+M places it again. Each source is a few lines that
 * show what the type is for, written in plain words a person replaces. A choice that is no starter
 * (one a newer build kept, or a hostile name) places the flowchart, as a click with no choice does.
 */
import { type ToolVariant } from "@notorious/app/plugin";
import { MERMAID_STARTER } from "@notorious/model/blocks";
import { type DiagramsWordId, worded } from "./diagramsWords.ts";

/**
 * One starter: its flyout choice's id, its glyph, the message that names it and its source.
 */
interface Starter {
  readonly id: string;
  readonly icon: string;
  readonly words: DiagramsWordId;
  readonly source: string;
}

/**
 * The starters, in the flyout's order. The flowchart's is the one a click with no choice places.
 */
export const DIAGRAM_STARTERS: readonly Starter[] = Object.freeze([
  {
    id: "flowchart",
    icon: "workflow",
    words: "mermaid.starter.flowchart",
    source: MERMAID_STARTER,
  },
  {
    id: "sequence",
    icon: "messages-square",
    words: "mermaid.starter.sequence",
    source: "sequenceDiagram\n  participant A as Person\n  participant B as Board\n" +
      "  A->>B: Ask\n  B-->>A: Answer",
  },
  {
    id: "class",
    icon: "layout-list",
    words: "mermaid.starter.class",
    source: "classDiagram\n  class Idea {\n    +title\n    +refine()\n  }\n  class Plan\n" +
      "  Idea --> Plan",
  },
  {
    id: "state",
    icon: "git-branch",
    words: "mermaid.starter.state",
    source: "stateDiagram-v2\n  [*] --> Idea\n  Idea --> Plan\n  Plan --> [*]",
  },
  {
    id: "er",
    icon: "database",
    words: "mermaid.starter.er",
    source: "erDiagram\n  PERSON ||--o{ BOARD : owns\n  BOARD ||--o{ BLOCK : holds",
  },
  {
    id: "gantt",
    icon: "chart-column",
    words: "mermaid.starter.gantt",
    source: "gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section Work\n" +
      "  Idea :a1, 2026-01-05, 5d\n  Plan :after a1, 5d",
  },
  {
    id: "mindmap",
    icon: "network",
    words: "mermaid.starter.mindmap",
    source: "mindmap\n  root((Idea))\n    Plan\n    Build",
  },
  {
    id: "timeline",
    icon: "clock",
    words: "mermaid.starter.timeline",
    source: "timeline\n  title Plan\n  First : Idea\n  Then : Plan",
  },
]);

/**
 * Each starter's source by its id, read only through `starterSource`, never by a property read on
 * a name from outside.
 */
const SOURCES: ReadonlyMap<string, string> = new Map(
  DIAGRAM_STARTERS.map((starter): [string, string] => [starter.id, starter.source]),
);

/**
 * The Mermaid diagram tool's flyout choices, one row to a starter.
 */
export const STARTER_CHOICES: readonly ToolVariant[] = Object.freeze(
  DIAGRAM_STARTERS.map((starter) =>
    worded<ToolVariant>(starter.words, { id: starter.id, icon: starter.icon })
  ),
);

/**
 * The source a diagram the tool places with `variant` chosen starts with: that starter's, or
 * undefined for no choice or one that is no starter, which places the flowchart.
 */
export function starterSource(variant: string | undefined): string | undefined {
  return variant === undefined ? undefined : SOURCES.get(variant);
}
