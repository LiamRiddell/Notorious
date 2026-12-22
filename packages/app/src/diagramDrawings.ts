/**
 * @module
 * What a Mermaid diagram's editor draws its source with (#1412): the board's drawings, through
 * the page's diagram renderer, in the theme on screen, handed to the editor as a React context so
 * it never reaches the board controller or the library. The editor asks for the drawing of the
 * source as typed and holds its diagram while it is open, so the board starts no drawing of the
 * text the edit sends and shows the editor's drawing once the board holds the same text. The
 * board makes the drawings whatever the diagrams plugin's switch (`boardDiagrams.ts`), so this
 * contract is the page's; the plugin's editor reads it through `@notorious/app/plugin`
 * (ADR-0391).
 */
import { createContext } from "react";
import type { DiagramProblem } from "@notorious/diagrams";

/**
 * A drawing of a source as the editor shows it: the page's own `blob:` address of its picture
 * and its natural size, or the problem with the source.
 */
export type SourceDrawing =
  | {
    readonly ok: true;
    readonly url: string;
    readonly width: number;
    readonly height: number;
  }
  | { readonly ok: false; readonly problem: DiagramProblem };

/**
 * The board's drawings as an editor asks for them.
 */
export interface DiagramDrawings {
  /**
   * The drawing of `source` in the theme on screen, made once and shared with the board. Never
   * rejects: a library that cannot run answers its problem.
   */
  draw(source: string): Promise<SourceDrawing>;
  /**
   * Holds diagram `id` while it is edited here; answers the function that lets it go.
   */
  hold(id: string): () => void;
}

/**
 * The board's drawings, or null where no board gives any (a card drawn alone): the editor then
 * shows its source alone and says the drawing is not available.
 */
export const DiagramDrawingsContext = createContext<DiagramDrawings | null>(null);
