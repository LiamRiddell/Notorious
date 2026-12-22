/// <reference lib="dom" />
/**
 * @module
 * Comment pins and their cards drawn from tokens (#1804): the pin 28 with its bottom start corner
 * square and `selection` while unread, the reply chip 20, the card 320 `chrome-gap` beside its pin
 * at `radius-island` joined by a 1 px leader, the composer at `radius-island-item`; the card
 * entering from its pin and leaving over its exit; the pin's focus ring and pressed scale; and a
 * message that arrives rising in. Presses are dispatched as the browser sends them.
 */
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectPressed } from "./pressedChecks.ts";

/**
 * The element matching `selector`, or a failed check.
 */
function found(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new StoryCheckError(`nothing matches ${selector}`);
  return element;
}

/**
 * Opens thread `t1`'s card and waits for its entrance to end.
 */
async function openCard(): Promise<HTMLElement> {
  await waitUntil(
    () => document.querySelector("[data-comment-pin='t1'] > button") !== null,
    "pins",
  );
  found("[data-comment-pin='t1'] > button").click();
  await waitUntil(() => document.querySelector(".nui-comment-card-place") !== null, "the card");
  const place = found(".nui-comment-card-place");
  await Promise.all(place.getAnimations().map((motion) => motion.finished));
  return place;
}

/**
 * The pin, its chip, the leader and the card at the sizes the tokens give.
 */
export async function pinAndCardMeasured(): Promise<void> {
  // The thread arrives unread, so its state is read before the card opens: opening the card reads
  // the thread (#209), and the pin then says read.
  await waitUntil(
    () => document.querySelector("[data-comment-pin='t1'] > button") !== null,
    "pins",
  );
  expectEqual(
    found("[data-comment-pin='t1'] > button").dataset["commentState"],
    "unread",
    "unread before the card opens",
  );
  // The pin and its chip, then the card, the gap and the leader, then the radii.
  const place = await openCard();
  const pin = found("[data-comment-pin='t1'] > button");
  const box = pin.getBoundingClientRect();
  expectNear(box.width, 28, 0.5, "the pin is 28");
  const style = getComputedStyle(pin);
  expectEqual(style.borderBottomLeftRadius, "0px", "its bottom start corner is square");
  expectEqual(pin.dataset["commentState"], "read", "read once the card is open");
  const chip = document.querySelector<HTMLElement>("[data-comment-pin='t1'] .nui-comment-replies");
  if (chip !== null) {
    expectNear(chip.getBoundingClientRect().height, 20, 0.5, "the reply chip is 20");
  }
  const card = found(".nui-comment-card").getBoundingClientRect();
  expectNear(card.width, 320, 0.5, "the card is 320");
  const gap = place.dataset["side"] === "right" ? card.left - box.right : box.left - card.right;
  expectNear(gap, 8, 1, "the card sits chrome-gap beside its pin");
  expectNear(
    found(".nui-comment-leader").getBoundingClientRect().width,
    8,
    0.5,
    "the leader spans the gap",
  );
  expectEqual(
    getComputedStyle(found(".nui-comment-card")).borderTopLeftRadius,
    "16px",
    "radius-island",
  );
  expectEqual(
    getComputedStyle(found(".nui-comment-composer")).borderTopLeftRadius,
    "12px",
    "radius-island-item",
  );
}

/**
 * Escape on an empty composer closes the card, which leaves over its exit before it goes.
 */
export async function cardLeavesOverItsExit(): Promise<void> {
  await openCard();
  found(".nui-comment-composer").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitUntil(
    () => document.querySelector(".nui-comment-card-place[data-leaving]") !== null,
    "leaving",
  );
  await waitUntil(
    () => document.querySelector(".nui-comment-card-place") === null,
    "gone after its exit",
  );
}

/**
 * The pin's focus ring and its pressed scale.
 */
export async function pinFocusAndPressed(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-comment-pin='t1'] > button") !== null,
    "pins",
  );
  const pin = found("[data-comment-pin='t1'] > button");
  pin.focus();
  await animationFrames(2);
  expectTrue(getComputedStyle(pin).outlineStyle !== "none", "the focus ring");
  // An unread pin keeps its selection fill and takes scale-pressed.
  await expectPressed(pin, "selection", true, "the pin");
}
