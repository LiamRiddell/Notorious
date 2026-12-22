/**
 * @module
 * Where the app gets CodeMirror's view and commands (ADR-0167). The page's first script does not
 * carry them: they live in a second script the page brings in the first time an edit needs them.
 * Code that needs them reaches them here, never by importing `@codemirror/view` or
 * `@codemirror/commands` for a value (a `import type` is erased and stays allowed). The state
 * package stays in the first script, because the board's own text handling uses it; the second
 * script is handed that one copy, so both scripts agree on every class.
 *
 * Which source answers is decided when the page is bundled (`source.ts` is the direct import in
 * tests and Storybook, and `scriptedSource.ts` replaces it in the page's bundle), so the first
 * script never contains the libraries it waits for.
 *
 * ```mermaid
 * flowchart LR
 *   NEED["an editor or the edit link"] -->|"loadCodemirror()"| HOST["host.ts"]
 *   HOST --> SOURCE{"source"}
 *   SOURCE -->|"page"| SCRIPT["the second script, by hash"]
 *   SOURCE -->|"tests, Storybook"| DIRECT["direct import"]
 *   HOST -->|"codemirrorNow()"| LIVE["the loaded libraries, or a refusal"]
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import type { CodemirrorHost, CodemirrorSource } from "./hostShape.ts";
import { codemirrorSource } from "./source.ts";

export type { CodemirrorHost, CodemirrorSource, EditorParts } from "./hostShape.ts";

/**
 * Thrown when code that needs CodeMirror runs before it has loaded, or when it could not load.
 */
export class CodemirrorUnavailable extends InvalidOperationError {
  constructor(message: string) {
    super({ message, part: "page" });
    this.name = "CodemirrorUnavailable";
  }
}

/**
 * Brings the libraries in, once: later calls share the answer, and a refused load is tried again
 * on the next call.
 */
export function loadCodemirror(
  source: CodemirrorSource = codemirrorSource,
): Promise<CodemirrorHost> {
  return source.load();
}

/**
 * The libraries, when they have loaded; undefined before that.
 */
export function codemirrorLoaded(
  source: CodemirrorSource = codemirrorSource,
): CodemirrorHost | undefined {
  return source.loaded();
}

/**
 * The libraries, for code that runs only with an editor on screen (and so after the load). Throws
 * a CodemirrorUnavailable that says so when they have not loaded.
 */
export function codemirrorNow(source: CodemirrorSource = codemirrorSource): CodemirrorHost {
  const host = source.loaded();
  if (host === undefined) {
    throw new CodemirrorUnavailable("the editor's libraries have not loaded yet");
  }
  return host;
}
