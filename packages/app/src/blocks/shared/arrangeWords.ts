/**
 * @module
 * What the status line says when an arrange moved nothing, for each way (#191): the selection
 * menu's Arrange rows are dimmed with the same words, and the arranging plugin's handler says
 * them after a run that moved nothing (`@notorious/plugin-arranging`).
 */
import type { ArrangeTarget } from "@notorious/model/blocks";

/**
 * What the status line says when an arrange moved nothing, for each way.
 */
export const NOTHING_TO_ARRANGE: Readonly<Record<ArrangeTarget, string>> = Object.freeze({
  front: "Already at the front",
  back: "Already at the back",
  forward: "Nothing above overlaps the selection",
  backward: "Nothing below overlaps the selection",
});
