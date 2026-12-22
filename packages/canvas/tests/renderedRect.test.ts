/**
 * @module
 * The rectangle a block takes as drawn (#769, ADR-0159): a collapsed card is its 40 header at its
 * own width, never taller than the card; a measured size wins once the card layer has drawn it; a
 * kind that grows with its content is at least its stored height while expanded. Hostile and edge
 * sizes (zero, negative, NaN, infinite, the largest double) fall back rather than spread.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  collapsedHeight,
  collapsedResizeHeight,
  FOLDED_STRIP_HEIGHT,
  renderedRect,
} from "../module.ts";

const card = { x: 10, y: 20, w: 320, h: 240, collapsed: false };
const plain = { growsWithContent: false };

Deno.test("rendered rect: a collapsed card is its header row at its own width", () => {
  assertEquals(FOLDED_STRIP_HEIGHT, 40);
  assertEquals(renderedRect({ ...card, collapsed: true }, plain), { x: 10, y: 20, w: 320, h: 40 });
  // The stored size is the card's still: expanding gives it back.
  assertEquals(renderedRect(card, plain), { x: 10, y: 20, w: 320, h: 240 });
});

Deno.test("rendered rect: a collapsed card smaller than the strip is never grown", () => {
  assertEquals(collapsedHeight(40), 40);
  assertEquals(collapsedHeight(41), 40);
  assertEquals(renderedRect({ ...card, h: 30, collapsed: true }, plain).h, 30);
});

Deno.test("rendered rect: what the card layer measured wins", () => {
  // The kit's collapsed header, measured.
  assertEquals(renderedRect({ ...card, collapsed: true }, { ...plain, height: 58 }).h, 58);
  assertEquals(renderedRect(card, { ...plain, height: 180, width: 140 }), {
    x: 10,
    y: 20,
    w: 140,
    h: 180,
  });
});

Deno.test("rendered rect: a kind that grows with its content is at least its stored height", () => {
  const grows = { growsWithContent: true };
  assertEquals(renderedRect(card, { ...grows, height: 180 }).h, 240);
  assertEquals(renderedRect(card, { ...grows, height: 400 }).h, 400);
  assertEquals(renderedRect(card, grows).h, 240);
  // Collapsed, it is its header whatever its content needs.
  assertEquals(renderedRect({ ...card, collapsed: true }, grows).h, 40);
});

Deno.test("rendered rect: hostile: sizes that are no length fall back, never spread", () => {
  for (const edge of NUMERIC_EDGES) {
    const rect = renderedRect({ ...card, collapsed: true }, {
      ...plain,
      height: edge,
      width: edge,
    });
    const usable = Number.isFinite(edge) && edge > 0;
    assertEquals(rect.h, usable ? edge : 40, String(edge));
    assertEquals(rect.w, usable ? edge : 320, String(edge));
    const header = collapsedHeight(edge);
    assertEquals(header, usable ? Math.min(40, edge) : 40, String(edge));
  }
});

Deno.test("rendered rect: a collapsed card resized keeps its stored height (#1377)", () => {
  // Width only: the header is asked for at its own height, so the stored height stays.
  assertEquals(collapsedResizeHeight(240, 40, 40), 240);
  // Scaled with a group: the stored height scales as the header did.
  assertEquals(collapsedResizeHeight(240, 40, 60), 360);
  assertEquals(collapsedResizeHeight(240, 40, 20), 120);
  // Never below a unit, however far down a group is scaled.
  assertEquals(collapsedResizeHeight(240, 40, 0.01), 1);
});

Deno.test("rendered rect: a collapsed resize with sizes that are not sizes keeps the stored one", () => {
  for (const edge of NUMERIC_EDGES) {
    const kept = collapsedResizeHeight(240, 40, edge);
    const usable = Number.isFinite(edge) && edge > 0 && Number.isFinite(edge / 40);
    if (!usable) assertEquals(kept, 240, `resized to ${edge}`);
    else assertEquals(Number.isFinite(kept) && kept >= 1, true, `resized to ${edge}`);
    assertEquals(collapsedResizeHeight(240, edge, 40) >= 1, true, `drawn at ${edge}`);
  }
  assertEquals(collapsedResizeHeight(Number.NaN, 40, 40), Number.NaN);
  assertEquals(collapsedResizeHeight(0, 40, 60), 0);
});
