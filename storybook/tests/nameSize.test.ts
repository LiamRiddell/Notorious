import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { StoryCheckError } from "../harness/assertions.ts";
import { HELD_SIZE_ZOOMS } from "../harness/heldSize.ts";
import { expectHeldName, type NameReading, nameSizeProblems } from "../harness/nameSize.ts";

/**
 * A reading of a drawn name, 20 high and 109 wide in 14 pixel type, unless said.
 */
function reading(zoom: number, overrides: Partial<NameReading> = {}): NameReading {
  return { zoom, shown: true, width: 109, height: 20, fontSize: "14px", ...overrides };
}

Deno.test("name size: a name that holds at every zoom passes", () => {
  assertEquals(nameSizeProblems("the name", HELD_SIZE_ZOOMS.map((zoom) => reading(zoom))), []);
});

Deno.test("name size: a name that scales with the zoom fails with the zoom named", () => {
  const scaling = HELD_SIZE_ZOOMS.map((zoom) =>
    reading(zoom, { height: 20 * zoom, fontSize: `${14 * zoom}px` })
  );
  const found = nameSizeProblems("the name", scaling);
  assertStringIncludes(found.join("\n"), "at 400%");
  assertStringIncludes(found.join("\n"), "type size");
  assertThrows(() => expectHeldName("the name", scaling), StoryCheckError);
});

Deno.test("name size: width is held at 100% and 400% only, and a cut name at 25% is allowed", () => {
  assertEquals(
    nameSizeProblems("n", [reading(0.25, { width: 40 }), reading(1), reading(4)]),
    [],
  );
  assertEquals(nameSizeProblems("n", [reading(1), reading(4, { width: 120 })]).length, 1);
  assertEquals(nameSizeProblems("n", [reading(1), reading(4, { width: 109.9 })]), []);
});

Deno.test("name size: drawn on one side of the swap and not the other fails", () => {
  const found = nameSizeProblems("n", [reading(0.34, { shown: false }), reading(0.36), reading(1)]);
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "34%");
});

Deno.test("name size: a name that is never drawn, or an unreadable size, is refused", () => {
  assertEquals(nameSizeProblems("n", []).length, 1);
  assertEquals(nameSizeProblems("n", [reading(1, { shown: false })]).length, 1);
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge) && Math.abs(edge - 20) <= 1) continue;
    assertEquals(
      nameSizeProblems("n", [reading(1), reading(4, { height: edge })]).length >= 1,
      true,
    );
  }
});

Deno.test("name size: a change of type size alone fails with the zoom named", () => {
  const found = nameSizeProblems("n", [reading(1), reading(4, { fontSize: "28px" })]);
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "28px type at 400%");
});

Deno.test("name size: drawn at 34% and not at 36% fails, as the other direction does", () => {
  const found = nameSizeProblems("n", [reading(0.34), reading(0.36, { shown: false }), reading(1)]);
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "drawn at 34% and not drawn at 36%");
});

Deno.test("name size: drawn at 25%, 34% and 36% but gone or empty at 100% and 400% fails", () => {
  const low = [0.25, 0.34, 0.36].map((zoom) => reading(zoom));
  const gone = nameSizeProblems("n", [...low, reading(1, { shown: false }), reading(4)]);
  assertEquals(gone.length, 1);
  assertStringIncludes(gone[0] ?? "", "not drawn at 100%");
  const empty = nameSizeProblems("n", [
    ...low,
    reading(1),
    reading(4, {
      shown: false,
      width: 0,
      height: 0,
    }),
  ]);
  assertEquals(empty.length, 1);
  assertStringIncludes(empty[0] ?? "", "not drawn at 400%");
});
