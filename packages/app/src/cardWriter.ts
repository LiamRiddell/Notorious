/**
 * @module
 * Where a card's place is written once it moves: a rule of the document's group of live styles
 * rather than its style attribute, split from the card layer to keep that file small.
 */
import { type LiveStyle, liveStyleGroup } from "@notorious/canvas";
import type { CardElement } from "./kitCards/kitCard.tsx";

/**
 * Where a drawn card's place is written after it is first drawn: a rule of the document's
 * group of live styles, or null on a stand-in with no document to adopt a stylesheet, which is
 * written inline. A card's `style` attribute is never written to move it: the UI kit's stylesheet
 * reads the attribute (`[style*="display: contents"]`), and Chromium styles the whole card again
 * under such a rule for each write, 3 ms a frame for twenty cards moved by others (#1103).
 */
export function placeWriter(element: CardElement): LiveStyle | null {
  const { setAttribute, removeAttribute, ownerDocument } = element;
  if (setAttribute === undefined || ownerDocument === undefined) return null;
  const group = liveStyleGroup(ownerDocument);
  if (group === null) return null;
  return group.styleFor({
    style: element.style,
    id: element.id ?? "",
    setAttribute: (name, value) => setAttribute.call(element, name, value),
    ...(removeAttribute === undefined
      ? {}
      : { removeAttribute: (name: string) => removeAttribute.call(element, name) }),
    ownerDocument,
  });
}
