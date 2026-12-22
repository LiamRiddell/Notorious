/// <reference lib="dom" />
/**
 * @module
 * The plays of the scroll wheel's choice in Settings (#2664): the thumb and the arrow keys, the
 * sentence and demo of the chosen side, the status that speaks only after a change and
 * reduced motion.
 */
import { expectDefined, expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { withReducedMotion } from "./storyMotion.ts";
import { PICKER_CHOICES } from "./wheelPickerStory.tsx";

/**
 * The element inside `root` that `selector` finds, or a failed check naming it.
 */
function inside(selector: string, root: ParentNode = document): HTMLElement {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new StoryCheckError(`nothing matches ${selector}`);
  return found;
}

/**
 * The control's two radios, the first at the start.
 */
function radios(): HTMLElement[] {
  const found = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-wheel-choice] [role='radio']",
    ),
  ];
  if (found.length !== 2) {
    throw new StoryCheckError(`two radios expected, found ${found.length}`);
  }
  return found;
}

/**
 * The layers of a swap stack inside the control's box, as `[active, inactive]` counts.
 */
function activeLayers(): { readonly shown: string[]; readonly hidden: number } {
  const layers = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-wheel-choice] .nui-swap-stack__layer",
    ),
  ];
  return {
    shown: layers.filter((one) => one.dataset["active"] === "true").map((one) =>
      one.textContent ?? ""
    ),
    hidden: layers.filter((one) => one.dataset["active"] === "false").length,
  };
}

/**
 * Presses `key` on the focused radio the way the keyboard does.
 */
function press(target: HTMLElement, key: string): void {
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

/**
 * The status region's text.
 */
function status(): string {
  return document.querySelector("[data-wheel-choice] [role='status']")
    ?.textContent ?? "";
}

/**
 * Brings the page to rest for its picture: the looping demos are held at the middle of their
 * motion, as reduced motion draws them, and every motion that ends (the thumb's slide, the swap) is
 * waited out, so the picture is the same each time it is taken.
 */
export async function restPicker(): Promise<void> {
  const running = document.getAnimations();
  const ends: Promise<unknown>[] = [];
  for (const animation of running) {
    const timing = animation.effect?.getComputedTiming();
    if (timing === undefined) continue;
    if (timing.iterations === Infinity) {
      animation.pause();
      animation.currentTime = Number(timing.duration) / 2;
    } else ends.push(animation.finished);
  }
  await Promise.all(ends);
  await animationFrames(2);
}

/**
 * Zooms the board is chosen from the start, and the page is at rest.
 */
export async function pickerZooms(): Promise<void> {
  await animationFrames(3);
  const [pans, zooms] = radios();
  expectEqual(
    pans?.getAttribute("aria-checked"),
    "false",
    "Pans is not chosen",
  );
  expectEqual(zooms?.getAttribute("aria-checked"), "true", "Zooms is chosen");
  expectTrue(
    activeLayers().shown.some((text) => text.startsWith("A mouse wheel zooms")),
    "its sentence",
  );
  await restPicker();
}

/**
 * At rest the first side is chosen, one layer of each stack is shown and the other hidden from
 * assistive technology, the status is empty and nothing was kept.
 */
export async function pickerRests(): Promise<void> {
  await animationFrames(3);
  const [pans, zooms] = radios();
  expectEqual(pans?.getAttribute("aria-checked"), "true", "Pans is chosen");
  expectEqual(zooms?.getAttribute("aria-checked"), "false", "Zooms is not");
  expectEqual(status(), "", "a screen reader hears nothing on open");
  expectEqual(PICKER_CHOICES.length, 0, "nothing kept by opening");
  const layers = activeLayers();
  expectEqual(layers.shown.length, 2, "one demo and one sentence are shown");
  expectEqual(layers.hidden, 2, "the other demo and sentence are hidden");
  const hidden = document.querySelectorAll(
    "[data-wheel-choice] [aria-hidden='true'][inert]",
  );
  expectTrue(
    hidden.length >= 2,
    "the layers not chosen take no focus and are not read",
  );
  await restPicker();
}

/**
 * The arrow key moves the choice to the other side, the thumb follows, the sentence swaps, the
 * status says what the wheel does now, and a second press at the end changes nothing.
 */
export async function pickerArrowKeys(): Promise<void> {
  const [pans, zooms] = radios();
  const first = expectDefined(pans, "the first radio");
  first.focus();
  press(first, "ArrowRight");
  await waitUntil(
    () => zooms?.getAttribute("aria-checked") === "true",
    "Zooms chosen",
  );
  expectEqual(PICKER_CHOICES.join(), "zooms", "the choice was kept once");
  expectTrue(
    status().startsWith("A mouse wheel zooms"),
    "the status says what the wheel does now",
  );
  await animationFrames(2);
  expectTrue(
    activeLayers().shown.some((text) => text.startsWith("A mouse wheel zooms")),
    "the sentence swapped",
  );
  const thumb = document.querySelector<HTMLElement>(
    "[data-wheel-choice] .nui-segmented-control__thumb",
  );
  expectTrue(thumb !== null, "the sliding thumb is there");
  // A press on the side already chosen keeps nothing and says nothing new.
  zooms?.click();
  expectEqual(PICKER_CHOICES.length, 1, "the same side is not a change");
  await restPicker();
}

/**
 * A press on the other side's radio chooses it, and one back chooses the first again.
 */
export async function pickerPresses(): Promise<void> {
  const [pans, zooms] = radios();
  zooms?.click();
  await waitUntil(
    () => zooms?.getAttribute("aria-checked") === "true",
    "Zooms chosen",
  );
  pans?.click();
  await waitUntil(
    () => pans?.getAttribute("aria-checked") === "true",
    "Pans chosen again",
  );
  expectEqual(
    PICKER_CHOICES.join(),
    "zooms,pans",
    "each real change was kept, in order",
  );
  await restPicker();
}

/**
 * Under reduced motion nothing loops and nothing slides: the demo has no animation and a swap is
 * one frame.
 */
export async function pickerReduced(): Promise<void> {
  await withReducedMotion(async () => {
    await animationFrames(3);
    // The demo draws still: no animation runs on its blocks.
    const board = inside("[data-wheel-choice] .nui-motion-demo__board");
    expectEqual(
      getComputedStyle(board).animationName,
      "none",
      "the demo is still",
    );
    const [, zooms] = radios();
    // A change of side neither slides the swap nor the thumb: both durations are zero.
    zooms?.click();
    await animationFrames(1);
    const layer = inside("[data-wheel-choice] .nui-swap-stack__layer");
    expectEqual(
      getComputedStyle(layer).transitionDuration,
      "0s",
      "the swap does not slide",
    );
    const thumb = inside("[data-wheel-choice] .nui-segmented-control__thumb");
    expectEqual(
      getComputedStyle(thumb).transitionDuration,
      "0s",
      "the thumb jumps",
    );
  });
  await restPicker();
}

/**
 * With motion on, the demo of the chosen side loops and the other does not play.
 */
export async function pickerPlays(): Promise<void> {
  await animationFrames(3);
  const demos = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-wheel-choice] .nui-motion-demo",
    ),
  ];
  expectEqual(demos.length, 2, "a demo for each side");
  const names = demos.map((one) =>
    getComputedStyle(inside(".nui-motion-demo__board", one)).animationName
  );
  expectEqual(
    names.join(),
    "nui-motion-demo-pan,none",
    "only the chosen side's demo loops",
  );
  await restPicker();
}
