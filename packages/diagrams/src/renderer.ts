/**
 * @module
 * The diagram-rendering interface (#1263, ADR-0334): the one way the page asks for a diagram's
 * drawing, so no other package imports the library that draws it. A renderer takes a diagram's
 * source and the theme on screen and answers the drawing as SVG text with its size, or the
 * problem with the source that kept it from being drawn, the line it is on when the library says.
 * It never throws for a source, however wrong or hostile: only a renderer that cannot run at all
 * (its library did not load) rejects, with an `IOError`.
 *
 * ```mermaid
 * flowchart LR
 *   APP["@notorious/app"] -->|"DiagramRenderer.draw"| FACE["@notorious/diagrams<br/>the interface"]
 *   FACE --> ADAPTER["@notorious/diagrams/mermaid<br/>the one adapter"]
 *   ADAPTER -->|"import on first need"| LIBRARY["mermaid"]
 *   ADAPTER --> CHECK["drawnSvgProblem:<br/>no script, no outside address"]
 * ```
 */

/**
 * The looks a diagram is drawn in: the board's light or dark theme.
 */
export const DIAGRAM_THEMES = Object.freeze(["light", "dark"] as const);

/**
 * One look a diagram is drawn in.
 */
export type DiagramTheme = (typeof DIAGRAM_THEMES)[number];

/**
 * The languages a renderer draws. Mermaid is the only one today.
 */
export type DiagramLanguage = "mermaid";

/**
 * What a renderer is asked to draw: a diagram's source, in a theme.
 */
export interface DiagramRequest {
  readonly source: string;
  readonly theme: DiagramTheme;
}

/**
 * A drawn diagram: SVG text that holds no script and reaches no outside address, its size in CSS
 * pixels (its natural size, written on its root as `width` and `height`), and the words for the
 * type of diagram the library read it as ("flowchart-v2", "sequence").
 */
export interface DrawnDiagram {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly type: string;
}

/**
 * Why a diagram was not drawn: the library's words for what is wrong with the source, cut short,
 * and where in the source it is: the line and the column, each counted from 1, or null when the
 * library does not say (#1412). Both count in the source as it is stored, front matter, directives
 * and comments included, so an editor marks the place the person typed.
 */
export interface DiagramProblem {
  readonly message: string;
  readonly line: number | null;
  readonly column: number | null;
}

/**
 * What a renderer answers: the drawing, or the problem with the source.
 */
export type DiagramOutcome =
  | { readonly ok: true; readonly diagram: DrawnDiagram }
  | { readonly ok: false; readonly problem: DiagramProblem };

/**
 * Draws diagrams of one language.
 */
export interface DiagramRenderer {
  readonly language: DiagramLanguage;
  /**
   * Draws `request.source` in `request.theme`. Answers the problem for a source it cannot draw
   * or a drawing that is not safe to show; rejects with an `IOError` only when it cannot run.
   */
  draw(request: DiagramRequest): Promise<DiagramOutcome>;
}

/**
 * The longest message a problem keeps, in characters.
 */
export const MAX_PROBLEM_MESSAGE = 500;

/**
 * A position counted from 1, or null for anything else: zero, a negative, a fraction, NaN.
 */
function countedFromOne(value: number | null): number | null {
  return value !== null && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

/**
 * A problem with `message` cut to MAX_PROBLEM_MESSAGE characters at a whole character, its
 * blank runs made single spaces, and `line` and `column` each kept only when it is a whole number
 * from 1; a column is kept only with its line.
 */
export function diagramProblem(
  message: string,
  line: number | null = null,
  column: number | null = null,
): DiagramProblem {
  const plain = message.replace(/\s+/g, " ").trim();
  const characters = [...plain];
  const cut = characters.length > MAX_PROBLEM_MESSAGE
    ? `${characters.slice(0, MAX_PROBLEM_MESSAGE - 1).join("")}…`
    : plain;
  const keptLine = countedFromOne(line);
  return Object.freeze({
    message: cut === "" ? "The diagram could not be drawn" : cut,
    line: keptLine,
    column: keptLine === null ? null : countedFromOne(column),
  });
}
