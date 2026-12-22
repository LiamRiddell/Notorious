/**
 * The board's eleven backgrounds (#222, ADR-0254): each a ground and a grid dot color in both
 * themes, every value a `#rrggbb`, every ground distinct within its theme, every dot told from its
 * ground, a word for each, and a name read from a set so the names of Object.prototype are none.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  BOARD_BACKGROUND_KEYS,
  BOARD_BACKGROUND_LABELS,
  BOARD_BACKGROUNDS,
  boardGround,
  isBoardBackgroundKey,
} from "../module.ts";

const HEX = /^#[0-9a-f]{6}$/;

/**
 * The relative luminance of a `#rrggbb`, 0 to 1.
 */
function luminance(hex: string): number {
  const channel = (at: number) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

Deno.test("board backgrounds: eleven names, each with a light and a dark ground and dot", () => {
  assertEquals(BOARD_BACKGROUND_KEYS.length, 11);
  assertEquals(new Set(BOARD_BACKGROUND_KEYS).size, 11);
  for (const theme of ["light", "dark"] as const) {
    assertEquals(Object.keys(BOARD_BACKGROUNDS[theme]).sort(), [...BOARD_BACKGROUND_KEYS].sort());
    for (const key of BOARD_BACKGROUND_KEYS) {
      const ground = BOARD_BACKGROUNDS[theme][key];
      assert(HEX.test(ground.ground), `${theme} ${key} ground`);
      assert(HEX.test(ground.dot), `${theme} ${key} dot`);
    }
  }
});

Deno.test("board backgrounds: no two grounds in a theme are the same color", () => {
  for (const theme of ["light", "dark"] as const) {
    const grounds = BOARD_BACKGROUND_KEYS.map((key) => BOARD_BACKGROUNDS[theme][key].ground);
    assertEquals(new Set(grounds).size, grounds.length, theme);
  }
});

Deno.test("board backgrounds: a dot is told from its ground, and black stays darker than white", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const key of BOARD_BACKGROUND_KEYS) {
      const { ground, dot } = BOARD_BACKGROUNDS[theme][key];
      assertNotEquals(ground, dot, `${theme} ${key}`);
      const ratio = (Math.max(luminance(ground), luminance(dot)) + 0.05) /
        (Math.min(luminance(ground), luminance(dot)) + 0.05);
      assert(ratio >= 1.1, `${theme} ${key} dot ${ratio.toFixed(2)}`);
    }
    assert(
      luminance(BOARD_BACKGROUNDS[theme].black.ground) <
        luminance(BOARD_BACKGROUNDS[theme].dark_gray.ground),
      theme,
    );
    assert(
      luminance(BOARD_BACKGROUNDS[theme].dark_gray.ground) <
        luminance(BOARD_BACKGROUNDS[theme].white.ground),
      theme,
    );
  }
});

Deno.test("board backgrounds: a word for each, in sentence case", () => {
  for (const key of BOARD_BACKGROUND_KEYS) {
    const label = BOARD_BACKGROUND_LABELS[key];
    assert(label.length > 0 && label[0] === label[0]?.toUpperCase(), key);
    assert(/^[A-Z][a-z]+( [a-z]+)?$/.test(label), label);
  }
  assertEquals(BOARD_BACKGROUND_LABELS.dark_gray, "Dark gray");
});

Deno.test("board backgrounds: only the eleven names are names, whatever else is passed", () => {
  for (const key of BOARD_BACKGROUND_KEYS) assert(isBoardBackgroundKey(key));
  const hostile: unknown[] = [
    ...PROTOTYPE_WORDS,
    "",
    "White",
    "dark-gray",
    " black",
    "black ",
    "blаck",
    "black​",
    "x".repeat(100_000),
    null,
    undefined,
    7,
    ["black"],
    { toString: () => "black" },
  ];
  for (const value of hostile) {
    assertEquals(isBoardBackgroundKey(value), false, String(value).slice(0, 30));
    assertEquals(boardGround(value, "light"), undefined);
    assertEquals(boardGround(value, "dark"), undefined);
  }
  assertEquals(boardGround("black", "dark"), BOARD_BACKGROUNDS.dark.black);
});
