/**
 * @module
 * The stroke popover's thickness field (#202): what it reads as a thickness, and what it refuses.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { readThickness, THICKNESS_PRESETS } from "../colors.ts";

Deno.test("thickness field: a whole 1 to 24, spaces around it allowed", () => {
  assertEquals(readThickness("1"), 1);
  assertEquals(readThickness("24"), 24);
  assertEquals(readThickness(" 8 "), 8);
  assertEquals(readThickness("04"), 4);
  assertEquals(THICKNESS_PRESETS, [1, 2, 4, 8]);
});

Deno.test("hostile: anything else is no thickness", () => {
  const refused = [
    "",
    "   ",
    "0",
    "25",
    "-1",
    "4.5",
    "4px",
    "1e1",
    "0x4",
    "١٢",
    "<script>",
    "8".repeat(10_000),
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  for (const text of refused) assertEquals(readThickness(text), null, JSON.stringify(text));
});
