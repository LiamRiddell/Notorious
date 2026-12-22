/**
 * @module
 * @notorious/diagrams/mermaid: the Mermaid adapter behind the diagram interface (#1263, ADR-0334),
 * the one module that imports `mermaid`, which it loads the first time a diagram is drawn. The app
 * makes one `MermaidRenderer` for the page and hands it to the board as a `DiagramRenderer`.
 */
export {
  LOCKED_SETTINGS,
  MERMAID_EDGE_LIMIT,
  MERMAID_TEXT_LIMIT,
  type MermaidLibrary,
  type MermaidLoader,
  MermaidRenderer,
  type MermaidSettings,
  mermaidSettings,
} from "./src/mermaidAdapter.ts";
export { mermaidProblem } from "./src/mermaidProblem.ts";
