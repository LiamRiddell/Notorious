/// <reference lib="dom" />
/**
 * @module
 * Joining blocks brought close, from the audit's Connectors table (#21,
 * docs/features/canvas-interactions.md, "Joining blocks brought close", #508, ADR-0249) on the real
 * board, played for the coverage check (#1377): with "Connect blocks brought close" off, a sticky
 * dropped near the note is only moved; on, the same drop joins the two with a connector as a
 * change of its own, so one undo takes the connector away and leaves the sticky where it was
 * dropped.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Whether a connector joins the note and the sticky, either way round.
 */
function joined(state: HarnessState): boolean {
  return state.connectors().some((line) =>
    (line.from === "kind-note" && line.to === "kind-sticky") ||
    (line.from === "kind-sticky" && line.to === "kind-note")
  );
}

/**
 * Drags the sticky by `by` board units across, Ctrl held so nothing snaps.
 */
async function dragTheSticky(state: HarnessState, by: number): Promise<void> {
  const from = expectDefined(state.blockOnScreen("kind-sticky"), "the sticky on screen");
  const zoom = state.camera().zoom;
  await dragOnCanvas(state.canvas, from, { x: from.x + by * zoom, y: from.y }, { ctrlKey: true });
  await animationFrames(2);
}

/**
 * Off, the sticky dropped 30 units from the note is only moved; on, dropped there again, it is
 * joined to the note as the next change, and one undo takes only the connector away.
 */
export async function blocksBroughtCloseAreJoined(): Promise<void> {
  const state = await settledHarness();
  const note = expectDefined(state.block("kind-note"), "the note");
  const sticky = expectDefined(state.block("kind-sticky"), "the sticky");
  // From 100 units apart to 30, inside the 40 unit gap that joins.
  const closer = note.x + note.w + 30 - sticky.x;
  await dragTheSticky(state, closer);
  expectTrue(!joined(state), "off: the drop only moves the sticky");
  await dragTheSticky(state, -closer);
  state.setProximityConnect(true);
  const runs = state.log().filter((event) => event.kind === "run").length;
  await dragTheSticky(state, closer);
  await waitUntil(() => joined(state), "on: the drop joins the sticky to the note");
  expectEqual(
    state.log().filter((event) => event.kind === "run").length,
    runs + 2,
    "the move, then the join, each a change",
  );
  const dropped = expectDefined(state.block("kind-sticky"), "the sticky dropped").x;
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => !joined(state), "one undo takes the connector away");
  expectEqual(state.block("kind-sticky")?.x, dropped, "the sticky left where it was dropped");
  state.setProximityConnect(false);
}
