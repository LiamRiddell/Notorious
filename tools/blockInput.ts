/**
 * @module
 * The block input rule of the one interaction model (design specification §4.23, ADR-0417): a
 * plugin's block module declares its kind's interaction row and its own actions, and the shared
 * gestures and menus do the rest, so it never handles a press, a double click, a key (Enter
 * among them) or a context menu itself. A block module is a file in a plugin package's `src/`
 * that declares a kind's view or drawing (`BlockKindView<`, `BlockDrawing`) or draws its card
 * (`*Card.tsx`). The rule reads each line with its comments left out; it reads strings as code,
 * since the style scanner cannot follow JSX, so a handler's name in a string is refused too, the
 * safe side. It has no exemption comment (ADR-0044): an input a kind needs becomes a rule of the
 * shared model, never a handler of its own.
 *
 * ```mermaid
 * flowchart LR
 *   FILE["A plugin's block module"] --> SCAN["Comments left out"]
 *   SCAN --> FIND["A press, double click, key or menu handler"]
 *   FIND --> REPORT["file, line, use the kind's row"]
 * ```
 */

/**
 * One place a block module handles input itself.
 */
export interface BlockInputFinding {
  /**
   * The file, relative to the workspace root, with forward slashes.
   */
  readonly file: string;
  /**
   * The line, counted from 1.
   */
  readonly line: number;
  readonly message: string;
}

/**
 * The handlers a block module may not attach: a press, a double click, a key and a context menu,
 * as React props or through `addEventListener`.
 */
const HANDLERS =
  /\b(?:on(?:PointerDown|PointerUp|MouseDown|MouseUp|DoubleClick|ContextMenu|KeyDown|KeyUp|KeyPress)(?:Capture)?|addEventListener)\b/;

/**
 * Code that declares a kind's view or drawing.
 */
const DECLARES_KIND = /\bBlockKindView\s*</;
const DECLARES_DRAWING = /\bBlockDrawing\b/;

/**
 * Whether a workspace path is in a plugin package's source.
 */
function inPluginSource(shown: string): boolean {
  return /^packages\/plugin-[a-z-]+\/src\//.test(shown);
}

/**
 * Whether a file is a block module: in a plugin's source, and a card, or declaring a kind's view
 * or drawing in its code.
 */
export function isBlockModule(shown: string, codeLines: readonly string[]): boolean {
  if (!inPluginSource(shown)) return false;
  if (/Card\.tsx$/.test(shown)) return true;
  return codeLines.some((code) => DECLARES_KIND.test(code) || DECLARES_DRAWING.test(code));
}

/**
 * A source's lines with their comments blanked to spaces, so line numbers hold: block comments
 * (TSDoc among them) and line comments. A `//` inside a string is taken for a comment, which only
 * ever leaves code out of the search for a handler that follows it on the same line.
 */
export function withoutComments(source: string): string[] {
  const blanked = source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  return blanked.split("\n").map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"));
}

/**
 * The lines of a block module that handle input themselves; none for any other file.
 */
export function findBlockInput(shown: string, source: string): BlockInputFinding[] {
  const lines = withoutComments(source);
  if (!isBlockModule(shown, lines)) return [];
  const findings: BlockInputFinding[] = [];
  for (const [index, code] of lines.entries()) {
    const found = HANDLERS.exec(code);
    if (found === null) continue;
    findings.push({
      file: shown,
      line: index + 1,
      message:
        `a block module handles ${found[0]} itself; declare the kind's interaction row and ` +
        "its actions, and let the shared model handle presses, double clicks, keys and menus " +
        "(ADR-0417)",
    });
  }
  return findings;
}
