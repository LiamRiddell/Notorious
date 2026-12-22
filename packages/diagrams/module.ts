/**
 * @module
 * @notorious/diagrams: the diagram-rendering interface (#1263, ADR-0334). The page asks a
 * `DiagramRenderer` for a diagram's drawing and never imports the library behind it; the one
 * adapter, Mermaid's, is this package's second entry point, `@notorious/diagrams/mermaid`, and
 * the only module in the repository that imports `mermaid`. See README.md for its job and what it
 * may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/diagrams";

export {
  DIAGRAM_THEMES,
  type DiagramLanguage,
  type DiagramOutcome,
  type DiagramProblem,
  diagramProblem,
  type DiagramRenderer,
  type DiagramRequest,
  type DiagramTheme,
  type DrawnDiagram,
  MAX_PROBLEM_MESSAGE,
} from "./src/renderer.ts";
export {
  boardSvgProblem,
  drawnSize,
  drawnSvgProblem,
  MAX_BOARD_SVG,
  MAX_DRAWN_SIDE,
  MAX_DRAWN_SVG,
  sizedSvg,
  UNSAFE_DRAWING,
} from "./src/drawnSvg.ts";
