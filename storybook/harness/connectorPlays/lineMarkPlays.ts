/// <reference lib="dom" />
/**
 * @module
 * Play steps for a selected line's marks (`Canvas/Board/Connectors`, #1831, ADR-0697): a labeled
 * line that bends is selected, and its free end is held over a block, so its handles, the middle
 * marks of its pieces, its label and the block's snap dots are all on screen at once.
 */
import type { Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "../assertions.ts";
import { settledHarness } from "../boardPlays.ts";
import { waitUntil } from "../editSteps.ts";
import { clickOnCanvas, pathBetween, pointerStep } from "../gestures.ts";
import { onScreen } from "./connectorEdgePlays.ts";

/**
 * How many moves the end takes to the block.
 */
const MOVES = 12;

/**
 * Selects the bent line of the near or the far group of the line marks board, presses its free
 * end and holds it over the middle of the bottom side of "Book". The line stays selected, and Book
 * shows four snap dots, one at the middle of each of its sides. The end is not let go, so the
 * story is left as a person sees it in the middle of the drag.
 */
export async function holdALineEndOverABlock(group: "near" | "far"): Promise<void> {
  const state = await settledHarness();
  const line = `${group}-line`;
  const connector = expectDefined(
    state.connectors().find((each) => each.id === line),
    "the line on the board",
  );
  const bend = expectDefined(connector.waypoints?.[0], "the line's bend");
  const end = expectDefined(state.connectorPaths().get(line), "the line's path").end;
  const at = (point: Point) => onScreen(state.camera(), point);
  // Between the bend and the end, a third of the way, clear of the label and of every handle.
  await clickOnCanvas(
    state.canvas,
    at({ x: bend.x + (end.x - bend.x) / 3, y: bend.y + (end.y - bend.y) / 3 }),
  );
  await waitUntil(() => state.connectorSelection().includes(line), "the line selected");

  const book = expectDefined(state.block(`${group}-book`), "Book");
  const target = at({ x: book.x + book.w / 2, y: book.y + book.h });
  const from = at(end);
  pointerStep(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, { x: target.x, y: target.y - 2 }, MOVES)) {
    pointerStep(state.canvas, "pointermove", point);
  }
  await waitUntil(
    () => (state.overlay()?.snapPoints?.length ?? 0) > 0,
    "Book to show its snap dots",
  );
  const dots = expectDefined(state.overlay()?.snapPoints, "the snap dots");
  expectEqual(dots.length, 4, "a snap dot for each side");
  for (
    const [side, x, y] of [
      ["top", 0.5, 0],
      ["right", 1, 0.5],
      ["bottom", 0.5, 1],
      ["left", 0, 0.5],
    ] as const
  ) {
    const middle = { x: book.x + book.w * x, y: book.y + book.h * y };
    expectTrue(
      dots.some((dot) => Math.hypot(dot.x - middle.x, dot.y - middle.y) < 0.5),
      `a snap dot at the middle of Book's ${side}`,
    );
  }
  expectEqual(
    state.overlay()?.connectors?.selected.length,
    1,
    "the line still marked while its end is held",
  );
}
