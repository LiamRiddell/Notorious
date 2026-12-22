/**
 * @module
 * Copy style and Paste style for lines (#1901, the reference whiteboard's Ctrl+Alt+C and Ctrl+Alt+V
 * on a connector): a copy is the style a line shows, its color, width, pattern, caps, shape, jumps
 * and opacity, each with its default where the line sets none, so pasting onto a line that carries
 * its own values replaces them whole; a paste is one `board.connector.style` for every line it
 * reaches, so one undo step. The flow animation and the route around blocks are not part of a
 * line's look in the reference whiteboard, and neither is copied. A copy made by another build,
 * naming a field this build does not copy or a value that is no text or number, pastes without it.
 *
 * ```mermaid
 * flowchart LR
 *   LINE["The first selected line"] --> COPY["copiedLineStyle: eight fields, defaults filled"]
 *   COPY --> KEPT["Board store: styleClipboard, kind connector"]
 *   KEPT --> PASTE["pastedLineStyle: the fields this build pastes"]
 *   PASTE -->|"board.connector.style { ids, patch }"| ONE["One change, one undo step"]
 * ```
 */
import type { CopiedStyle } from "@notorious/commands";
import { type ConnectorStyle, resolveConnectorStyle } from "@notorious/model/blocks";

/**
 * The line style fields a copy keeps, in the order the toolbar shows them.
 */
export const COPIED_LINE_FIELDS = Object.freeze(
  ["color", "width", "stroke", "startCap", "endCap", "shape", "jumps", "opacity"] as const,
);

/**
 * The style a line shows: each field Copy style keeps, the default where it sets none.
 */
export function copiedLineStyle(style: ConnectorStyle | undefined): CopiedStyle {
  const resolved = resolveConnectorStyle(style);
  const copied: Record<string, string | number> = {};
  for (const field of COPIED_LINE_FIELDS) copied[field] = resolved[field];
  return Object.freeze(copied);
}

/**
 * The patch a kept line style sets: only its own fields this build copies, only a text or a
 * number each, so a field that is not one of them, a prototype name or an object is left out.
 */
export function pastedLineStyle(style: Readonly<Record<string, unknown>>): CopiedStyle {
  const patch: Record<string, string | number> = {};
  for (const field of COPIED_LINE_FIELDS) {
    const value = Object.getOwnPropertyDescriptor(style, field)?.value;
    if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) {
      patch[field] = value;
    }
  }
  return Object.freeze(patch);
}
