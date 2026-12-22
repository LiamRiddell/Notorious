/// <reference lib="dom" />
/**
 * @module
 * Floating emoji (#984, ADR-0237), on the chrome story with another person on the board: Shift+E opens
 * the picker, a button sends an emoji that rises over the canvas and is gone when its flight
 * ends, a second one inside the gap is refused and draws nothing, the keys 1 to 8 send without the
 * picker, and Ayo's new count draws Ayo's emoji at Ayo's pointer while a count seen first, as on
 * joining, draws nothing.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { chromeReady, pressWithMouse } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { SHOWN_PRESENCE } from "../../packages/plugin-presence/src/presenceShown.ts";
import { expectPressed } from "./pressedChecks.ts";

/**
 * Who a story's own floats are shown for, as a board's part shows its own.
 */
const STORY_FLOATS = {};

/**
 * The emoji drawn rising now, in order.
 */
function rising(): string[] {
  return [...document.querySelectorAll("[data-floating-emoji]")].map((node) =>
    node.getAttribute("data-floating-emoji") ?? ""
  );
}

/**
 * Records every emoji that is drawn rising from now until `stop` is called, so a check that a press was
 * refused does not depend on how long a slow machine took, which the 1.8 s flight can run out in.
 */
function recordRising(): { readonly seen: string[]; readonly stop: () => void } {
  const seen: string[] = [];
  const note = (node: Node): void => {
    if (!(node instanceof Element)) return;
    const own = node.getAttribute("data-floating-emoji");
    if (own !== null) seen.push(own);
    for (const inner of node.querySelectorAll("[data-floating-emoji]")) {
      seen.push(inner.getAttribute("data-floating-emoji") ?? "");
    }
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach(note);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return { seen, stop: () => observer.disconnect() };
}

/**
 * The picker's button for `emoji`.
 */
function choice(emoji: string): HTMLElement {
  const button = document.querySelector(`[data-emoji-choice="${emoji}"]`);
  if (!(button instanceof HTMLElement)) {
    throw new StoryCheckError(`no picker button for ${emoji}`);
  }
  return button;
}

/**
 * Shift+E opens the picker, a button floats its emoji, a quicker one is refused, a key floats without
 * the picker, and Ayo's emoji rises from Ayo's pointer.
 */
export async function floatsEmoji(): Promise<void> {
  await chromeReady();
  await pressKey("E", { shiftKey: true });
  await waitUntil(
    () => document.querySelector("[data-emoji-picker]") !== null,
    "the picker opens",
  );
  // Held down, an emoji's button takes the pressed fill and scale (#1696).
  await expectPressed(choice("applause"), "accent-pressed", true, "an emoji's button");
  const recorded = recordRising();
  await pressWithMouse(choice("applause"));
  await waitUntil(() => recorded.seen.length >= 1, "the emoji rises");
  expectEqual(recorded.seen[0], "applause", "the emoji sent");
  // A second press inside the gap draws nothing: no emoji but the first was ever drawn.
  await pressWithMouse(choice("fire"));
  await animationFrames(3);
  recorded.stop();
  expectEqual(recorded.seen.join(","), "applause", "a quicker one is refused");
  await waitUntil(
    () => rising().length === 0,
    "the flight ends and the emoji goes",
  );
  expectEqual(
    SHOWN_PRESENCE.shown.floaters.length,
    0,
    "the store forgets it",
  );
  await pressKey("E", { shiftKey: true });
  await waitUntil(
    () => document.querySelector("[data-emoji-picker]") === null,
    "Shift+E closes it",
  );
  await pressKey("3");
  await waitUntil(
    () => rising().includes("party"),
    "the key 3 floats the third emoji",
  );
  await heardFromAyo();
}

/**
 * An emoji from Ayo, as the controller hands the chrome one when Ayo's count changes (the watcher
 * is proven in the app's unit tests): it rises at Ayo's place in Ayo's color, then goes.
 */
async function heardFromAyo(): Promise<void> {
  await waitUntil(() => rising().length === 0, "the last flight ends");
  SHOWN_PRESENCE.addFloater(STORY_FLOATS, {
    id: 900,
    emoji: "fire",
    x: 400,
    y: 300,
    drift: 12,
    session: "peer-ayo",
  });
  await waitUntil(() => rising().includes("fire"), "Ayo's emoji rises");
  const layer = document.querySelector("[data-floating-emoji-layer]");
  expectTrue(
    layer?.getAttribute("aria-hidden") === "true",
    "the layer is hidden from readers",
  );
  await waitUntil(() => rising().length === 0, "Ayo's flight ends");
}
