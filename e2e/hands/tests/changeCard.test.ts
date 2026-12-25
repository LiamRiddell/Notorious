/**
 * How the outline of a removed block (#4329) and a focus ring (#4440) are read from pictures.
 */
import { assertEquals, assertThrows } from "@std/assert";
import type { Picture } from "../../../tools/smoke/pictureFile.ts";
import { ScenarioError } from "../../runner/gherkin.ts";
import { dashesAlong, ringIn } from "../changeCard.ts";

/**
 * A white picture of `side` by `side` pixels, black where `inked` says so.
 */
function picture(side: number, inked: (x: number, y: number) => boolean): Picture {
  const pixels = Uint8Array.from(
    { length: side * side * 4 },
    (_, at) => {
      const pixel = Math.floor(at / 4);
      return at % 4 < 3 && inked(pixel % side, Math.floor(pixel / side)) ? 0 : 255;
    },
  );
  return { width: side, height: side, step: 1, keptWidth: side, keptHeight: side, pixels };
}

/**
 * Whether the pixel is on an edge of a picture 20 pixels wide.
 */
const onEdge = (x: number, y: number) => x === 0 || y === 0 || x === 19 || y === 19;

Deno.test("dashes: counted along each edge, one for a solid edge and none for no edge", () => {
  assertEquals(dashesAlong(picture(20, (x, y) => onEdge(x, y) && (x + y) % 4 < 2)), [5, 5, 5, 5]);
  assertEquals(dashesAlong(picture(20, onEdge)), [1, 1, 1, 1]);
  assertEquals(dashesAlong(picture(20, () => false)), [0, 0, 0, 0]);
  assertEquals(dashesAlong(picture(20, () => true)), [0, 0, 0, 0]);
  assertEquals(dashesAlong(picture(20, (_, y) => y === 0)), [1, 1, 0, 1]);
});

/**
 * A line of letters in the middle of a picture 20 pixels wide, from `left` on.
 */
const lettersFrom = (left: number) => (x: number, y: number) =>
  x >= left && x < 16 && y >= 8 && y < 12 && x % 2 === 0;

Deno.test("focus ring: whole on every side, over no letter when it stands clear of them", () => {
  const letters = lettersFrom(4);
  const rest = picture(20, letters);
  const focused = picture(20, (x, y) => letters(x, y) || onEdge(x, y));
  assertEquals(ringIn(rest, focused), { sides: [1, 1, 1, 1], crossed: 0 });
});

Deno.test("focus ring: each pixel of a letter it is drawn over is counted", () => {
  const letters = lettersFrom(0);
  const rest = picture(20, letters);
  // Over a letter the ring takes another color than the letter had.
  const focused = picture(20, (x, y) => onEdge(x, y) ? !letters(x, y) : letters(x, y));
  assertEquals(ringIn(rest, focused).crossed, 4);
});

Deno.test("focus ring: none drawn has no side, and a missing side is told", () => {
  const rest = picture(20, lettersFrom(4));
  assertEquals(ringIn(rest, rest), { sides: [0, 0, 0, 0], crossed: 0 });
  const blank = picture(20, () => false);
  const open = picture(20, (x, y) => onEdge(x, y) && y !== 0);
  assertEquals(ringIn(blank, open).sides, [0.1, 0.95, 1, 0.95]);
});

Deno.test("focus ring: pictures of different sizes are refused", () => {
  const [small, large] = [picture(20, () => false), picture(21, () => false)];
  assertThrows(() => ringIn(small, large), ScenarioError, "not of one place");
});
