/// <reference lib="dom" />
/**
 * @module
 * Collaborators' cursors (#147, #621, ADR-0144), on the sticky colors board: a person and an agent
 * point at the board; at 20% the scene draws their cursors and at 100% the card layer does, each
 * in the same color both ways, the agent's arrow an outline. A cursor sent a point every 50 ms
 * glides through more places than it was sent, reaches the last, and a long jump lands at once.
 */
import { cssHex, type DrawnPeer, type ScenePeer } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { shownPeers } from "../../packages/app/src/shownPeers.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";

/**
 * A person and an agent pointing at the board.
 */
const AYO: ScenePeer = {
  session: "peer-ayo",
  name: "Ayo",
  kind: "person",
  cursor: { x: 60, y: 80 },
};
const AGENT: ScenePeer = {
  session: "agent-research",
  name: "Research agent",
  kind: "agent",
  cursor: { x: 220, y: 120 },
};

/**
 * The cursor elements the card layer draws, by session order.
 */
function cardCursors(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-peer-cursor]")];
}

/**
 * Each drawn cursor's session and color.
 */
function colors(drawn: readonly DrawnPeer[]): string[] {
  return drawn.map((peer) => `${peer.session}:${peer.color}`);
}

/**
 * At 20% the scene draws both cursors and the card layer none; at 100% the card layer draws both,
 * each pill in the color the scene drew it, the agent's arrow an outline.
 */
export async function cursorsInTheirColors(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ x: -200, y: -200, zoom: 0.2 });
  await animationFrames(2);
  state.peers([AYO, AGENT]);
  await waitUntil(
    () => state.drawnPeers().length === 2,
    "both cursors drawn by the scene",
  );
  expectEqual(cardCursors().length, 0, "no cursor over the cards at 20%");
  const far = colors(state.drawnPeers());
  state.setCamera({ x: -100, y: -100, zoom: 1 });
  await waitUntil(
    () => cardCursors().length === 2,
    "both cursors over the cards at 100%",
  );
  expectSameList(
    colors(state.drawnPeers()),
    far,
    "the same colors at 20% and 100%",
  );
  const [first, second] = state.drawnPeers();
  expectTrue(first?.color !== second?.color, "the two in colors of their own");
  for (const peer of state.drawnPeers()) {
    const element = expectDefined(
      cardCursors().find((cursor) => cursor.textContent === peer.label),
      `${peer.label}'s cursor`,
    );
    const pill = expectDefined(
      element.querySelector<HTMLElement>("[data-peer-name]") ?? undefined,
      "the name pill",
    );
    expectEqual(
      cssHex(rgbNumber(getComputedStyle(pill).backgroundColor)),
      cssHex(peer.color),
    );
    expectEqual(element.dataset["peerCursor"], peer.agent ? "agent" : "person");
  }
  // Leaving takes the cursors away.
  state.peers([]);
  await waitUntil(
    () => cardCursors().length === 0,
    "no cursor once they leave",
  );
}

/**
 * A CSS `rgb(r, g, b)` color as a number.
 */
function rgbNumber(css: string): number {
  const [red = 0, green = 0, blue = 0] = (css.match(/\d+/g) ?? []).map(Number);
  return (red << 16) | (green << 8) | blue;
}

/**
 * Sends Ayo's pointer to `x` every 50 ms for each of `steps`, counting the places the cursor is
 * drawn at meanwhile.
 */
