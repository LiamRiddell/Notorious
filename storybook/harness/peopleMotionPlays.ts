/// <reference lib="dom" />
/**
 * @module
 * Joining and leaving on the people bar (design 4.3.3, #1710): an avatar arrives on `duration-base`
 * and leaves on the shorter `duration-swap`, held in place until it has gone and taking no press as
 * it goes; with less motion asked for it comes and goes at once.
 */
import { DURATION } from "@notorious/ui/motion";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { chromeReady } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The avatars in the bar, with those still leaving.
 */
function everyAvatar(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-slot='people-bar'] [data-person]")]
    .filter((avatar) => !avatar.hasAttribute("data-own"));
}

/**
 * The durations of the animations running on `element`.
 */
function durationsOn(element: HTMLElement): number[] {
  // The arrival and the leave are script animations; the idle fade is a CSS transition.
  return element.getAnimations().flatMap((motion) => {
    if (motion instanceof CSSTransition || motion instanceof CSSAnimation) return [];
    const duration = motion.effect?.getTiming().duration;
    return typeof duration === "number" ? [duration] : [];
  });
}

/**
 * The last of the others goes, then comes back: it leaves on `duration-swap`, held until gone, and
 * arrives on `duration-base`.
 */
export async function avatarsJoinAndLeave(): Promise<void> {
  await chromeReady();
  await waitUntil(() => everyAvatar().length > 1, "the people in the bar");
  const peers = useBoardStore.getState().peers;
  const gone = peers.at(-1);
  if (gone === undefined) throw new StoryCheckError("no one else on the board");
  // The last of the others goes: the bar holds its avatar to leave over `duration-swap`.
  useBoardStore.getState().setPeers(peers.slice(0, -1));
  await animationFrames(2);
  const leaving = everyAvatar().find((avatar) => avatar.hasAttribute("data-leaving"));
  if (leaving === undefined) {
    throw new StoryCheckError("the avatar was taken away, not held to leave");
  }
  expectTrue(
    durationsOn(leaving).includes(DURATION["duration-swap"]),
    `the leave runs ${DURATION["duration-swap"]} ms (${durationsOn(leaving).join(",")})`,
  );
  await waitUntil(
    () => !everyAvatar().some((avatar) => avatar.hasAttribute("data-leaving")),
    "the avatar gone after its beat",
  );
  // They come back: the avatar arrives over `duration-base`.
  useBoardStore.getState().setPeers(peers);
  await animationFrames(1);
  expectTrue(
    everyAvatar().some((avatar) => durationsOn(avatar).includes(DURATION["duration-base"])),
    `an avatar arrives over ${DURATION["duration-base"]} ms (${
      everyAvatar().map((avatar) => durationsOn(avatar).join("+")).join(",")
    })`,
  );
}

/**
 * With less motion asked for an avatar goes at once and arrives with no animation.
 */
export async function avatarsComeAndGoAtOnce(): Promise<void> {
  await chromeReady();
  await waitUntil(() => everyAvatar().length > 1, "the people in the bar");
  // The avatars' own arrival, from the story's start, is over before the page asks for less.
  await waitUntil(
    () => everyAvatar().every((avatar) => durationsOn(avatar).length === 0),
    "the first arrivals over",
  );
  await withReducedMotion(async () => {
    const peers = useBoardStore.getState().peers;
    const before = everyAvatar().length;
    useBoardStore.getState().setPeers(peers.slice(0, -1));
    await animationFrames(2);
    expectTrue(
      !everyAvatar().some((avatar) => avatar.hasAttribute("data-leaving")),
      "no avatar held to leave",
    );
    expectEqual(everyAvatar().length, before - 1, "one fewer at once");
    useBoardStore.getState().setPeers(peers);
    await animationFrames(1);
    expectTrue(everyAvatar().every((avatar) => durationsOn(avatar).length === 0), "no arrival");
  });
}
