/**
 * How the outline of a removed block is read from a picture (#4329).
 */
import { assertEquals } from "@std/assert";
import type { Picture } from "../../../tools/smoke/pictureFile.ts";
import { dashesAlong } from "../changeCard.ts";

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