async function sendSteps(
  state: HarnessState,
  steps: readonly number[],
): Promise<Set<number>> {
  const seen = new Set<number>();
  let watching = true;
  const watch = () => {
    const x = state.drawnPeers()[0]?.x;
    if (x !== undefined) seen.add(Math.round(x * 10) / 10);
    if (watching) requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
  for (const x of steps) {
    state.peers([{ ...AYO, cursor: { x, y: 80 } }]);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  watching = false;
  return seen;
}

/**
 * A cursor sent eight points glides through more places than eight, ends at the last, and a jump
 * of 3,000 board units at 100% lands at once.
 */
export async function cursorGlides(): Promise<void> {
  // At 100% with one peer drawn, send the cursor eight points and record the places it passes.
  const state = await settledHarness();
  state.setCamera({ x: -100, y: -100, zoom: 1 });
  await animationFrames(2);
  state.peers([AYO]);
  await waitUntil(() => state.drawnPeers().length === 1, "Ayo's cursor");
  const steps = [90, 120, 150, 180, 210, 240, 270, 300];
  const seen = await sendSteps(state, steps);
  expectTrue(
    seen.size > steps.length,
    `glided through ${seen.size} places for ${steps.length}`,
  );
  expectEqual(
    state.drawnPeers()[0]?.x,
    300,
    "at the last point once it arrives",
  );
  const element = expectDefined(cardCursors()[0], "the cursor over the cards");
  expectTrue(
    element.style.transform.startsWith("translate(300px, 80px)"),
    element.style.transform,
  );
  // A far jump does not glide: it lands on the next frame.
  state.peers([{ ...AYO, cursor: { x: 3_300, y: 80 } }]);
  await animationFrames(1);
  expectEqual(state.drawnPeers()[0]?.x, 3_300, "a long jump lands at once");
  state.peers([]);
}

/**
 * A cursor saying something (#985, ADR-0238): at 100% the card layer draws the message as text in
 * a bubble of the person's color under the name, markup in it is shown as text, and it goes when
 * the message does; at 20% the scene draws the same message.
 */
export async function cursorChats(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ x: -100, y: -100, zoom: 1 });
  await animationFrames(2);
  // The message holds markup, which must come out as text and make no element.
  const markup = "On my way <img src=x onerror=alert(1)>";
  state.peers([{ ...AYO, chat: markup }]);
  await waitUntil(
    () => document.querySelector("[data-peer-chat]") !== null,
    "the bubble",
  );
  const bubble = expectDefined(
    document.querySelector<HTMLElement>("[data-peer-chat]") ?? undefined,
    "the bubble",
  );
  expectEqual(bubble.textContent, markup, "the message is shown as text");
  expectEqual(
    bubble.querySelector("img"),
    null,
    "markup in a message makes no element",
  );
  // The bubble is in the person's cursor color, as the name pill is.
  const peer = expectDefined(state.drawnPeers()[0], "Ayo's cursor");
  expectEqual(
    cssHex(rgbNumber(getComputedStyle(bubble).backgroundColor)),
    cssHex(peer.color),
  );
  expectEqual(peer.chat, markup, "the scene hands the card layer the message");
  // Zoomed out, the scene draws the marker with the message and the card layer none.
  state.setCamera({ x: -200, y: -200, zoom: 0.2 });
  await waitUntil(
    () => document.querySelector("[data-peer-chat]") === null,
    "scene draws at 20%",
  );
  expectEqual(
    state.drawnPeers()[0]?.chat,
    markup,
    "and the scene's marker has the message too",
  );
  state.setCamera({ x: -100, y: -100, zoom: 1 });
  await waitUntil(
    () => document.querySelector("[data-peer-chat]") !== null,
    "the bubble again",
  );
  // Presence without the message takes the bubble away and leaves the cursor.
  state.peers([AYO]);
  await waitUntil(
    () => document.querySelector("[data-peer-chat]") === null,
    "the message gone",
  );
  expectEqual(
    cardCursors().length,
    1,
    "the cursor stays after its message goes",
  );
  state.peers([]);
}

/**
 * The gallery shows each of the theme's peer colors in three forms, every pill's text in the
 * color that reads on it, and the idle row without names.
 */
export async function galleryShowsEveryColor(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-cursor-gallery]") !== null,
    "the cursor gallery",
  );
  const rows = [...document.querySelectorAll<HTMLElement>("[data-cursor-row]")];
  expectSameList(rows.map((row) => row.dataset["cursorRow"]), [
    "person",
    "agent",
    "idle",
  ], "rows");
  for (const row of rows) {
    const pills = [...row.querySelectorAll<HTMLElement>("[data-peer-name]")];
    expectTrue(pills.length >= 6, `six colors as ${row.dataset["cursorRow"]}`);
    const shown = pills.filter((pill) => getComputedStyle(pill).display !== "none").length;
    expectEqual(
      shown,
      row.dataset["cursorRow"] === "idle" ? 0 : pills.length,
      "names shown",
    );
  }
}

/**
 * Collaborators' cursors hidden (#154): Ayo's cursor goes and the agent's stays, faint with its
 * name, at 20% and over the cards at 100%; shown again, both are drawn in full.
 */
export async function hiddenCursorsKeepAgents(): Promise<void> {
  // Zoomed out with cursors hidden, only the agent's is drawn, and faint.
  const state = await settledHarness();
  state.setCamera({ x: -200, y: -200, zoom: 0.2 });
  await animationFrames(2);
  state.peers(shownPeers([presence(AYO), presence(AGENT)], false));
  await waitUntil(
    () => state.drawnPeers().length === 1,
    "only the agent's cursor drawn",
  );
  expectEqual(
    state.drawnPeers()[0]?.session,
    AGENT.session,
    "the agent's cursor kept",
  );
  expectEqual(state.drawnPeers()[0]?.dimmed, true, "drawn faint");
  // At 100% the card layer keeps the agent's cursor, faint and named.
  state.setCamera({ x: -100, y: -100, zoom: 1 });
  await waitUntil(
    () => cardCursors().length === 1,
    "the agent's cursor over the cards",
  );
  const element = expectDefined(cardCursors()[0], "the agent's cursor");
  expectEqual(element.style.opacity, "0.4", "faint over the cards");
  expectTrue(element.textContent === "Research agent", "with its name");
  // Shown again, both cursors come back at full strength.
  state.peers(shownPeers([presence(AYO), presence(AGENT)], true));
  await waitUntil(
    () => cardCursors().length === 2,
    "both cursors once shown again",
  );
  await waitUntil(
    () => cardCursors().every((cursor) => cursor.style.opacity === "1"),
    "both in full",
  );
  state.peers([]);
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
    selection: [],
  };
}
