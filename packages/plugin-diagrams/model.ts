/**
 * @module
 * @notorious/plugin-diagrams/model: the diagrams plugin's model part, for every process that reads
 * a board (the core, the page and the board-reading workers), with no React and no page code
 * (#1544, ADR-0368, ADR-0391). The app joins `DIAGRAMS_MODEL` into each process's model from its
 * one list, `apps/desktop/plugins/model.ts`. The diagram's definition and its sizes are here too,
 * for the plugin's page parts and for the app's tests.
 */
export {
  MAX_MERMAID_SOURCE,
  MERMAID,
  MERMAID_INSET,
  MERMAID_NOUN,
  MERMAID_SECTION,
  MERMAID_SIZE,
} from "./src/diagramDefinition.ts";
export { DIAGRAMS_MODEL } from "./src/diagramsModel.ts";
