/**
 * @module
 * A board of Mermaid diagrams for the stories (#1263, ADR-0334): a flowchart, a sequence diagram
 * and a state diagram that Mermaid draws, one whose source it cannot read (an arrow to nothing on
 * its second line), and one whose labels are script-shaped text, which must be drawn as text and
 * never run.
 */
import { MERMAID } from "@notorious/plugin-diagrams/model";
import type { SceneBlock } from "@notorious/canvas";
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * The diagrams' sources, by id.
 */
export const MERMAID_SOURCES = Object.freeze({
  "diagram-flow": "flowchart LR\n  idea[Idea] --> plan[Plan] --> ship[Ship]\n  plan --> idea",
  "diagram-sequence":
    "sequenceDiagram\n  Ana->>Scout: Draw the launch plan\n  Scout-->>Ana: Here it is",
  "diagram-state": "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Review\n  Review --> [*]",
  "diagram-broken": "flowchart LR\n  a -->",
  "diagram-hostile":
    'flowchart LR\n  a["<img src=x onerror=alert(1)>"] --> b["<script>alert(2)</script>"]',
});

/**
 * The ids of the diagrams Mermaid draws.
 */
export const DRAWN_DIAGRAMS = Object.freeze([
  "diagram-flow",
  "diagram-sequence",
  "diagram-state",
  "diagram-hostile",
]);

/**
 * The marker line a source carries to stay in its first draw for ever: the stories' renderer
 * (`fakeVault.ts`) never answers it, so the loading card and canvas skeleton hold still to be seen.
 */
export const HELD_DRAWING = "%% held for the story";

/**
 * The sources of the states board, by id: a titled diagram, an untitled one, one that never
 * finishes drawing, one drawn and then broken by a later writer, and one that cannot be drawn.
 */
export const MERMAID_STATE_SOURCES = Object.freeze({
  "diagram-titled":
    "%% title: Checkout flow\nflowchart LR\n  cart[Cart] --> pay[Pay] --> done[Done]",
  "diagram-untitled": "flowchart LR\n  idea[Idea] --> plan[Plan] --> ship[Ship]",
  "diagram-loading": `${HELD_DRAWING}\nflowchart LR\n  a --> b`,
  "diagram-stale": "flowchart LR\n  start[Start] --> finish[Finish]",
  "diagram-failed": "flowchart LR\n  a -->",
});

/**
 * What the later writer adds to the stale diagram: a line Mermaid cannot read, so the diagram keeps
 * its last good drawing with the problem noted.
 */
export const STALE_BREAK = "\n  finish -->";

/**
 * The board of the header and card states (#1904): five diagrams, three in a row and two under.
 * The board draws its diagrams one after another, so the one held in its first draw holds back
 * every drawing asked for after it: `held` false leaves it out, for the stories of a diagram that
 * must be drawn, or drawn again after a later writer's change, while the board is on screen.
 */
export function mermaidStatesBoard(held = true): HarnessBoard {
  const diagram = (id: keyof typeof MERMAID_STATE_SOURCES, x: number, y: number): SceneBlock => ({
    ...note({ id, x, y }),
    kind: MERMAID.kind,
    w: 360,
    h: 240,
    title: "",
    text: MERMAID_STATE_SOURCES[id],
  });
  return {
    blocks: [
      diagram("diagram-titled", 0, 0),
      diagram("diagram-untitled", 400, 0),
      ...(held ? [diagram("diagram-loading", 800, 0)] : []),
      diagram("diagram-stale", 0, 280),
      diagram("diagram-failed", 400, 280),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The board: five diagrams, three in a row and two under them.
 */
export function mermaidBoard(): HarnessBoard {
  const diagram = (id: keyof typeof MERMAID_SOURCES, x: number, y: number): SceneBlock => ({
    ...note({ id, x, y }),
    kind: MERMAID.kind,
    w: 360,
    h: 240,
    title: "",
    text: MERMAID_SOURCES[id],
  });
  return {
    blocks: [
      diagram("diagram-flow", 0, 0),
      diagram("diagram-sequence", 400, 0),
      diagram("diagram-state", 800, 0),
      diagram("diagram-broken", 0, 280),
      diagram("diagram-hostile", 400, 280),
    ],
    connectors: [],
    results: [],
  };
}
