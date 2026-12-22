/// <reference lib="dom" />
/**
 * @module
 * Collaborators' selections in their color (#84, ADR-0148), on the sticky colors board: a person
 * selects two stickies and each is outlined just outside its edge in their cursor's color, faint,
 * with their name; a sticky the watcher selects too moves the outline out a step, and an agent on
 * the same sticky stacks one further; ids that are no block draw nothing; a sticky the person
 * holds keeps only the lock; selections stay while cursors are hidden, and go with whoever leaves.
 */
import type { ScenePeer } from "@notorious/canvas";
import { expectDefined, expectSameList, expectTrue, StoryCheckError } from "./assertions.ts";
import { ignoreExpected } from "@notorious/validation/errors";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { overlayPixel } from "./selectionPlays.ts";
import { shownPeers } from "../../packages/app/src/shownPeers.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";

/**
 * A person, in the session the harness's locks are held by, and an agent.
 */
const AYO: ScenePeer = {
  session: "someone-else",
  name: "Ayo",
  kind: "person",
  cursor: null,
};
const AGENT: ScenePeer = {
  session: "agent-research",
  name: "Research agent",
  kind: "agent",
  cursor: null,
};

/**
 * Each collaborator's selection the overlay drew last: their name and the ring of each outline.
 */
function drawnSelections(state: HarnessState): string[] {
  return (state.overlay()?.peerSelections ?? []).map((shape) =>
    `${shape.label}:${shape.outlines.map((outline) => outline.ring).join(",")}`
  );
}

/**
 * Waits for the overlay to draw `expected`, as `drawnSelections` writes it.
 */
async function expectDrawn(
  state: HarnessState,
  expected: readonly string[],
  what: string,
) {
  await waitUntil(
    () => drawnSelections(state).join("|") === expected.join("|"),
    `${what}: ${expected.join(", ")}`,
  ).catch((error: unknown) => {
    // A wait that ran out says what it last drew instead, item for item.
    ignoreExpected(error, StoryCheckError);
    expectSameList(drawnSelections(state), expected, what);
  });
}

/**
 * The overlay's pixel on the left of a sticky's first ring, halfway down: in `color`, faint.
 */
function expectRingPixel(state: HarnessState, id: string, color: number): void {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const y = Math.round(bounds.y + bounds.h / 2) + 0.5;
  const [red, green, blue, alpha] = overlayPixel(state, {
    x: Math.round(bounds.x) - 3.5,
    y,
  });
  expectTrue(alpha > 110 && alpha < 200, `the ring faint, its alpha ${alpha}`);
  const wanted = [(color >> 16) & 255, (color >> 8) & 255, color & 255];
  const near = [red, green, blue].every((value, at) => Math.abs(value - (wanted[at] ?? 0)) < 40);
  expectTrue(near, `the ring ${[red, green, blue]} in the color ${wanted}`);
  const clear = overlayPixel(state, { x: Math.round(bounds.x) - 8.5, y })[3];
  expectTrue(clear < 16, `nothing past the ring, alpha ${clear}`);
}

/**
 * A person's two stickies outlined in their color; the watcher's own selection and an agent stack
 * past it; unknown and prototype ids draw nothing; a held sticky keeps only its lock; hidden
 * cursors keep the selections; leaving takes them away.
 */
export async function selectionsInTheirColors(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ x: -100, y: -100, zoom: 0.8 });
  await animationFrames(2);
  const [first, second] = state.blocks().map((block) => block.id);
  const one = expectDefined(first, "a first sticky");
  const two = expectDefined(second, "a second sticky");
  const ayo = { ...AYO, selection: [one, two] };
  state.peers([ayo]);
  await expectDrawn(state, ["Ayo:1,1"], "Ayo's two stickies outlined");
  const shape = expectDefined(
    state.overlay()?.peerSelections?.[0],
    "Ayo's selection",
  );
  expectRingPixel(state, two, shape.color);
  // The watcher selects the first too: Ayo's outline there moves out past the blue line.
  state.select([one]);
  await expectDrawn(state, ["Ayo:2,1"], "Ayo's ring past the watcher's own");
  // An agent on the same sticky stacks one further; ids that are no block draw nothing.
  const agent = {
    ...AGENT,
    selection: [one, "no-such-block", "__proto__", "constructor"],
  };
  state.peers([ayo, agent]);
  await expectDrawn(
    state,
    ["Ayo:2,1", "Research agent:3"],
    "the agent stacked outside Ayo",
  );
  // Ayo holds the first: it keeps only the lock's drawing, and the agent moves in a step.
  state.lockBy(one, "Ayo");
  await expectDrawn(
    state,
    ["Ayo:1", "Research agent:2"],
    "the held sticky drawn as the lock",
  );
  // Without the watcher's selection, the lock's outline still takes the first step.
  state.select([]);
  await expectDrawn(
    state,
    ["Ayo:1", "Research agent:2"],
    "the agent outside the lock",
  );
  state.lockBy(null);
  // Cursors hidden, the selections stay.
  state.peers(shownPeers([presence(ayo), presence(agent)], false));
  await expectDrawn(
    state,
    ["Ayo:1,1", "Research agent:2"],
    "selections kept with cursors hidden",
  );
  // The agent leaves, and its outline with it; then Ayo.
  state.peers([ayo]);
  await expectDrawn(state, ["Ayo:1,1"], "the agent's outline gone with it");
  state.peers([]);
  await expectDrawn(state, [], "no outline once everyone leaves");
}

/**
 * A scene peer as presence from the core brings it.
 */
function presence(peer: ScenePeer): PresenceEntry {
  return {
    session: peer.session,
    name: peer.name,
    kind: peer.kind ?? "person",
    cursor: peer.cursor,
    selection: [...(peer.selection ?? [])],
  };
}
