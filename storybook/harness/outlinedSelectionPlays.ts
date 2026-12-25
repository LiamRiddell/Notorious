/// <reference lib="dom" />
/**
 * @module
 * The plays of the largest boards with ovals others selected (#4274, ADR-0689): presence brings the
 * selections, and the overlay draws an outline for every oval it is meant to, before the performance
 * probe pans and zooms the board. A selection that was never drawn is the cheapest frame there is, so
 * the story fails when an outline is missing.
 */
import { MAX_PEER_OUTLINES, type ScenePeer } from "@notorious/canvas";
import { expectEqual } from "./assertions.ts";
import { ctrlWheelZoomsAboutPointer, middleDragPansCamera, settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import { type OvalSelectors, ovalSelectors } from "./outlinedSelectionFixtures.ts";

/**
 * How many outlines the overlay drew last, one a block, over everyone's selections.
 */
function drawnOutlines(state: HarnessState): number {
  return (state.overlay()?.peerSelections ?? [])
    .reduce((total, shape) => total + shape.outlines.length, 0);
}

/**
 * Brings `selectors` and what they selected to the largest board, fitted so all of it is on screen,
 * and waits until an outline is drawn round each oval, as many as a frame draws. Then the board is
 * panned and zoomed as a person would, with the selections still there.
 */
export async function othersSelectOvals(selectors: OvalSelectors): Promise<void> {
  const state = await settledHarness();
  const peers: readonly ScenePeer[] = ovalSelectors(selectors);
  const selected = peers.reduce((total, peer) => total + (peer.selection?.length ?? 0), 0);
  const expected = Math.min(selected, MAX_PEER_OUTLINES);
  state.peers(peers);
  await waitUntil(
    () => drawnOutlines(state) === expected,
    `${expected} outlines drawn (${drawnOutlines(state)} so far)`,
  );
  expectEqual(state.overlay()?.peerSelections?.length, peers.length, "everyone's selection drawn");
  await middleDragPansCamera();
  await ctrlWheelZoomsAboutPointer("in");
}
