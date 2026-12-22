/**
 * @module
 * The board's minimap in the app (#141): the view on the board from a camera, block readings
 * coalesced to one per 250 ms while they keep changing, the frame log kept short, the ring as
 * text for stories, and the glass frame with its canvas drawn as the kit's Minimap is.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NUMERIC_EDGES } from "#test-kit";
import {
  BoardMinimap,
  coalesceDelay,
  logFrame,
  MAP_SIZE,
  MINIMAP_COALESCE_MS,
  MINIMAP_SIZE,
  ringText,
  viewOnBoard,
} from "../src/boardMinimap.tsx";

Deno.test("board minimap: the view on the board, at any zoom the camera has", () => {
  assertEquals(viewOnBoard({ x: 10, y: 20, zoom: 2 }, { width: 800, height: 600 }), {
    x: 10,
    y: 20,
    w: 400,
    h: 300,
  });
  for (const zoom of NUMERIC_EDGES) {
    const view = viewOnBoard({ x: 0, y: 0, zoom }, { width: 100, height: 100 });
    assert(Number.isFinite(view.w) && view.w > 0, String(zoom));
  }
});

Deno.test("board minimap: block readings come at most every 250 ms", () => {
  assertEquals(coalesceDelay(1000, Number.NEGATIVE_INFINITY), 0, "the first reading is now");
  assertEquals(coalesceDelay(1000, 900), 150);
  assertEquals(coalesceDelay(1000, 750), 0);
  assertEquals(coalesceDelay(1000, 1000), MINIMAP_COALESCE_MS);
  // A clock that went backwards still waits no longer than the window.
  assertEquals(coalesceDelay(1000, 5000), MINIMAP_COALESCE_MS);
  for (const value of NUMERIC_EDGES) {
    const wait = coalesceDelay(value, 0);
    assert(wait >= 0 && wait <= MINIMAP_COALESCE_MS, String(value));
  }
});

Deno.test("board minimap: the frame log keeps the newest 600 finite costs", () => {
  const log: number[] = [];
  for (let index = 0; index < 700; index++) logFrame(index, log);
  logFrame(Number.NaN, log);
  logFrame(Number.POSITIVE_INFINITY, log);
  assertEquals(log.length, 600);
  assertEquals(log[0], 100);
  assertEquals(log.at(-1), 699);
});

Deno.test("board minimap: the ring as text, or none", () => {
  assertEquals(ringText({ x: 10.4, y: 20.6, w: 4, h: 4 }), "10 21 4 4");
  assertEquals(ringText(null), "");
  assertEquals(ringText({ x: Number.NaN, y: 0, w: 4, h: 4 }), "");
});

Deno.test("board minimap: the kit's glass frame holding the map's canvas", () => {
  const markup = renderToStaticMarkup(
    <BoardMinimap source={null} surface={{ current: null }} revision={3} />,
  );
  assertStringIncludes(markup, 'class="nui-minimap pointer-events-auto"');
  assertStringIncludes(markup, 'class="nui-minimap__map"');
  assertStringIncludes(markup, "<canvas");
  assertStringIncludes(markup, 'aria-label="Board overview"');
  assertStringIncludes(markup, `width:${MINIMAP_SIZE.width}px`);
  assertStringIncludes(markup, `width:${MAP_SIZE.width}px`);
});
