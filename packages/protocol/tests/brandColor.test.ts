/**
 * @module
 * Tests of a brand color's shape as it travels (#221, ADR-0182): ids as a block's, names of 1 to
 * 64 plain characters with no hidden characters or spaces at the ends, the hex in lower case with
 * six digits, at most 50 in a vault, and names compared in any case and look-alike letter.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  BRAND_COLOR,
  BRAND_COLOR_ID,
  BRAND_COLOR_NAME,
  BRAND_COLORS,
  brandColorNamed,
  MAX_BRAND_COLOR_NAME,
  MAX_BRAND_COLORS,
} from "../module.ts";

Deno.test("brand color: names of 1 to 64 plain characters", () => {
  for (const name of ["Ink", "x", "x".repeat(MAX_BRAND_COLOR_NAME), "Sea green", "Ölçü", "a b"]) {
    assert(check(BRAND_COLOR_NAME, name).ok, name);
  }
  // Empty, too long, spaces at the ends, controls, zero-width and direction overrides are refused.
  for (
    const name of [
      "",
      "x".repeat(MAX_BRAND_COLOR_NAME + 1),
      " Ink",
      "Ink ",
      "In\nk",
      "In​k",
      "‮knI",
      "Ink⁦",
      "\ud800",
    ]
  ) {
    assert(!check(BRAND_COLOR_NAME, name).ok, JSON.stringify(name));
  }
});

Deno.test("brand color: prototype words are ordinary ids and names", () => {
  for (const word of PROTOTYPE_WORDS.filter((one) => /^[A-Za-z0-9_-]{1,64}$/.test(one))) {
    assert(check(BRAND_COLOR, { id: word, name: word, hex: "#112233" }).ok, word);
  }
  assert(check(BRAND_COLOR_ID, "__proto__").ok);
  assert(!check(BRAND_COLOR_ID, "a.b").ok);
  assert(!check(BRAND_COLOR_ID, "x".repeat(65)).ok);
});

Deno.test("brand color: the hex is six digits in lower case", () => {
  assert(check(BRAND_COLOR, { id: "a", name: "Ink", hex: "#0a1b2c" }).ok);
  for (
    const hex of ["#0A1B2C", "#abc", "0a1b2c", "#0a1b2c80", "red", "rgb(1,2,3)", "", "#０a1b2c"]
  ) {
    assert(!check(BRAND_COLOR, { id: "a", name: "Ink", hex }).ok, hex);
  }
  // An extra field is refused, as every message's is.
  assert(!check(BRAND_COLOR, { id: "a", name: "Ink", hex: "#000000", z: "V1" }).ok);
});

Deno.test("brand color: a vault keeps at most 50", () => {
  const colors = Array.from(
    { length: MAX_BRAND_COLORS + 1 },
    (_, index) => ({ id: `c${index}`, name: `Color ${index}`, hex: "#000000" }),
  );
  assert(check(BRAND_COLORS, colors.slice(0, MAX_BRAND_COLORS)).ok);
  assert(!check(BRAND_COLORS, colors).ok);
});

Deno.test("brand color: names that read the same are one name", () => {
  const colors = [
    { id: "ink", name: "Ink", hex: "#111111" },
    { id: "sea", name: "Sea", hex: "#2e8b57" },
  ];
  assertEquals(brandColorNamed(colors, "INK")?.id, "ink");
  // A Cyrillic І reads as a Latin I.
  assertEquals(brandColorNamed(colors, "Іnk")?.id, "ink");
  assertEquals(brandColorNamed(colors, "Ink", "ink"), undefined);
  assertEquals(brandColorNamed(colors, "Inks"), undefined);
});
