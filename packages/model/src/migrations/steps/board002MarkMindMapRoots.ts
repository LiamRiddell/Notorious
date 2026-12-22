/**
 * @module
 * Board schema step 1 to 2: mark mind map roots (#1902, ADR-0423). A shape may hold
 * `style.mapRoot`, true for the root of a mind map, and `style.mapLayout`, the layout the map is
 * laid out in. A shape with neither is no root, and every map made before has none, so the step
 * writes only the new number: no block is rewritten, and a board made before opens and exports
 * byte for byte the same.
 */
import { boolean, fieldsOf, oneOf, optional, text } from "@notorious/validation";
import { MAP_LAYOUTS } from "@notorious/protocol";
import { defineStep } from "../step.ts";

export default defineStep({
  id: "board002MarkMindMapRoots",
  from: 1,
  to: 2,
  describe: "mark mind map roots",
  why: "a build that reads only schema 1 would not know a shape's mapRoot or mapLayout, so it " +
    "would draw a map's root as a plain shape and drop both fields from every copy it made",
  shapes: {
    blocks: {
      before: fieldsOf({ kind: text({ max: 64, min: 1 }) }),
      after: fieldsOf({
        "style.mapRoot": optional(boolean()),
        "style.mapLayout": optional(oneOf(MAP_LAYOUTS)),
      }),
    },
  },
  // Nothing to write: a shape with no mark is no root, as every shape was.
  migrate: (view) => {
    void view;
  },
});
