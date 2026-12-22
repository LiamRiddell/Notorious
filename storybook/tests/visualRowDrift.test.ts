/**
 * @module
 * The visual pass rows of the board (#3492) fail on a value that drifts: the play's checks for a
 * sticky's square corner and its `shadow-sticky` drop, a note card's flat edge and a frame's
 * fill throw when the value read is another. The checks are the pure ones the play calls, so a
 * drift in the page's computed style is the same text or number given here.
 */
import { assertThrows } from "@std/assert";
import { expectColor, expectRadiusIs, expectShadowIs } from "../harness/visualRowPlays.ts";
import { StoryCheckError } from "../harness/assertions.ts";
import { COLOR_TOKENS } from "../../packages/ui/src/colorTokens.ts";

const LIGHT_STICKY_SHADOW = "rgba(30, 28, 20, 0.16) 0px 4px 11px 0px";

Deno.test("visual rows: the sticky's drop holds the token and fails on a drift in any part", () => {
  expectShadowIs(LIGHT_STICKY_SHADOW, LIGHT_STICKY_SHADOW, "the same drop");
  for (
    const drifted of [
      "rgba(30, 28, 20, 0.2) 0px 4px 11px 0px",
      "rgba(30, 28, 20, 0.16) 0px 6px 11px 0px",
      "rgba(30, 28, 20, 0.16) 0px 4px 14px 0px",
      "rgba(0, 0, 0, 0.16) 0px 4px 11px 0px",
      "none",
      "",
    ]
  ) {
    assertThrows(
      () => expectShadowIs(drifted, LIGHT_STICKY_SHADOW, "the sticky's drop"),
      StoryCheckError,
      "the sticky's drop",
    );
  }
});

Deno.test("visual rows: a note card's flat edge fails when a shadow comes back", () => {
  expectShadowIs("none", "none", "flat");
  assertThrows(
    () => expectShadowIs("rgba(10, 10, 10, 0.05) 0px 1px 2px 0px", "none", "the note's edge"),
    StoryCheckError,
  );
});

Deno.test("visual rows: the sticky's corner is square and fails on a rounded one", () => {
  expectRadiusIs(0, 0, "square");
  expectRadiusIs(0.4, 0, "within a pixel");
  for (const drifted of [4, 8, 14, Number.NaN, Number.POSITIVE_INFINITY, -3]) {
    assertThrows(() => expectRadiusIs(drifted, 0, "the corner"), StoryCheckError);
  }
});

Deno.test("visual rows: a new frame's fill is card and a frame made before keeps its region", () => {
  for (const theme of ["light", "dark"] as const) {
    const card = parseInt(COLOR_TOKENS["card"][theme].slice(1), 16);
    const region = parseInt(COLOR_TOKENS["canvas-frame"][theme].slice(1), 16);
    expectColor(card, card, "a new frame");
    expectColor(region, region, "a frame made before");
    assertThrows(() => expectColor(region, card, `a new frame in ${theme}`), StoryCheckError);
    assertThrows(() => expectColor(card, region, `an old frame in ${theme}`), StoryCheckError);
  }
});
