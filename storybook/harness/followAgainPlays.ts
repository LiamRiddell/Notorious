/// <reference lib="dom" />
/**
 * @module
 * The way back to someone the person followed (#1254, ADR-0227 fourth addendum), on the board
 * with its chrome: following Ayo, a wheel on the board moves the person away, and "You left
 * Ayo's view" shows with Stay here and, last as the primary, Follow again. Follow again frames
 * the canvas in Ayo's color again; moving away once more and pressing Stay here drops the offer,
 * and Ayo leaving drops it without a word.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { pressWithMouse } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { expectKitShadow, expectKitType } from "./kitSurfaceChecks.ts";
import { endWhereItBegan } from "./steadyEnd.ts";
import { SHOWN_PRESENCE } from "../../packages/plugin-presence/src/presenceShown.ts";

type Harness = Awaited<ReturnType<typeof settledHarness>>;

/**
 * Ayo, a person on the board, looking at the middle of it.
 */
function ayo(): PresenceEntry {
  return {
    session: "peer-ayo",
    name: "Ayo",
    kind: "person",
    cursor: null,
    selection: [],
    view: { x: 0, y: 0, w: 900, h: 600 },
  };
}

/**
 * The way back on the board now, or null.
 */
function wayBack(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-follow-again="peer-ayo"]');
}

/**
 * The button on the way back that reads `label`.
 */
function wayBackButton(label: string): HTMLElement {
  const button = [...(wayBack()?.querySelectorAll<HTMLElement>("button") ?? [])]
    .find((candidate) => candidate.textContent?.trim() === label);
  if (button === undefined) throw new StoryCheckError(`no ${label} on the way back`);
  return button;
}

/**
 * Follows Ayo, then turns the wheel on the board, the person's own move away from Ayo.
 */
async function followThenMoveAway(state: Harness): Promise<void> {
  state.run("app.view.follow", { session: "peer-ayo" });
  await waitUntil(() => SHOWN_PRESENCE.shown.following !== null, "following Ayo");
  const box = state.canvas.getBoundingClientRect();
  state.canvas.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
  await waitUntil(() => wayBack() !== null, "the way back to Ayo");
}

/**
 * The way back offers Ayo after a wheel; Follow again follows Ayo; Stay here drops it; and
 * Ayo leaving drops it too.
 */
export async function followsAgain(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  useBoardStore.getState().setPeers([ayo()]);
  await followThenMoveAway(state);
  expectEqual(SHOWN_PRESENCE.shown.following, null, "the wheel stopped following");
  expectTrue(wayBack()?.textContent?.includes("You left Ayo's view") === true, "names Ayo");
  // The primary, Follow again, is the last of the row.
  const stay = wayBackButton("Stay here").getBoundingClientRect();
  const again = wayBackButton("Follow again").getBoundingClientRect();
  expectTrue(again.left > stay.left, "Follow again after Stay here");
  await pressWithMouse(wayBackButton("Follow again"));
  await waitUntil(
    () => SHOWN_PRESENCE.shown.following?.session === "peer-ayo",
    "following Ayo again",
  );
  await waitUntil(() => wayBack() === null, "the way back gone once followed");
  expectTrue(document.querySelector('[data-follow-frame="peer-ayo"]') !== null, "Ayo's frame");
  // Moved away again, Stay here leaves the view where it is.
  await followThenMoveAway(state);
  await pressWithMouse(wayBackButton("Stay here"));
  await waitUntil(() => wayBack() === null, "Stay here drops it");
  expectEqual(SHOWN_PRESENCE.shown.following, null, "still not following");
  // Ayo leaving takes the way back with them.
  await followThenMoveAway(state);
  useBoardStore.getState().setPeers([]);
  await waitUntil(() => wayBack() === null, "Ayo left");
  // The wheel lands wherever the follow's glide had reached, so the view goes back (#1386).
  await endWhereItBegan(state, opened);
}

/**
 * The way back to Ayo, left showing for the eye in both themes: it floats in the kit's shadow
 * and says its words in text-body-medium.
 */
export async function followAgainPill(): Promise<void> {
  const state = await settledHarness();
  useBoardStore.getState().setPeers([ayo()]);
  await followThenMoveAway(state);
  const pill = wayBack();
  expectTrue(pill !== null, "the way back");
  expectKitShadow(pill, "--shadow-float", "the way back");
  const label = pill.querySelector("span");
  expectTrue(label !== null, "the way back's words");
  expectKitType(label, "text-body-medium", "the way back's words");
}
