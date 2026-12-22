import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { BLOCK_DEFINITIONS } from "@notorious/model/blocks";
import { MOST_ZOOMED_SIZE, sizedToZoom } from "../src/editing/entryRequests.ts";

Deno.test("sized to zoom: a click makes a sticky the size it shows at 100%, whatever the zoom", () => {
  // 200 by 200 at 100% shows 200 px; at 15% it is made about 6.7 times larger, as the reference
  // whiteboard's is.
  assertEquals(sizedToZoom("sticky", {}, 1), {});
  assertEquals(sizedToZoom("sticky", {}, 0.15), { width: 1333, height: 1333 });
  // At 400% it would be 50 square, under its smallest width: it is held at 80, still square.
  assertEquals(sizedToZoom("sticky", {}, 4), { width: 80, height: 80 });
  // A flyout's size (a sticky's L) scales the same way.
  assertEquals(sizedToZoom("sticky", { width: 400, height: 400 }, 2), { width: 200, height: 200 });
  // A note scales too, and keeps its smallest size.
  const note = BLOCK_DEFINITIONS.note;
  const tiny = sizedToZoom("note", {}, 100);
  assert((tiny.width ?? 0) >= note.minimumSize.w && (tiny.height ?? 0) >= note.minimumSize.h);
});

Deno.test("sized to zoom: presets, text, drawings and bad zooms are left as they are (boundary, hostile)", () => {
  assertEquals(sizedToZoom("frame", { preset: "a4" }, 0.5), { preset: "a4" });
  assertEquals(sizedToZoom("textBlock", {}, 0.5), {});
  assertEquals(sizedToZoom("__proto__", {}, 0.5), {});
  for (const zoom of NUMERIC_EDGES.filter((edge) => !(edge > 0) || !Number.isFinite(edge))) {
    assertEquals(sizedToZoom("sticky", {}, zoom), {}, String(zoom));
  }
  // A zoom near nothing grows a block at most MOST_ZOOMED_SIZE times its own.
  const far = sizedToZoom("sticky", {}, 1e-9);
  assertEquals(far.width, 200 * MOST_ZOOMED_SIZE);
});
