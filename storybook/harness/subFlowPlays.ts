/// <reference lib="dom" />
/**
 * @module
 * A sub flow (#545, ADR-0216): the frame Checkout dragged by its name band carries what it holds
 * (Cart, Pay, and the frame Card steps with Card inside it), and the lines between them move with
 * it, while Browse outside stays and its line to Cart follows Cart; one Ctrl+Z puts it all back.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { dragOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince } from "./toolbarPlays.ts";

/**
 * What Checkout holds, its nested frame and what that holds.
 */
const HELD = ["sticky-cart", "sticky-pay", "frame-card", "sticky-card"];

/**
 * The left edges of `ids`.
 */
function lefts(state: HarnessState, ids: readonly string[]): number[] {
  return ids.map((id) => state.block(id)?.x ?? Number.NaN);
}

/**
 * Drags Checkout 100 units right by its name band, Ctrl held so nothing snaps, and checks that
 * everything it holds moved with it in one change, that the lines inside moved too, and that
 * Browse stayed; then one Ctrl+Z.
 */
export async function moveASubFlow(): Promise<void> {
  const state = await settledHarness();
  const zoom = state.camera().zoom;
  const before = lefts(state, HELD);
  const browse = state.block("sticky-browse")?.x;
  const line = expectDefined(
    state.connectorPaths().get("line-cart-pay"),
    "the line inside",
  );
  const checkout = expectDefined(
    state.blockBounds("frame-checkout"),
    "Checkout's box",
  );
  const band = { x: checkout.x + 40, y: checkout.y - 10 };
  const from = state.log().length;
  await dragOnCanvas(
    state.canvas,
    band,
    { x: band.x + 100 * zoom, y: band.y },
    { ctrlKey: true },
  );
  await waitUntil(
    () => state.block("frame-checkout")?.x === 100,
    "Checkout moved 100",
  );
  await state.settled();
  expectSameList(
    lefts(state, HELD),
    before.map((x) => x + 100),
    "what it holds moved with it",
  );
  expectEqual(state.block("sticky-browse")?.x, browse, "Browse stayed");
  // One run, which moves the frame and each block it holds.
  const runs = runsSince(state, from);
  expectEqual(runs.length, 1, "one change");
  expectTrue(
    runs[0]?.split(",").every((name) => name === "board.block.move") === true,
    "moves",
  );
  const moved = expectDefined(
    state.connectorPaths().get("line-cart-pay"),
    "the line inside",
  );
  expectTrue(
    Math.abs(moved.start.x - line.start.x - 100) < 1,
    "the line inside moved with it",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("frame-checkout")?.x === 0,
    "one Ctrl+Z puts it back",
  );
  expectSameList(lefts(state, HELD), before, "and what it holds");
}
