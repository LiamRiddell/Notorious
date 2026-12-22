/**
 * @module
 * The status chip a selected block carries (#1898, blocks K12): inside its bottom start corner, 20
 * pixels tall and as wide as its word, the same size on screen at every zoom, left out of a block
 * too small to hold it, never outside the block's bounds, and drawn in the look it is given.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  drawStatusChips,
  STATUS_CHIP_GAP,
  STATUS_CHIP_HEIGHT,
  statusChipRect,
  statusChipWidth,
} from "../src/statusChips.ts";

const LOOK = { fill: "#fef5d6", ink: "#8a5a00", font: "monospace" };

Deno.test("status chip: its width is its word's, its padding each side", () => {
  // Three monospace characters of 12 px at 0.6 em, 8 px padding each side.
  assertEquals(statusChipWidth("Alt"), Math.ceil(3 * 12 * 0.6) + 16);
  assert(statusChipWidth("") > 0);
  assert(statusChipWidth("Alt text") > statusChipWidth("Alt"));
});

Deno.test("status chip: inside the bottom start corner, the same size at every zoom", () => {
  const chip = { rect: { x: 100, y: 200, w: 400, h: 300 }, text: "Alt" };
  for (const zoom of [0.5, 1, 2, 4]) {
    const camera = { x: 0, y: 0, zoom };
    const box = statusChipRect(chip, camera);
    assert(box !== null, `zoom ${zoom}`);
    assertEquals([box.w, box.h], [statusChipWidth("Alt"), STATUS_CHIP_HEIGHT]);
    // Inside the block: its left edge plus the gap, its bottom edge less the gap and the chip.
    assertEquals(box.x, Math.round(100 * zoom + STATUS_CHIP_GAP));
    assertEquals(box.y, Math.round(500 * zoom - STATUS_CHIP_GAP - STATUS_CHIP_HEIGHT));
    assert(box.x >= 100 * zoom && box.x + box.w <= (100 + 400) * zoom);
    assert(box.y >= 200 * zoom && box.y + box.h <= 500 * zoom);
  }
  // The camera's offset moves it with the block.
  const moved = statusChipRect(chip, { x: 50, y: 50, zoom: 1 });
  assertEquals(moved?.x, 50 + STATUS_CHIP_GAP);
});

Deno.test("status chip: a block too small on screen to hold it carries none", () => {
  const chip = { rect: { x: 0, y: 0, w: 400, h: 300 }, text: "Alt" };
  assertEquals(statusChipRect(chip, { x: 0, y: 0, zoom: 0.05 }), null, "20 by 15 on screen");
  assertEquals(statusChipRect(chip, { x: 0, y: 0, zoom: 0.1 }), null, "40 wide is too narrow");
  assert(statusChipRect(chip, { x: 0, y: 0, zoom: 0.2 }) !== null, "80 by 60 holds it");
  // Wide but not tall enough, and the other way.
  assertEquals(
    statusChipRect({ ...chip, rect: { x: 0, y: 0, w: 4_000, h: 20 } }, { x: 0, y: 0, zoom: 1 }),
    null,
  );
  assertEquals(
    statusChipRect({ ...chip, rect: { x: 0, y: 0, w: 20, h: 4_000 } }, { x: 0, y: 0, zoom: 1 }),
    null,
  );
});

Deno.test("hostile: a chip with a hostile box, camera or word is placed or left out, never thrown on", () => {
  for (const edge of NUMERIC_EDGES) {
    for (const rect of [{ x: edge, y: 0, w: 300, h: 300 }, { x: 0, y: 0, w: edge, h: edge }]) {
      const box = statusChipRect({ rect, text: "Alt" }, { x: 0, y: edge, zoom: 1 });
      if (box !== null) assert(Number.isFinite(box.x) && Number.isFinite(box.y));
    }
    const zoomed = statusChipRect(
      { rect: { x: 0, y: 0, w: 300, h: 300 }, text: "Alt" },
      { x: 0, y: 0, zoom: edge },
    );
    if (zoomed !== null) assert(Number.isFinite(zoomed.x) && Number.isFinite(zoomed.y));
  }
  for (const text of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "<script>", "\u202e"]) {
    assert(statusChipWidth(text) > 0, text);
  }
});

Deno.test("status chip: drawn as a fully rounded pill with its word in the look's ink", () => {
  const calls: string[] = [];
  const sets: Record<string, unknown> = {};
  const drawn = Reflect.construct(Object, []);
  Object.defineProperties(drawn, {
    font: { set: (value: string) => void (sets["font"] = value) },
    textBaseline: { set: (value: string) => void (sets["textBaseline"] = value) },
    textAlign: { set: (value: string) => void (sets["textAlign"] = value) },
    fillStyle: { set: (value: string) => void calls.push(`fillStyle ${value}`) },
  });
  Object.assign(drawn, {
    beginPath: () => void calls.push("beginPath"),
    roundRect: (x: number, y: number, w: number, h: number, radius: number) =>
      void calls.push(`roundRect ${x} ${y} ${w} ${h} ${radius}`),
    fill: () => void calls.push("fill"),
    fillText: (text: string) => void calls.push(`fillText ${text}`),
  });
  const chip = { rect: { x: 0, y: 0, w: 400, h: 300 }, text: "Alt" };
  const home = { x: 0, y: 0, zoom: 1 };
  Reflect.apply(drawStatusChips, undefined, [drawn, [chip], LOOK, home]);
  const width = statusChipWidth("Alt");
  const top = 300 - STATUS_CHIP_GAP - STATUS_CHIP_HEIGHT;
  assertEquals(calls, [
    "beginPath",
    `roundRect ${STATUS_CHIP_GAP} ${top} ${width} ${STATUS_CHIP_HEIGHT} ${STATUS_CHIP_HEIGHT / 2}`,
    "fillStyle #fef5d6",
    "fill",
    "fillStyle #8a5a00",
    "fillText Alt",
  ]);
  assertEquals(sets["font"], "12px monospace");
  // No chips, and a chip too small to hold, draw nothing at all.
  calls.length = 0;
  Reflect.apply(drawStatusChips, undefined, [drawn, [], LOOK, home]);
  Reflect.apply(drawStatusChips, undefined, [drawn, [chip], LOOK, { x: 0, y: 0, zoom: 0.05 }]);
  assertEquals(calls, []);
});
