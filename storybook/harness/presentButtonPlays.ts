/// <reference lib="dom" />
/**
 * @module
 * The plays of the Present button in the people island (ADR-0462), on its story
 * (presentButtonStory.tsx): with frames the button is one 40 px control inside an island 48 tall
 * and pressing it asks for `app.view.present`; on a board with no frame there is no button and no
 * island drawn at all.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { PRESENT_CALLS } from "./presentButtonStory.tsx";

/**
 * The button the island holds, when it is drawn.
 */
function button(): HTMLButtonElement | undefined {
  return document.querySelector<HTMLButtonElement>("[data-present-button] button") ?? undefined;
}

/**
 * The island that holds what follows the people, when it is on screen.
 */
function island(): HTMLElement | undefined {
  const holder = document.querySelector<HTMLElement>("[data-presence-trailing]") ?? undefined;
  return holder === undefined || holder.getBoundingClientRect().height === 0 ? undefined : holder;
}

/**
 * With frames: the button is named Present, is 40 by 40 inside an island 48 tall, and a press
 * runs `app.view.present` with no frame named.
 */
export async function presentButtonRunsPresent(): Promise<void> {
  await waitUntil(() => button() !== undefined, "the Present button");
  const control = expectDefined(button(), "the Present button");
  expectEqual(control.getAttribute("aria-label"), "Present", "the button's name");
  const box = control.getBoundingClientRect();
  expectEqual(Math.round(box.width), 40, "the button's width");
  expectEqual(Math.round(box.height), 40, "the button's height");
  const holder = expectDefined(island(), "the island");
  expectEqual(Math.round(holder.getBoundingClientRect().height), 48, "the island's height");
  control.click();
  await waitUntil(() => PRESENT_CALLS.length === 1, "the call");
  expectEqual(PRESENT_CALLS[0]?.command, "app.view.present", "the command");
}

/**
 * With no frame: no button, and no island drawn around nothing.
 */
export async function presentButtonAbsentWithoutFrames(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-present-button-story]") !== null,
    "the story",
  );
  expectEqual(button(), undefined, "no Present button");
  expectTrue(island() === undefined, "no island around nothing");
  expectEqual(PRESENT_CALLS.length, 0, "nothing was run");
}
