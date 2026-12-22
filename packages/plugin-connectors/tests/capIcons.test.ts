/**
 * @module
 * The connector cap icons are drawn at the icon set's one line (ADR-0473): the line through each
 * is `ICON_LINE` thick, as Phosphor regular draws, not heavier than the glyphs beside it.
 */
import { assert, assertEquals } from "@std/assert";
import { ICON_LINE } from "@notorious/ui";
import { capDrawing } from "../src/capIcons.ts";

/**
 * The height of the level shape `path` draws: path data is x then y for each point.
 */
function heightOf(path: string): number {
  const numbers = [...path.matchAll(/-?\d+/g)].map((each) => Number(each[0]));
  const heights = numbers.filter((_, index) => index % 2 === 1);
  return Math.max(...heights) - Math.min(...heights);
}

Deno.test("cap icons: a line with no cap is the set's one line thick, at either end", () => {
  for (const end of ["start", "end"] as const) {
    const drawing = capDrawing("none", end);
    assert(drawing.length > 0, end);
    assertEquals(heightOf(drawing), ICON_LINE, end);
  }
});
