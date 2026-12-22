/**
 * @module
 * Board schema step 4 to 5: text checklists (#1740, ADR-0453). A line of a text block's text may
 * be a checklist item: its list format is `check` or `checked` where it was `bullet` or `ordered`.
 * A line with neither is a plain line or the item it was, so the step writes only the new number:
 * no block is rewritten, and a board made before opens and exports byte for byte the same.
 */
import { fieldsOf, text } from "@notorious/validation";
import { defineStep } from "../step.ts";

export default defineStep({
  id: "board005TextChecklists",
  from: 4,
  to: 5,
  describe: "text checklists",
  why: "a build that reads only schema 4 knows two list formats, so it would read a checklist " +
    "line as a plain line, draw it with no box, and drop its checked state from every copy and " +
    "every save of the text it made; the number makes that build open the board read only, " +
    "naming the newer format, rather than lose a person's checklist",
  shapes: {
    blocks: {
      before: fieldsOf({ kind: text({ max: 64, min: 1 }) }),
      after: fieldsOf({ kind: text({ max: 64, min: 1 }) }),
    },
  },
  // Nothing to write: a line with no checklist format is what it was.
  migrate: (view) => {
    void view;
  },
});
