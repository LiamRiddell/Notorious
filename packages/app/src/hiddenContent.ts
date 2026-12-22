/**
 * @module
 * Frames hiding their contents on the page (#128, ADR-0090), shared by the board controller and
 * the story harness: what the status line says when someone hides a frame while the person drags
 * something inside it. The canvas draws the cover and keeps hidden blocks from every press,
 * marquee and snap, and the selection commands leave them out (selectionSource.ts); hiding is a
 * presentation aid, so agents, search and export still read them.
 */

/**
 * What the status line says when a frame was hidden under a gesture moving what it holds.
 */
export const HIDDEN_MID_GESTURE = "This frame's contents were hidden, so the drag stopped";
