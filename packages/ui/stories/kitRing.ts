/**
 * @module
 * Which kit parts draw their focus ring inside their box, and how a focus story reads a ring from
 * a computed `box-shadow`. Every part draws the one outer ring (a gap, then `ring`), except those
 * named here, each with the decision that allows it. A part is added only with its ADR.
 */

/**
 * The parts whose ring is drawn inside, each with the words of the ADR that allows it.
 */
export const INSIDE_RING_PARTS: Readonly<Record<string, string>> = {
  CaptionButton:
    "ADR-0516 decision 2: \"The caption buttons stay flush to the window's corner. [...] Their ring is " +
    "the same ring, a gap of `background` and then `ring`, drawn inside the button's box " +
    '(`focusRingInside`), which the window never cuts"; the problem it answers: "an outer ring on ' +
    'them is cut by 4 px at the top and end of the window".',
};

/**
 * Whether the part named `name` is allowed an inside ring.
 */
export function hasInsideRing(name: string): boolean {
  return Object.hasOwn(INSIDE_RING_PARTS, name);
}

/**
 * Whether `layers` (the parts of a computed `box-shadow`) draw the one ring in color `ring`, inset
 * when `inside` is true and outer when it is false: a gap 2 pixels wide (`focus-ring-gap`), then a
 * ring that reaches 4, so 2 pixels of it show (`focus-ring-width`). A ring of another size, or one
 * with no gap, reads as not drawn, and so does a ring with a second layer of its color beside it.
 */
export function ringDrawn(layers: readonly string[], ring: string, inside: boolean): boolean {
  const reaches = (spread: number) => (layer: string) =>
    layer.includes(` 0px 0px 0px ${spread}px`) && layer.includes("inset") === inside;
  const gap = layers.findIndex((layer) => reaches(2)(layer) && !layer.startsWith(ring));
  const drawn = layers.findIndex((layer) => reaches(4)(layer) && layer.startsWith(ring));
  // The first layer is painted on top, so the gap must come before the ring it cuts.
  const one = layers.filter((layer) => layer.startsWith(ring)).length === 1;
  return one && gap !== -1 && gap < drawn;
}
