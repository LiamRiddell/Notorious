/**
 * @module
 * Whether a press on a block that links somewhere follows the link (#1253, ADR-0119 addendum).
 * On a board that is only being viewed (read-only, or presenting) one click follows it. While the
 * board is edited a click keeps its ordinary meaning (select, drag, edit the text), Ctrl+click
 * (Cmd+click on macOS) included, which adds the block to the selection as Shift does (rule M3 of
 * the interaction model, ADR-0417): a link is followed from its own action there, its Open row,
 * Enter or the link badge. A press that became a drag or a pinch, one that landed in text being
 * edited, and one with Shift or Alt held are never a follow, so selecting, moving and typing are
 * never broken by a link.
 *
 * ```mermaid
 * flowchart TD
 *   PRESS["A press ends on a block"] --> LINKED{"Does the block link?"}
 *   LINKED -->|"no"| SELECT["Select: the ordinary press"]
 *   LINKED -->|"yes"| CLICK{"Still, in no text being edited,<br/>no Shift or Alt?"}
 *   CLICK -->|"no"| SELECT
 *   CLICK -->|"yes"| VIEWING{"Viewing or presenting?"}
 *   VIEWING -->|"yes"| FOLLOW["Follow"]
 *   VIEWING -->|"editing, Ctrl or not"| SELECT
 * ```
 */

/**
 * What kind of press ended: a still click, or one that turned into a drag or a pinch.
 */
export type LinkPressKind = "click" | "drag" | "pinch";

/**
 * What the decision reads of a press that ended on a block.
 */
export interface LinkClickContext {
  /**
   * Whether the block links somewhere.
   */
  readonly linked: boolean;
  /**
   * Whether the board is only being viewed: read-only, or presenting.
   */
  readonly viewing: boolean;
  /**
   * Ctrl on Windows and Linux, Command on macOS.
   */
  readonly command: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  /**
   * Whether the press landed in the block's text while it is being edited.
   */
  readonly editingText: boolean;
  /**
   * Whether the press stayed a click, or became a drag or a pinch.
   */
  readonly press: LinkPressKind;
}

/**
 * What a press on a block does about its link.
 */
export type LinkClickAction = "follow" | "select";

/**
 * Whether the press follows the block's link or is the ordinary press. Anything that is not a
 * linked block, a still click with no Shift or Alt outside text being edited is `select`.
 */
export function linkClickAction(context: LinkClickContext): LinkClickAction {
  if (!context.linked || context.press !== "click" || context.editingText) return "select";
  if (context.shift || context.alt) return "select";
  // Ctrl adds to the selection while the board is edited, never follows (ADR-0417 M3).
  return context.viewing ? "follow" : "select";
}
