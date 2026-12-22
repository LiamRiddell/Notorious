/**
 * @module
 * Board schema step 3 to 4: a drawing's opacity (#1899, ADR-0458). A drawing may hold
 * `style.strokeOpacity`, a number from 0.1 to 1; a drawing with none draws opaque for the pen and
 * at the highlighter's own opacity for the highlighter, as every drawing did. So the step writes
 * only the new number: no block is rewritten, and a board made before opens and exports byte for
 * byte the same.
 */
import { fieldsOf, number, optional, text } from "@notorious/validation";
import { defineStep } from "../step.ts";

export default defineStep({
  id: "board004StrokeOpacity",
  from: 3,
  to: 4,
  describe: "give a drawing an opacity",
  why: "a build that reads only schema 3 would not know a drawing's strokeOpacity, so it would " +
    "draw a faded pen stroke opaque and drop the field from every copy it made",
  shapes: {
    blocks: {
      before: fieldsOf({ kind: text({ max: 64, min: 1 }) }),
      after: fieldsOf({ "style.strokeOpacity": optional(number({ min: 0.1, max: 1 })) }),
    },
  },
  // Nothing to write: a drawing with no opacity draws as every drawing did.
  migrate: (view) => {
    void view;
  },
});
