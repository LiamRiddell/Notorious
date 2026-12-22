/**
 * @module
 * The color of a person or an agent on the board (ADR-0144). Ordinary: a 24-bit color written as
 * `#rrggbb`. Boundary: the color limits. Hostile: numbers that are not 24-bit colors, and a
 * session whose color is read with no page to read the theme from.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { colorText, sessionColor } from "../src/sessionColor.ts";

Deno.test("session color: colors as #rrggbb, black for anything not a 24-bit color", () => {
  assertEquals(colorText(0xff5a36), "#ff5a36");
  assertEquals(colorText(0), "#000000");
  assertEquals(colorText(0xffffff), "#ffffff");
  for (const value of [...NUMERIC_EDGES, -1, 0x1000000, 1.5]) {
    const text = colorText(value);
    assertEquals(/^#[0-9a-f]{6}$/.test(text), true, String(value));
    if (!(Number.isInteger(value) && value >= 0 && value <= 0xffffff)) {
      assertEquals(text, "#000000", String(value));
    }
  }
});

Deno.test("session color: every session, prototype names too, has the same color each time", () => {
  for (const session of ["s1", "", ...PROTOTYPE_WORDS]) {
    const color = sessionColor(session);
    assertEquals(/^#[0-9a-f]{6}$/.test(color), true, session);
    assertEquals(sessionColor(session), color, session);
  }
});
