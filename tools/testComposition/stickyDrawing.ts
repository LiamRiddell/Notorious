/**
 * @module
 * The sticky drawn in a test process of the canvas (#1544, ADR-0384): the sticky's model part and
 * its drawing, joined to the canvas's table as the page's composition joins them, so a canvas test
 * that draws, hits, fits or paints a sticky as its example card draws it as the app does. Tests
 * import it first as `#sticky-drawing`, only from a `tests/` folder. It sits beside the page's
 * composition, whose `deno.json` takes the page's compiler options, since the canvas draws with the
 * browser's types. The drawing's sizes and fit are handed on for the tests that place by them.
 */
import "../stickyKind.ts";
import { joinBlockDrawings } from "@notorious/canvas";
import { STICKY_DRAWING } from "../../packages/plugin-stickies/src/stickyDrawing.ts";

joinBlockDrawings([STICKY_DRAWING]);

export { STICKY, STICKY_CANVAS_COLOR, STICKY_TEXT } from "../stickyKind.ts";
export {
  cutToWidth,
  STICKY_AUTHOR_ROOM,
  STICKY_AUTHOR_SIZE,
  STICKY_BORDER,
  STICKY_DRAWING,
  STICKY_FIT_SIZES,
  STICKY_INSET,
  STICKY_LEADING,
  STICKY_PADDING,
  STICKY_TAG_ROW,
  stickyAuthorRoom,
  type StickyFit,
  stickyFit,
  stickyPaperColor,
  stickyShowsAuthor,
  stickyTagRoom,
  stickyText,
  WASH_BANDS,
} from "../../packages/plugin-stickies/src/stickyDrawing.ts";
