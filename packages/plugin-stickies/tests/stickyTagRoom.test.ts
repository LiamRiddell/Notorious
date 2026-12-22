/**
 * @module
 * A sticky's room for its tags (#231, ADR-0123): a sticky showing chips keeps their row, the
 * canvas's `CHIP_ROW`, below its text, as bottom padding over its own, and one showing none keeps
 * all its height for its text. The chips are the board's tags, which stay the core's (#1592): the
 * row is the same with the tags plugin on or off. Boundary: no chips, an empty list of chips.
 * Hostile: chip names that are prototype words.
 */
import "#plugin-words";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CHIP_ROW, type SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { STICKY_PADDING, STICKY_TAG_ROW } from "../src/stickyDrawing.ts";
import { stickyAuthorBoxStyle, stickyTextHeight } from "../src/stickyFittedText.ts";

/**
 * A sticky 240 units square, with `chips` when given.
 */
function sticky(chips?: SceneBlock["chips"]): SceneBlock {
  return {
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 240,
    h: 240,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(chips === undefined ? {} : { chips }),
  };
}

Deno.test("sticky box: a sticky showing tags keeps their row below its text", () => {
  const tagged = sticky([{ id: "t2", name: "Risk", color: "red" }]);
  assertEquals(STICKY_TAG_ROW, CHIP_ROW, "the row is the canvas's, where the image places chips");
  assertEquals(stickyTextHeight(sticky()), 240);
  assertEquals(stickyTextHeight(tagged), 240 - STICKY_TAG_ROW);
  assertEquals(stickyAuthorBoxStyle(sticky()).paddingBottom, undefined);
  assertEquals(stickyAuthorBoxStyle(tagged).paddingBottom, STICKY_PADDING + STICKY_TAG_ROW);
});

Deno.test("sticky box: no chips and an empty list keep the whole height for the text", () => {
  assertEquals(stickyTextHeight(sticky([])), 240);
  assertEquals(stickyAuthorBoxStyle(sticky([])), {});
});

Deno.test("sticky box: chips named with prototype words keep the same row", () => {
  for (const word of PROTOTYPE_WORDS) {
    const tagged = sticky([{ id: "t", name: word, color: word }]);
    assertEquals(stickyTextHeight(tagged), 240 - STICKY_TAG_ROW, word);
  }
});
