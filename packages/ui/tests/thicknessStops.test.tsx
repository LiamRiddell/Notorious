/**
 * @module
 * The Thickness slider's stops (#216): the ones it is given, rising and none twice, each a
 * thickness it can set; every whole thickness when it is given none; and the stop a thickness now
 * shows at, the nearest, the thinner of two as near.
 */
import { assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardStylePopover, nearestStop, thicknessStops } from "../colors.ts";

const WIDTHS = [1, 2, 3, 4, 6, 8, 12, 16, 24];

Deno.test("thickness stops: the stops given, rising, none twice", () => {
  assertEquals(thicknessStops(WIDTHS), WIDTHS);
  assertEquals(thicknessStops([8, 1, 4, 4]), [1, 4, 8]);
  assertEquals(thicknessStops(undefined).length, 24);
  assertEquals(thicknessStops(undefined)[0], 1);
});

Deno.test("hostile: stops that are no thickness are dropped, all of them gives every whole one", () => {
  assertEquals(thicknessStops([0, -1, 25, Number.NaN, Number.POSITIVE_INFINITY, 2]), [2]);
  assertEquals(thicknessStops([Number.NaN, 1e9]).length, 24);
  assertEquals(thicknessStops([]).length, 24);
});

Deno.test("thickness stops: a thickness shows at its nearest stop, the thinner of two as near", () => {
  assertEquals(nearestStop(WIDTHS, 4), 3);
  assertEquals(nearestStop(WIDTHS, 5), 3, "5 is as near 4 as 6: the thinner");
  assertEquals(nearestStop(WIDTHS, 10), 5, "10 is as near 8 as 12: the thinner");
  assertEquals(nearestStop(WIDTHS, 100), 8);
  assertEquals(nearestStop(WIDTHS, 0), 0);
  assertEquals(nearestStop(WIDTHS, Number.NaN), 0);
});

Deno.test("thickness stops: the slider steps through the stops, reading the thickness", () => {
  const markup = renderToStaticMarkup(
    <BoardStylePopover
      label="Border"
      parts={["thickness"]}
      palette="board"
      color="red"
      thickness={4}
      thicknesses={WIDTHS}
      onPreview={() => {}}
      onCommit={() => {}}
    />,
  );
  assertEquals(/max="8"/.test(markup), true, "nine stops, 0 to 8");
  assertEquals(/data-readout="">4</.test(markup), true, "the readout reads the thickness");
});
