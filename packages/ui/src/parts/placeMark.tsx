/**
 * @module
 * The outline that stands where a block was (#4329): the place of a removed block, or the place a
 * block moved from. It fills its parent, which the caller places and sizes in screen pixels, so
 * the line is the same width at every zoom and a pan can move it by style alone, with no commit.
 *
 * The kit's build has no part for this (its `SelectionFrame` means "selected" and stops at 24 px),
 * so it is made here and reached as `Nui.PlaceMark` (ADR-0686).
 *
 * ```mermaid
 * flowchart LR
 *   PLACE["The caller's box, in screen pixels"] --> MARK["PlaceMark fills it"]
 *   MARK --> LEAVING["leaving: fades out"] --> GONE["The caller takes it away"]
 * ```
 */
import type { ReactNode } from "react";

/**
 * What a place mark takes.
 */
export interface PlaceMarkProps {
  /**
   * The mark's whole name, such as "Old budget, removed". Only a screen reader finds it: the mark
   * shows no words, so say the same in words beside it, as a change card does.
   */
  readonly label: string;
  /**
   * Fades the mark out. The caller takes it away after `duration-fast`.
   */
  readonly leaving?: boolean;
}

/**
 * A dashed outline over the whole of its parent, which must be positioned. It takes neither the
 * pointer nor the keyboard.
 */
export function PlaceMark({ label, leaving = false }: PlaceMarkProps): ReactNode {
  const name = label.trim() === "" ? { "aria-hidden": true } : { role: "img", "aria-label": label };
  return <div className="nui-place-mark" {...name} data-leaving={leaving ? "true" : undefined} />;
}
