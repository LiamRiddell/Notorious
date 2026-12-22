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
 * Whether one of `layers` (the parts of a computed `box-shadow`) is a ring of color `ring`, inset
 * when `inside` is true and outer when it is false.
 */
export function ringDrawn(layers: readonly string[], ring: string, inside: boolean): boolean {
  return layers.some((layer) => layer.startsWith(ring) && layer.includes("inset") === inside);
}
