/**
 * @module
 * The harness's stand-in for the core's `solve.tokens` (ADR-0162): the parts the kit's tokenizer
 * finds in each line, with the category Solve Engine gives the few words where the two differ
 * (`miles` is a unit and `hex` a function to Solve, plain names to the kit). The stories check
 * that the editor colors a line by Solve's answer, not the engine's categories, which the Solve
 * worker's own tests cover.
 */
import { kitSpans } from "../../packages/app/src/blocks/note/kitColors.ts";

/**
 * Asks for the parts of `lines` of note `note`, as the core's `solve.tokens` answers.
 */
export type ReadTokens = (
  note: string,
  lines: readonly { readonly line: number; readonly text: string }[],
) => Promise<{
  readonly lines: readonly {
    readonly line: number;
    readonly tokens: readonly {
      readonly from: number;
      readonly to: number;
      readonly category: string;
    }[];
  }[];
}>;

/**
 * The words Solve reads differently from the kit's tokenizer.
 */
const SOLVE_WORDS: ReadonlyMap<string, string> = new Map([
  ["miles", "unit"],
  ["hex", "function"],
]);

/**
 * The kit's categories Solve leaves out of a line's parts.
 */
const LEFT_OUT: ReadonlySet<string> = new Set(["comment", "label"]);

/**
 * The stand-in: each line's parts as Solve gives them.
 */
export function fakeReadTokens(): ReadTokens {
  return (_note, lines) =>
    Promise.resolve({
      lines: lines.map(({ line, text }) => ({
        line,
        tokens: kitSpans(text).filter((span) => !LEFT_OUT.has(span.color)).map((
          span,
        ) => ({
          from: span.from,
          to: span.to,
          category: SOLVE_WORDS.get(text.slice(span.from, span.to)) ??
            span.color,
        })),
      })),
    });
}
