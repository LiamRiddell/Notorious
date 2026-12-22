import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  DRAFT_ALPHA,
  DRAFT_ID,
  draftBlock,
  type DraftContext,
  draftPainter,
  drawDraft,
} from "../src/draftPreview.ts";
import { readoutOf } from "../src/sizeReadout.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A 2D context that records what is done to it, for the parts `drawDraft` uses.
 */
function recordingContext() {
  const done: string[] = [];
  const context: DraftContext = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    globalAlpha: 1,
    save: () => void done.push("save"),
    restore: () => void done.push("restore"),
    translate: (x: number, y: number) => void done.push(`translate ${x} ${y}`),
    scale: (x: number, y: number) => void done.push(`scale ${x} ${y}`),
    fillRect: () => void done.push("fill"),
    strokeRect: () => void done.push("stroke"),
    setLineDash: (dash: Iterable<number>) => void done.push(`dash ${[...dash].join(",")}`),
  };
  return { context, done };
}

Deno.test("draft preview: the block a drag draws is its kind, empty, at the box, in the tool's style", () => {
  const block = draftBlock("shape", { x: 10, y: 20, w: 120, h: 80 }, { shape: "circle" });
  assertEquals(
    [block?.id, block?.kind, block?.x, block?.y, block?.w, block?.h, block?.text],
    [DRAFT_ID, "shape", 10, 20, 120, 80, ""],
  );
  assertEquals(block?.style, { shape: "circle" });
  assertEquals(draftBlock("sticky", { x: 0, y: 0, w: 1, h: 1 }, null)?.style, NO_STYLE);
});

Deno.test("draft preview: a box that is no finite size above zero paints nothing (boundary, hostile)", () => {
  for (const bad of [...NUMERIC_EDGES.filter((edge) => !(edge > 0) || !Number.isFinite(edge)), 0]) {
    assertEquals(draftBlock("shape", { x: 0, y: 0, w: bad, h: 10 }, null), null, String(bad));
    assertEquals(
      draftBlock("shape", { x: bad, y: 0, w: 10, h: 10 }, null) === null,
      !Number.isFinite(bad),
    );
  }
  const events = { drawnStyle: () => null };
  assertEquals(draftPainter(undefined, { x: 0, y: 0, w: 10, h: 10 }, events, FALLBACK_THEME), null);
  assertEquals(draftPainter("shape", null, events, FALLBACK_THEME), null);
  assertEquals(draftPainter("shape", { x: 0, y: 0, w: -1, h: 10 }, {}, FALLBACK_THEME), null);
  assert(draftPainter("shape", { x: 0, y: 0, w: 10, h: 10 }, {}, FALLBACK_THEME) !== null);
});

Deno.test("draft preview: the real block is painted see-through at the zoom, never outlined", () => {
  const { context, done } = recordingContext();
  const painted: number[] = [];
  const paint = () => void painted.push(context.globalAlpha);
  const look = { paint, fill: null, line: "blue" };
  drawDraft(context, { x: 5, y: 6, w: 50, h: 40 }, 2, look);
  assertEquals(done, ["save", "translate 5 6", "scale 2 2", "restore"]);
  assertEquals(painted, [DRAFT_ALPHA]);
});

Deno.test("draft preview: with no block, or a zoom that is no number, the dashed outline is drawn", () => {
  for (const zoom of [1, Number.NaN, 0, -2]) {
    const { context, done } = recordingContext();
    const paint = zoom === 1 ? null : () => {};
    const look = { paint, fill: zoom === 1 ? "rgba(0,0,0,0.2)" : null, line: "blue" };
    drawDraft(context, { x: 0, y: 0, w: 1, h: 1 }, zoom, look);
    assertEquals(done.at(-2), "stroke", String(zoom));
    assertEquals(done.includes("fill"), zoom === 1);
  }
});

Deno.test("draft preview: the size readout names the drawn box beside the pointer", () => {
  const readout = readoutOf({ x: 0, y: 0, w: 120.4, h: 80.6 }, undefined, { x: 120, y: 80 });
  assertEquals(readout?.text, "120 × 81");
  assertEquals(readout?.handle, { x: 120, y: 80 });
  assertEquals(readoutOf({ x: 0, y: 0, w: Number.NaN, h: 1 }, undefined, { x: 0, y: 0 }), null);
});
