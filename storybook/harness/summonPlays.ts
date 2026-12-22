/// <reference lib="dom" />
/**
 * @module
 * Bringing everyone to the person's view (#151, ADR-0153), on the chrome story with others on
 * the board: the person's own avatar, last in the people bar, offers Bring everyone to me, which
 * sends one summons; and when Ayo brings everyone to Ayo's view, the view glides there and the
 * board says so, while Ayo joining with a summons made before moves nothing.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";
import { followCamera } from "../../packages/plugin-presence/src/viewFollowing.ts";
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { chromeReady, menuNamed, menuRow, pressWithMouse } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { ownAvatar } from "./peoplePlays.ts";
import { SHOWN_PRESENCE } from "../../packages/plugin-presence/src/presenceShown.ts";

type Harness = Awaited<ReturnType<typeof settledHarness>>;

/**
 * Ayo, looking at `view`, having brought everyone to it `summon` times.
 */
function ayo(
  view: { x: number; y: number; w: number; h: number },
  summon: number,
): PresenceEntry {
  return {
    session: "peer-ayo",
    name: "Ayo",
    kind: "person",
    cursor: null,
    selection: [],
    view,
    summon,
  };
}

/**
 * Waits for the camera to stop moving.
 */
async function cameraSettled(): Promise<void> {
  let last = "";
  for (let frame = 0, still = 0; frame < 180 && still < 4; frame++) {
    await animationFrames(1);
    const now = JSON.stringify(useBoardStore.getState().camera);
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * Whether the board said `message`.
 */
function said(state: Harness, message: string): boolean {
  return state.log().some((event) => event.kind === "say" && event.message === message);
}

/**
 * The person's own avatar opens Bring everyone to me, which sends one summons.
 */
export async function bringsEveryone(): Promise<void> {
  await chromeReady();
  const state = await settledHarness();
  await waitUntil(() => ownAvatar() !== null, "the person's own avatar");
  const own = ownAvatar();
  if (own === null) throw new StoryCheckError("no own avatar");
  expectEqual(
    own.getAttribute("aria-label"),
    "Sam (you)",
    "the own avatar's name",
  );
  await pressWithMouse(own);
  await waitUntil(() => menuNamed("You") !== null, "the person's own menu");
  await pressWithMouse(menuRow("Bring everyone to me"));
  await waitUntil(() => state.summons() === 1, "one summons sent");
  await bannerShows("Bringing everyone to your view");
  // Someone who follows the person is counted on the banner (#184).
  const ownSession = useBoardStore.getState().own?.session;
  if (ownSession === undefined) throw new StoryCheckError("no own session");
  const view = { x: 0, y: 0, w: 800, h: 500 };
  useBoardStore.getState().setPeers([{ ...ayo(view, 4), follows: ownSession }]);
  await bannerShows("Bringing everyone to your view · 1 following");
  // The banner's Stop releases everyone, and the person's menu offers Bring again.
  await pressWithMouse(bannerStop());
  await waitUntil(
    () => document.querySelector("[data-bring-pill]") === null,
    "the banner goes",
  );
  await broughtByAyo(state);
  await bringsNothingAfterAyoStops(state);
  await broughtByAnAgent(state);
}

/**
 * An agent, Scout, brings the person with board.presence.summon: the board's actor has set its
 * `bring`, so the person sees the same notice a person's bring shows, and is followed after the
 * countdown; Scout releasing lets go (#184).
 */
async function broughtByAnAgent(state: Harness): Promise<void> {
  const scout: PresenceEntry = {
    session: "peer-scout",
    name: "Scout",
    kind: "agent",
    cursor: { x: 1_200, y: 800 },
    selection: [],
    bring: { everyone: true, sessions: [] },
  };
  // The summons shows the notice, and the countdown ends with the person following Scout.
  useBoardStore.getState().setPeers([scout]);
  await waitUntil(() => bringNotice() !== null, "the notice for the agent");
  expectTrue(
    bringNotice()?.textContent?.includes("Scout wants you to follow them") ===
      true,
    "the notice names Scout",
  );
  await waitUntil(
    () => SHOWN_PRESENCE.shown.following?.name === "Scout",
    "Scout is followed",
  );
  expectEqual(
    SHOWN_PRESENCE.shown.following?.kind,
    "agent",
    "an agent is followed",
  );
  // Scout drops its bring, which ends the following and tells the person.
  const { bring: _released, ...released } = scout;
  useBoardStore.getState().setPeers([released]);
  await waitUntil(
    () => said(state, "Scout stopped bringing you to their view"),
    "the board says Scout stopped",
  );
  expectTrue(
    SHOWN_PRESENCE.shown.following === null,
    "following ends with the release",
  );
}

/**
 * The banner over the board says `text`, in a dashed ring.
 */
async function bannerShows(text: string): Promise<void> {
  await waitUntil(
    () =>
      document.querySelector("[data-bring-pill]")?.textContent?.includes(
        text,
      ) === true,
    `the banner says ${text}`,
  );
  expectTrue(
    document.querySelector("[data-bring-frame]") !== null,
    "the ring is drawn",
  );
}

/**
 * The Stop button inside the banner.
 */
function bannerStop(): HTMLElement {
  const stop = document.querySelector("[data-bring-pill] button");
  if (!(stop instanceof HTMLElement)) {
    throw new StoryCheckError("no Stop on the banner");
  }
  return stop;
}

/**
 * The notice a bring shows before it is followed, if one is on the board.
 */
function bringNotice(): HTMLElement | null {
  const found = document.querySelector("[data-bring-notice]");
  return found instanceof HTMLElement ? found : null;
}

/**
 * Ayo bringing the person shows "Ayo wants you to follow them" with Not now; Not now declines it,
 * and a fresh bring left alone is followed after its countdown. Ayo stopping lets go, with a
 * message each way (#184).
 */
async function bringsNothingAfterAyoStops(state: Harness): Promise<void> {
  const view = { x: -1_500, y: 900, w: 800, h: 500 };
  const asking = { ...ayo(view, 5), bring: { everyone: true, sessions: [] } };
  useBoardStore.getState().setPeers([asking]);
  await waitUntil(() => bringNotice() !== null, "the notice");
  expectTrue(
    bringNotice()?.textContent?.includes("Ayo wants you to follow them") ===
      true,
    "the notice names Ayo",
  );
  expectTrue(
    SHOWN_PRESENCE.shown.following === null,
    "not followed during the count",
  );
  const notNow = bringNotice()?.querySelector("button");
  if (!(notNow instanceof HTMLElement)) {
    throw new StoryCheckError("no Not now on the notice");
  }
  await pressWithMouse(notNow);
  await waitUntil(() => bringNotice() === null, "the notice goes");
  await new Promise((resolve) => setTimeout(resolve, 3_500));
  expectTrue(
    SHOWN_PRESENCE.shown.following === null,
    "Not now declined the bring",
  );
  // Ayo stops and brings again: the new bring is heard afresh and, left alone, is followed.
  useBoardStore.getState().setPeers([ayo(view, 5)]);
  useBoardStore.getState().setPeers([asking]);
  await waitUntil(() => bringNotice() !== null, "the notice again");
  await waitUntil(
    () => said(state, "Ayo brought you to their view"),
    "the board says so",
  );
  await waitUntil(
    () => SHOWN_PRESENCE.shown.following?.name === "Ayo",
    "Ayo is followed",
  );
  expectTrue(bringNotice() === null, "the notice is gone once followed");
  useBoardStore.getState().setPeers([ayo(view, 5)]);
  await waitUntil(
    () => said(state, "Ayo stopped bringing you to their view"),
    "the board says Ayo stopped",
  );
  expectTrue(
    SHOWN_PRESENCE.shown.following === null,
    "following ends with the bring",
  );
}

/**
 * Ayo joins with a summons made before, which moves nothing; Ayo's next summons brings the view
 * to Ayo's, and the board says so.
 */
async function broughtByAyo(state: Harness): Promise<void> {
  const view = { x: 2_000, y: 1_500, w: 900, h: 600 };
  await cameraSettled();
  // A summons made before the join is stale, so the camera stays where it was.
  const before = JSON.stringify(useBoardStore.getState().camera);
  useBoardStore.getState().setPeers([ayo(view, 4)]);
  await cameraSettled();
  expectEqual(
    JSON.stringify(useBoardStore.getState().camera),
    before,
    "an old summons waits",
  );
  useBoardStore.getState().setPeers([ayo(view, 5)]);
  await waitUntil(
    () => said(state, "Ayo brought everyone to their view"),
    "the board says so",
  );
  // The camera lands where following Ayo's view would put it, without starting to follow.
  await cameraSettled();
  const expected = followCamera(view, {
    width: state.canvas.clientWidth,
    height: state.canvas.clientHeight,
  });
  const camera = useBoardStore.getState().camera;
  if (expected === null || camera === null) {
    throw new StoryCheckError("no camera");
  }
  expectNear(camera.zoom, expected.zoom, 0.001, "Ayo's zoom");
  expectNear(camera.x, expected.x, 1, "Ayo's view across");
  expectNear(camera.y, expected.y, 1, "Ayo's view down");
  expectTrue(
    SHOWN_PRESENCE.shown.following === null,
    "a summons is not following",
  );
}
