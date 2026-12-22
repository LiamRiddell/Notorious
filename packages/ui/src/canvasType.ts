/**
 * @module
 * The canvas faces on the board's cards (ADR-0415). The kit's cards draw their text through the
 * chrome's family tokens, `--font-sans` and `--font-mono`; on the board those tokens are pointed at
 * the canvas faces' tokens, `--font-canvas` and `--font-canvas-mono`, so a card whose block names no
 * face draws in Noto Sans and Noto Sans Mono, as the canvas does, and the two measure alike. A block
 * that names a face sets its own family on the card's root (`cardFont`), which this does not touch.
 * The chrome around the board keeps Bricolage Grotesque.
 *
 * ```mermaid
 * flowchart LR
 *   ROOT[":root --font-sans: Bricolage Grotesque"] --> CHROME["Chrome text"]
 *   CANVAS[":root --font-canvas: Noto Sans"] --> SCOPE["[data-board-items] [data-block]"]
 *   SCOPE -->|"--font-sans: var(--font-canvas)"| CARD["A card's text"]
 * ```
 */
import { SELECTION_SCOPE } from "./selection.ts";

/**
 * The attribute every card's root carries on the board: its block's id.
 */
export const CARD_BLOCK_ATTRIBUTE = "data-block";

/**
 * The rule that points the chrome's family tokens at the canvas faces inside each card on the
 * board.
 */
export function canvasTypeCss(): string {
  return `[${SELECTION_SCOPE}] [${CARD_BLOCK_ATTRIBUTE}] { --font-sans: var(--font-canvas); ` +
    `--font-mono: var(--font-canvas-mono); font-family: var(--font-canvas); }`;
}
