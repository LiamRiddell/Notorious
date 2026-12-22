/**
 * @module
 * Everything the diagrams plugin hands the page (ADR-0364 and its addendum, ADR-0391): its command,
 * and the Mermaid diagram block kind, as its drawing for the canvas and its view for the app, the
 * view naming the model part's definition. The drawings of a board's diagrams, the page's one
 * diagram renderer and the exports are the core's, so they draw and export a stored diagram
 * whatever the switch; the view's editor reads them through `DiagramDrawingsContext`.
 */
import type { BlockKindPart, PagePlugin } from "@notorious/app/plugin";
import { MERMAID_DRAWING } from "./diagramDrawing.ts";
import { DIAGRAMS_HANDLERS, diagramsBoardPart } from "./diagramsBoardPart.ts";
import { DIAGRAMS_COMMANDS } from "./diagramsCommands.ts";
import { DIAGRAMS_MODEL } from "./diagramsModel.ts";
import { MERMAID_VIEW } from "./diagramView.ts";
import { DIAGRAMS_WORDS_PART } from "./diagramsWords.ts";

/**
 * The Mermaid diagram kind as the page takes it.
 */
export const MERMAID_KIND: BlockKindPart<"mermaid"> = Object.freeze({
  kind: "mermaid",
  drawing: MERMAID_DRAWING,
  view: MERMAID_VIEW,
});

/**
 * The diagrams plugin's page parts.
 */
export const DIAGRAMS_PAGE: PagePlugin = Object.freeze({
  plugin: "diagrams",
  commands: DIAGRAMS_COMMANDS,
  handlers: DIAGRAMS_HANDLERS,
  boardPart: diagramsBoardPart,
  blockKinds: Object.freeze([MERMAID_KIND]),
  model: DIAGRAMS_MODEL,
  words: DIAGRAMS_WORDS_PART,
});
