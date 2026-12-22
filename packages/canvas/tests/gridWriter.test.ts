/**
 * @module
 * Tests for the grid's writer (../src/gridWriter.ts, #149): each part is written only when it
 * changed, as important, and a second identical write sets nothing.
 */
import { assertEquals } from "@std/assert";
import { type GridWritten, noGridWritten, writeGrid } from "../src/gridWriter.ts";
import type { LiveStyle } from "../src/liveStyle.ts";

/**
 * A live style that records each property it is given.
 */
function recording(): { readonly target: LiveStyle; readonly writes: string[] } {
  const writes: string[] = [];
  const target: LiveStyle = {
    style: {
      setProperty: (name, value, priority) => {
        writes.push(`${name}=${value}${priority === "important" ? "!" : ""}`);
      },
    },
    release: () => {},
  };
  return { target, writes };
}

const GRID: GridWritten = { image: "dots", size: "20px", position: "1px 2px" };

Deno.test("gridWriter: nothing is written before, then all three parts, as important", () => {
  const { target, writes } = recording();
  const written = noGridWritten();
  assertEquals(written, { image: "", size: "", position: "" });
  writeGrid(target, written, GRID);
  assertEquals(writes, [
    "background-image=dots!",
    "background-size=20px!",
    "background-position=1px 2px!",
  ]);
  assertEquals(written, GRID);
});

Deno.test("gridWriter: an unchanged grid writes nothing and a moved one writes only its part", () => {
  const { target, writes } = recording();
  const written = noGridWritten();
  writeGrid(target, written, GRID);
  writes.length = 0;
  writeGrid(target, written, { ...GRID });
  assertEquals(writes, []);
  writeGrid(target, written, { ...GRID, position: "3px 4px" });
  assertEquals(writes, ["background-position=3px 4px!"]);
});

Deno.test("gridWriter: hostile text is written as given and never read as a rule", () => {
  const { target, writes } = recording();
  const written = noGridWritten();
  const hostile = { image: "__proto__", size: "constructor; }", position: "" };
  writeGrid(target, written, hostile);
  assertEquals(writes, ["background-image=__proto__!", "background-size=constructor; }!"]);
  assertEquals(written, hostile);
});
