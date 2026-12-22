/// <reference lib="dom" />
/**
 * @module
 * Play steps for the embed player (#182): the frame is sandboxed with only scripts, its own origin
 * and presentation, is given only playing and full screen, sends no path as a referrer, is named
 * for its provider and card, sits where it was placed, and Close player runs once per press.
 */
import { EMBED_ALLOW, EMBED_REFERRER_POLICY, EMBED_SANDBOX } from "@notorious/protocol";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { PLAYER_CLOSES } from "./embedPlayerStory.tsx";

/**
 * The player is one sandboxed frame in the place it was given, and Close player is pressed once.
 */
export async function playerIsSandboxed(): Promise<void> {
  PLAYER_CLOSES.count = 0;
  await waitUntil(
    () => document.querySelector("[data-embed-player]") !== null,
    "the player",
  );
  const player = expectDefined(
    document.querySelector<HTMLElement>("[data-embed-player]") ?? undefined,
    "the player",
  );
  const frames = player.querySelectorAll("iframe");
  expectEqual(frames.length, 1, "exactly one frame");
  const frame = expectDefined(frames[0], "the frame");
  expectEqual(frame.getAttribute("sandbox"), EMBED_SANDBOX, "sandboxed");
  expectEqual(
    frame.getAttribute("allow"),
    EMBED_ALLOW,
    "only playing and full screen",
  );
  expectEqual(
    frame.getAttribute("referrerpolicy"),
    EMBED_REFERRER_POLICY,
    "origin-only referrer",
  );
  expectEqual(
    frame.getAttribute("title"),
    "YouTube: A talk about boards",
    "named for a reader",
  );
  for (const grant of ["forms", "popups", "top-navigation", "downloads"]) {
    expectTrue(
      !(frame.getAttribute("sandbox") ?? "").includes(grant),
      `no ${grant}`,
    );
  }
  // The frame sits at the place it was given, under its bar.
  expectEqual(player.style.left, "40px", "left");
  expectEqual(player.style.width, "320px", "width");
  const close = expectDefined(
    [...player.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes("Close player")
    ),
    "Close player",
  );
  close.click();
  expectEqual(PLAYER_CLOSES.count, 1, "one press, one close");
}

/**
 * While its page loads the frame is clear over a neutral fill the size of the player, sandboxed as
 * it will be (#160).
 */
export async function frameWaitsOnAPlaceholder(): Promise<void> {
  await waitUntil(
    () => document.querySelector('[data-embed-frame="loading"]') !== null,
    "the placeholder",
  );
  const holder = expectDefined(
    document.querySelector<HTMLElement>('[data-embed-frame="loading"]') ??
      undefined,
    "the placeholder",
  );
  const frame = expectDefined(
    holder.querySelector("iframe") ?? undefined,
    "the frame",
  );
  // The frame is clear and sandboxed while it waits.
  expectEqual(getComputedStyle(frame).opacity, "0", "the frame is clear");
  expectEqual(
    frame.getAttribute("sandbox"),
    EMBED_SANDBOX,
    "sandboxed while it waits",
  );
  // The placeholder is the size of the player, over a neutral fill.
  expectTrue(holder.clientHeight >= 170, "the placeholder fills the player");
  expectTrue(
    getComputedStyle(holder).backgroundColor !== "rgba(0, 0, 0, 0)",
    "on a neutral fill",
  );
}

/**
 * Once its page has loaded the frame is shown, over 160 ms (duration-swap, the canvas's picture fade).
 */
export async function frameFadesInOnceLoaded(): Promise<void> {
  await waitUntil(
    () => document.querySelector('[data-embed-frame="ready"]') !== null,
    "the frame to load",
  );
  const frame = expectDefined(
    document.querySelector<HTMLIFrameElement>(
      '[data-embed-frame="ready"] iframe',
    ) ?? undefined,
    "the frame",
  );
  await waitUntil(
    () => getComputedStyle(frame).opacity === "1",
    "the frame to be whole",
  );
  expectEqual(frame.style.transitionDuration, "160ms", "the fade takes 160 ms");
}
