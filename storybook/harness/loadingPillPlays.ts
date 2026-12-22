/// <reference lib="dom" />
/**
 * @module
 * Play steps for the board's Loading pill (#160): the progress bar names the count, an idle load
 * draws nothing, and a failure is an alert whose Retry runs once per press.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { expectKitShadow } from "./kitSurfaceChecks.ts";
import { PILL_RETRIES } from "./loadingPillStory.tsx";

/**
 * The pill is a status with a progress bar that reads "Loading" and the blocks loaded of the total.
 */
export async function pillCountsBlocks(): Promise<void> {
  await waitUntil(
    () => document.querySelector('[data-board-loading="loading"]') !== null,
    "the pill",
  );
  const pill = expectDefined(
    document.querySelector<HTMLElement>('[data-board-loading="loading"]') ??
      undefined,
    "the pill",
  );
  expectEqual(pill.getAttribute("role"), "status", "it is announced politely");
  const bar = expectDefined(
    pill.querySelector('[role="progressbar"]') ?? undefined,
    "the bar",
  );
  expectTrue((pill.textContent ?? "").includes("Loading"), "it says Loading");
  expectEqual(
    bar.getAttribute("aria-valuetext"),
    "4,200 of 10,000 blocks",
    "it counts blocks",
  );
  // A floating control: the kit's float shadow in either theme, never Tailwind's black (#1180).
  expectKitShadow(pill, "--shadow-float", "the pill");
}

/**
 * An idle load draws no pill at all.
 */
export async function idleDrawsNothing(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-story-canvas]") !== null,
    "the canvas",
  );
  expectEqual(
    document.querySelector("[data-board-loading]"),
    null,
    "no pill is drawn",
  );
}

/**
 * A failure is an alert naming the reason, and Retry runs once per press.
 */
export async function failureOffersRetry(): Promise<void> {
  PILL_RETRIES.count = 0;
  await waitUntil(
    () => document.querySelector('[data-board-loading="failed"]') !== null,
    "the failure",
  );
  const alert = expectDefined(
    document.querySelector<HTMLElement>('[data-board-loading="failed"]') ??
      undefined,
    "the alert",
  );
  expectEqual(alert.getAttribute("role"), "alert", "it is an alert");
  expectTrue(
    (alert.textContent ?? "").includes("The board could not be opened"),
    "it says so",
  );
  const retry = expectDefined(
    [...alert.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes("Retry")
    ),
    "the Retry button",
  );
  retry.click();
  expectEqual(PILL_RETRIES.count, 1, "one press, one retry");
}
