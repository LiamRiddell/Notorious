/**
 * @module
 * The popover's brand colors (#221): a name typed is trimmed and must hold 1 to 64 characters,
 * counted as characters and never as halves of one; the swatches drawn are those with a custom
 * hex, the first of each hex, 50 at most, whatever a stale or hostile list holds.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { brandNameProblem, brandSwatches, MAX_BRAND_NAME } from "../colors.ts";

Deno.test("brand name: trimmed, 1 to 64 characters", () => {
  assertEquals(brandNameProblem("Signal"), null);
  assertEquals(brandNameProblem("  Signal  "), null);
  assertEquals(brandNameProblem(""), "Name the color");
  assertEquals(brandNameProblem(" \t "), "Name the color");
  assertEquals(brandNameProblem("a".repeat(MAX_BRAND_NAME)), null);
  assertEquals(brandNameProblem("a".repeat(MAX_BRAND_NAME + 1)), "64 characters at most");
  // Characters outside the first plane count once each.
  assertEquals(brandNameProblem("\u{1D400}".repeat(MAX_BRAND_NAME)), null);
});

Deno.test("brand swatches: custom hexes, each once, 50 at most", async () => {
  const many = Array.from({ length: 60 }, (_, index) => ({
    id: `b${index}`,
    name: `Brand ${index}`,
    hex: `#${index.toString(16).padStart(6, "0")}`,
  }));
  assertEquals(brandSwatches(many).length, 50);
  assertEquals(brandSwatches(undefined), []);
  const twins = [
    { id: "a", name: "Signal", hex: "#ff5a36" },
    { id: "b", name: "Also signal", hex: "#ff5a36" },
    { id: "c", name: "Shout", hex: "#FF5A36" },
    { id: "d", name: "Pink", hex: "pink" },
  ];
  assertEquals(brandSwatches(twins).map((color) => color.id), ["a"]);
  await expectPrototypeUntouched(() =>
    assertEquals(
      brandSwatches(PROTOTYPE_WORDS.map((word) => ({ id: word, name: word, hex: word }))),
      [],
    )
  );
});
