/**
 * @module
 * A comment pin across the 35% level of detail swap (#1838, open question 51): a pin is drawn at
 * one size on screen at every zoom and has no card to swap for, so the swap must change nothing
 * about it. The grid its pins thin to when many are in view holds one cell size across 34% and
 * 36%, so no pin is dropped or added there, and a pin's place moves with the camera alone.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { cellLevel } from "../src/pinPlacement.ts";

Deno.test("pin swap: the cell a crowded board thins to is the same at 34% and 36%", () => {
  assertEquals(cellLevel(0.34), cellLevel(0.36));
  assertEquals(cellLevel(0.349), cellLevel(0.351));
});

Deno.test("pin swap: no grid step falls inside the swap's hysteresis band", () => {
  // The scene steps down from the card to the drawing at 0.315 and up at 0.35.
  const band = [0.315, 0.32, 0.33, 0.34, 0.35, 0.36];
  const levels = new Set(band.map(cellLevel));
  assertEquals(levels.size, 1, `the cell level changes inside the band: ${[...levels].join(", ")}`);
});

Deno.test("pin swap: a zoom that is no usable number reads one level on both sides", () => {
  for (const edge of NUMERIC_EDGES) {
    const level = cellLevel(edge);
    assert(Number.isInteger(level) && level >= -30 && level <= 30, `zoom ${edge} gave ${level}`);
  }
});
