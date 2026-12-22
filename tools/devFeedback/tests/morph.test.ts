import { assert, assertEquals } from "@std/assert";
import {
  changedProperties,
  collectFollowed,
  LAYOUT_PROPERTIES,
  millisecondsOf,
  MORPH_ELEMENT_CAP,
  MORPH_READ_MILLISECONDS,
  PAINT_PROPERTIES,
} from "../overlay/morph.ts";
Deno.test("morph: only a property read in both looks and different is a change", () => {
  const changes = changedProperties(
    { color: "rgb(0, 0, 0)", paddingTop: "4px", opacity: "1" },
    { color: "rgb(255, 0, 0)", paddingTop: "4px", opacity: "1", boxShadow: "none" },
  );
  assertEquals(changes, [{ property: "color", before: "rgb(0, 0, 0)", after: "rgb(255, 0, 0)" }]);
  assertEquals(changedProperties({}, {}), []);
});

Deno.test("morph: property names that are prototype names are plain keys, never inherited", () => {
  const before = JSON.parse('{"__proto__": "a", "constructor": "b"}');
  const after = JSON.parse('{"__proto__": "c", "constructor": "b", "toString": "x"}');
  const changes = changedProperties(before, after);
  assertEquals(changes.map((change) => change.property), ["__proto__"]);
  assertEquals(changedProperties({}, { toString: "x", constructor: "y" }), []);
});

Deno.test("morph: time tokens read in milliseconds and nothing else is a time", () => {
  assertEquals(millisecondsOf("200ms"), 200);
  assertEquals(millisecondsOf(" 0.3s "), 300);
  assertEquals(millisecondsOf(".5s"), 500);
  for (
    const hostile of [
      "",
      "fast",
      "200",
      "-1s",
      "1e3ms",
      "200ms; x",
      "calc(1s)",
      "1".repeat(50) + "s",
    ]
  ) {
    assertEquals(millisecondsOf(hostile), null, hostile);
  }
});

Deno.test("morph: the paint and layout lists never overlap and the cap is bounded", () => {
  for (const name of LAYOUT_PROPERTIES) assert(!PAINT_PROPERTIES.includes(name), name);
  assert(MORPH_ELEMENT_CAP > 0 && MORPH_ELEMENT_CAP <= 100);
});

Deno.test("morph: the cap is for the whole swap and the read budget is a few milliseconds", () => {
  assertEquals(MORPH_ELEMENT_CAP, 48);
  assert(MORPH_READ_MILLISECONDS > 0 && MORPH_READ_MILLISECONDS <= 8);
});

Deno.test("morph: nothing is collected for no targets, a spent budget or a zero cap", () => {
  assertEquals(collectFollowed([], 48, 10, () => 0), { picked: [], truncated: false });
  const never = { id: "a", element: Object.create(null), color: "red" };
  // A deadline already passed, and a limit of none, collect nothing before any element is touched.
  assertEquals(collectFollowed([never], 48, 5, () => 6), { picked: [], truncated: true });
  assertEquals(collectFollowed([never], 0, 10, () => 0), { picked: [], truncated: true });
});
