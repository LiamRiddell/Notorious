/**
 * @module
 * The comment box's state: where it sits in what the open panel leaves of the window, and the words
 * about the picked element.
 */
import type { FeedbackCapture } from "../schema.ts";
import { aboutWordsOf } from "./canvasItems.ts";
import { boxPosition } from "./overlayHelpers.ts";
import type { OverlayViewState } from "./kit/overlayView.tsx";

/**
 * The comment box for `capture`, placed inside `area` so it never covers the panel.
 */
export function boxStateOf(
  capture: FeedbackCapture,
  area: { readonly width: number; readonly height: number },
  id: number,
  text: string,
): NonNullable<OverlayViewState["box"]> {
  const place = boxPosition(capture.element.box, area.width, area.height);
  const words = aboutWordsOf(capture);
  return { id, about: words.label, detail: words.detail, left: place.left, top: place.top, text };
}
