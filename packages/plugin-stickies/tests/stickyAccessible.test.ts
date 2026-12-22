/**
 * @module
 * What a screen reader hears after a sticky's text (#1888): the name of its color. Hostile: a
 * color the sticky does not take, a brand color, prototype words, no style at all.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { stickyAccessibleSummary } from "../src/stickyView.ts";

/**
 * A sticky with the style fields a test sets.
 */
function sticky(style: Partial<SceneBlock["style"]>): SceneBlock {
  return {
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 199,
    h: 228,
    title: "",
    text: "Book the trains",
    parent: null,
    collapsed: false,
    z: "s",
    locked: false,
    lockedBy: null,
    style: { ...NO_STYLE, ...style },
  };
}

Deno.test("sticky: its color's name follows its text", () => {
  assertEquals(stickyAccessibleSummary(sticky({ fill: "light_pink" })), "Light pink");
  assertEquals(stickyAccessibleSummary(sticky({ fill: "cyan" })), "Cyan");
});

Deno.test("sticky: a sticky with no color is the default yellow", () => {
  assertEquals(stickyAccessibleSummary(sticky({})), "Light yellow");
});

Deno.test("sticky: a brand color or a color it does not take has no name to say", () => {
  assertEquals(stickyAccessibleSummary(sticky({ fill: "#12ab34" })), "");
  assertEquals(stickyAccessibleSummary(sticky({ fill: "not_a_color" })), "");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(stickyAccessibleSummary(sticky({ fill: word })), "", word);
  }
});
