/**
 * @module
 * The mind map root fixture (#1902, ADR-0423), kept beside the other fixtures: a root pill as the
 * rail's Mind map tile places it.
 */
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * The mind map root board (#1902): one root pill, "Topic", marked as a mind map's root as the
 * rail's Mind map tile places it, whose plus circles add a child each way.
 */
export function mindMapRootBoard(): HarnessBoard {
  // The root's look is the tile's: a pill with no fill, edged 2 in violet, marked as the root.
  return {
    blocks: [
      note({
        id: "map-root",
        kind: "shape",
        x: 0,
        y: 0,
        w: 160,
        h: 56,
        text: "Topic",
        style: {
          fill: "none",
          shape: "round_rectangle",
          cornerRadius: 28,
          border: "violet",
          borderWidth: 2,
          mapRoot: true,
          mapLayout: "two_sided",
        },
      }),
    ],
    connectors: [],
    results: [],
  };
}
