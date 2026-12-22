/**
 * @module
 * The one adapter behind the diagram interface (#1263, ADR-0334): Mermaid, loaded with `import()`
 * the first time a diagram is drawn, so a board with none never evaluates it. Every drawing is
 * made with Mermaid's strictest settings, which a diagram's own front matter cannot loosen:
 * `securityLevel: "strict"` (markup in labels is encoded and click handlers are off), labels drawn
 * as SVG text rather than HTML, no error picture drawn into the page, and Mermaid's own limits of
 * 50,000 characters and 500 lines. One drawing is made at a time, since Mermaid keeps one
 * configuration for the page. The result then passes `drawnSvgProblem`, and is sized.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Adapter as Mermaid adapter
 *   participant Library as mermaid
 *   Page->>Adapter: draw(source, theme)
 *   Adapter->>Library: import() once, then initialize(strict, theme)
 *   Adapter->>Library: render(id, source)
 *   Library-->>Adapter: SVG, or a parse error
 *   Adapter-->>Page: checked and sized SVG, or the problem and its line
 * ```
 */
import { IOError } from "@notorious/validation/errors";
import { drawnSize, drawnSvgProblem, sizedSvg } from "./drawnSvg.ts";
import {
  type DiagramOutcome,
  diagramProblem,
  type DiagramRenderer,
  type DiagramRequest,
  type DiagramTheme,
} from "./renderer.ts";
import { mermaidProblem } from "./mermaidProblem.ts";

/**
 * The settings every drawing is made with: the part of Mermaid's configuration this adapter sets.
 */
export interface MermaidSettings {
  readonly startOnLoad: false;
  readonly securityLevel: "strict";
  readonly htmlLabels: false;
  readonly theme: "default" | "dark";
  readonly darkMode: boolean;
  readonly deterministicIds: true;
  readonly maxTextSize: number;
  readonly maxEdges: number;
  readonly suppressErrorRendering: true;
  readonly logLevel: "fatal";
  readonly secure: string[];
}

/**
 * What the adapter uses of the library: its configuration and its drawing.
 */
export interface MermaidLibrary {
  initialize: (config: MermaidSettings) => void;
  render: (id: string, text: string) => Promise<{ svg: string; diagramType: string }>;
}

/**
 * Loads the library, the first time a diagram is drawn.
 */
export type MermaidLoader = () => Promise<MermaidLibrary>;

/**
 * The most characters of source Mermaid draws (its `maxTextSize`): the Mermaid block's own limit.
 */
export const MERMAID_TEXT_LIMIT = 50_000;

/**
 * The most lines between shapes Mermaid draws in one diagram (its `maxEdges`).
 */
export const MERMAID_EDGE_LIMIT = 500;

/**
 * The settings a diagram's front matter or directives may never change: Mermaid's own list, what
 * keeps labels as text and the drawing the same on every run, and the raw style a diagram could
 * otherwise bring (#1412): `themeCSS`, written into the drawing's style as it is given, and the
 * font families, written into it inside a declaration. Mermaid checks only that their braces
 * balance, so a `%%{init}%%` directive could load a font or a sheet from an address through them;
 * locked, they are dropped before the drawing is made, and `drawnSvgProblem` stays behind them.
 */
export const LOCKED_SETTINGS: readonly string[] = Object.freeze([
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "maxEdges",
  "suppressErrorRendering",
  "htmlLabels",
  "deterministicIds",
  "logLevel",
  "themeCSS",
  "fontFamily",
  "altFontFamily",
]);

/**
 * The settings a drawing in `theme` is made with.
 */
export function mermaidSettings(theme: DiagramTheme): MermaidSettings {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    htmlLabels: false,
    theme: theme === "dark" ? "dark" : "default",
    darkMode: theme === "dark",
    deterministicIds: true,
    maxTextSize: MERMAID_TEXT_LIMIT,
    maxEdges: MERMAID_EDGE_LIMIT,
    suppressErrorRendering: true,
    logLevel: "fatal",
    secure: [...LOCKED_SETTINGS],
  };
}

/**
 * The library as the page bundles it: Mermaid's default export, imported the first time.
 */
const IMPORT_MERMAID: MermaidLoader = async () => (await import("mermaid")).default;

/**
 * Draws Mermaid diagrams, one at a time.
 */
export class MermaidRenderer implements DiagramRenderer {
  readonly language = "mermaid";
  readonly #load: MermaidLoader;
  #library: Promise<MermaidLibrary> | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #drawn = 0;

  constructor(load: MermaidLoader = IMPORT_MERMAID) {
    this.#load = load;
  }

  /**
   * Draws `request.source` in `request.theme` once every drawing asked for before it is done.
   */
  draw(request: DiagramRequest): Promise<DiagramOutcome> {
    const drawing = this.#queue.then(() => this.#drawNow(request));
    // A drawing that rejects does not stop the ones after it; its caller hears the rejection.
    this.#queue = Promise.allSettled([drawing]);
    return drawing;
  }

  /**
   * The library, loaded once; a load that failed is tried again by the next drawing.
   */
  async #loadedLibrary(): Promise<MermaidLibrary> {
    this.#library ??= this.#load();
    try {
      return await this.#library;
    } catch (error) {
      this.#library = null;
      throw new IOError({
        message: "The diagram library could not be loaded",
        part: "page",
        cause: error,
      });
    }
  }

  /**
   * Draws one diagram now.
   */
  async #drawNow(request: DiagramRequest): Promise<DiagramOutcome> {
    if (request.source.trim() === "") {
      return { ok: false, problem: diagramProblem("The diagram has no source yet") };
    }
    if (request.source.length > MERMAID_TEXT_LIMIT) {
      return {
        ok: false,
        problem: diagramProblem(
          `The source is longer than ${MERMAID_TEXT_LIMIT.toLocaleString("en-US")} characters`,
        ),
      };
    }
    const library = await this.#loadedLibrary();
    library.initialize(mermaidSettings(request.theme));
    this.#drawn += 1;
    let drawn: { svg: string; diagramType: string };
    try {
      drawn = await library.render(`notorious-diagram-${this.#drawn}`, request.source);
    } catch (error) {
      // The library throws for a source it cannot read: that is the person's problem to see.
      return { ok: false, problem: mermaidProblem(error, request.source) };
    }
    return checked(drawn);
  }
}

/**
 * A drawing the library made, refused when it is not safe to show, else sized.
 */
function checked(drawn: { svg: string; diagramType: string }): DiagramOutcome {
  const problem = drawnSvgProblem(drawn.svg);
  if (problem !== null) return { ok: false, problem };
  const size = drawnSize(drawn.svg);
  if (size === null) return { ok: false, problem: diagramProblem("The drawing has no size") };
  return {
    ok: true,
    diagram: {
      svg: sizedSvg(drawn.svg, size),
      width: size.width,
      height: size.height,
      type: drawn.diagramType,
    },
  };
}
