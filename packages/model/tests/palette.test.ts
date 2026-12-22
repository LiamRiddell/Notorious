import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  BOARD_COLOR_LIGHT,
  BOARD_COLORS,
  BOARD_INK_LIGHT,
  COLOR_TONES,
  colorLabel,
  DEFAULT_STICKY_COLOR,
  isBoardColor,
  isStickyColor,
  STICKY_COLOR_TONES,
  STICKY_COLORS,
  stickyColorTone,
} from "../blocks.ts";

/**
 * The reference whiteboard's sticky note colors, in the order its Sticky Note API lists them.
 */
const REFERENCE_STICKY_COLORS = [
  "gray",
  "light_yellow",
  "yellow",
  "orange",
  "light_green",
  "green",
  "dark_green",
  "cyan",
  "light_pink",
  "pink",
  "violet",
  "red",
  "light_blue",
  "blue",
  "dark_blue",
  "black",
];

/**
 * Names that must be no color: inherited names, every kind of value, near misses, other cases,
 * look-alike letters and markup.
 */
const NOT_COLORS: readonly unknown[] = [
  ...PROTOTYPE_WORDS,
  ...TEXT_EDGES,
  ...VALUE_EDGES,
  "WHITE",
  "Light_Yellow",
  "light yellow",
  "light-yellow",
  " gray",
  "gray ",
  "gray​",
  "whіte",
  "grаy",
  "#ffffff",
  "red;",
  "<b>red</b>",
];

Deno.test("palette: 23 board colors and the reference whiteboard's 16 sticky colors, each named once", () => {
  assertEquals(BOARD_COLORS.length, 23);
  assertEquals(new Set(BOARD_COLORS).size, 23, "no board color is listed twice");
  assertEquals([...STICKY_COLORS], REFERENCE_STICKY_COLORS);
  assertEquals(new Set(STICKY_COLORS).size, 16);
  for (const name of STICKY_COLORS) assert(isBoardColor(name), `${name} is a board color too`);
  assertEquals(DEFAULT_STICKY_COLOR, "light_yellow");
  assert(Object.isFrozen(BOARD_COLORS) && Object.isFrozen(STICKY_COLORS));
});

Deno.test("palette: every name is lower-case words joined by underscores", () => {
  for (const name of BOARD_COLORS) assert(/^[a-z]+(?:_[a-z]+)?$/.test(name), name);
});

Deno.test("palette: only an exact listed name is a color", () => {
  for (const name of BOARD_COLORS) assert(isBoardColor(name));
  for (const name of STICKY_COLORS) assert(isStickyColor(name));
  for (const value of NOT_COLORS) {
    assertFalse(isBoardColor(value), "no board color");
    assertFalse(isStickyColor(value), "no sticky color");
  }
  const sticky = new Set<string>(STICKY_COLORS);
  for (const name of BOARD_COLORS) {
    if (!sticky.has(name)) {
      assertFalse(isStickyColor(name), `${name} is a board color but no sticky color`);
    }
  }
});

Deno.test("palette: a name reads as a person says it", () => {
  assertEquals(colorLabel("light_yellow"), "Light yellow");
  assertEquals(colorLabel("dark_blue"), "Dark blue");
  assertEquals(colorLabel("pink"), "Pink");
});

Deno.test("palette: every color has a light fill and ink an export can write", () => {
  for (const name of BOARD_COLORS) {
    assert(/^#[0-9a-f]{6}$/.test(BOARD_COLOR_LIGHT[name]), `${name} fill`);
    assert(/^#[0-9a-f]{6}$/.test(BOARD_INK_LIGHT[name]), `${name} ink`);
  }
  assertEquals(Object.keys(BOARD_COLOR_LIGHT).toSorted(), [...BOARD_COLORS].toSorted());
  assertEquals(Object.keys(BOARD_INK_LIGHT).toSorted(), [...BOARD_COLORS].toSorted());
  assert(Object.isFrozen(BOARD_COLOR_LIGHT) && Object.isFrozen(BOARD_INK_LIGHT));
  assertEquals(new Set(Object.values(BOARD_COLOR_LIGHT)).size, 23, "no two names look the same");
});

Deno.test("palette: every sticky color has a kit tone, and the pale ones their own hue's (#1318)", () => {
  assertEquals(Object.keys(STICKY_COLOR_TONES).toSorted(), [...STICKY_COLORS].toSorted());
  const tones = new Set<string>(COLOR_TONES);
  for (const name of STICKY_COLORS) {
    assert(tones.has(STICKY_COLOR_TONES[name]), `${name} has a kit tone`);
    assertEquals(stickyColorTone(name), STICKY_COLOR_TONES[name], name);
  }
  assertEquals(stickyColorTone("light_yellow"), "amber");
  assertEquals(stickyColorTone("pink"), "pink");
  assertEquals(stickyColorTone("light_pink"), "pink");
  assertEquals(stickyColorTone("light_green"), "green");
  assertEquals(stickyColorTone("light_blue"), "blue");
  assertEquals(stickyColorTone("violet"), "violet");
  assertEquals(stickyColorTone("gray"), "neutral");
  assert(Object.isFrozen(COLOR_TONES) && Object.isFrozen(STICKY_COLOR_TONES));
});

Deno.test("palette: anything that is no sticky color is edged in the default sticky's tone (#1318)", () => {
  for (const [index, value] of NOT_COLORS.entries()) {
    assertEquals(stickyColorTone(value), "amber", `not a color ${index}`);
  }
  // Board colors a sticky cannot take are no sticky color either.
  for (const name of ["white", "light_red", "light_violet", "light_cyan"]) {
    assertEquals(stickyColorTone(name), "amber", name);
  }
  assertEquals(stickyColorTone(undefined), "amber");
  assertEquals(stickyColorTone("pink".repeat(100_000)), "amber");
});
