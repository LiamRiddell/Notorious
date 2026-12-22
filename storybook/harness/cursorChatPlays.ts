/// <reference lib="dom" />
/**
 * @module
 * The person's own side of cursor chat (#985, ADR-0238), on the chrome story: the slash opens a
 * one-line input at the cursor and focuses it, the field holds at most 80 characters, Escape
 * closes it, and Enter sends the message through `app.view.say`, after which the person sees
 * their message in a bubble in their own cursor color. What others see is in "Board/Cursors".
 */
import { MAX_CHAT } from "@notorious/protocol";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { chromeReady } from "./chromePlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { SHOWN_PRESENCE } from "../../packages/plugin-presence/src/presenceShown.ts";

/**
 * The chat input, once it shows.
 */
function chatField(): HTMLInputElement {
  const field = document.querySelector("[data-chat-input] input");
  if (!(field instanceof HTMLInputElement)) {
    throw new StoryCheckError("no chat input");
  }
  return field;
}

/**
 * Presses a key on the chat input, as the keyboard does.
 */
function keyOnField(key: string): void {
  chatField().dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

/**
 * The open chat is a card with its actions inside it, not a bare field: Send is dimmed while the
 * field is empty and ready once there is text, and Close is in the card.
 */
async function expectCard(): Promise<void> {
  const card = document.querySelector<HTMLElement>("[data-chat-input]");
  expectTrue(card?.classList.contains("nui-composer") === true, "a composer card");
  const send = card?.querySelector<HTMLButtonElement>("button[aria-label='Send']");
  const dimmed = () => send?.disabled === true;
  expectTrue(dimmed(), "Send is dimmed while the field is empty");
  expectTrue(
    card?.querySelector("button[aria-label='Close']") !== null,
    "Close is inside the card",
  );
  typeInto(chatField(), "On");
  await animationFrames(2);
  expectTrue(!dimmed(), "Send is ready once there is text");
  typeInto(chatField(), "");
  await animationFrames(1);
}

/**
 * The slash opens the input and focuses it; Escape closes it; typing and Enter send, and the
 * person's own message shows as text in a bubble.
 */
export async function typesACursorChat(): Promise<void> {
  await chromeReady();
  await settledHarness();
  // The slash opens the input at the cursor and gives it the keyboard.
  await pressKey("/");
  await waitUntil(
    () => document.querySelector("[data-chat-input]") !== null,
    "the input opens",
  );
  expectEqual(
    document.activeElement,
    chatField(),
    "the input has the keyboard",
  );
  expectEqual(
    chatField().maxLength,
    MAX_CHAT,
    "the input holds at most the limit",
  );
  await expectCard();
  // Escape closes it and keeps nothing.
  keyOnField("Escape");
  await waitUntil(
    () => document.querySelector("[data-chat-input]") === null,
    "Escape closes it",
  );
  expectTrue(SHOWN_PRESENCE.shown.chat === null, "nothing is kept");
  // Typed again, a message with markup in it is sent by Enter.
  await pressKey("/");
  await waitUntil(
    () => document.querySelector("[data-chat-input]") !== null,
    "the input again",
  );
  typeInto(chatField(), "On my way <b>now</b>");
  await animationFrames(1);
  keyOnField("Enter");
  // The sent message shows as text, the input has gone.
  await waitUntil(
    () => document.querySelector("[data-chat-sent]") !== null,
    "the sent bubble",
  );
  const bubble = document.querySelector("[data-chat-sent]");
  expectEqual(
    bubble?.textContent,
    "On my way <b>now</b>",
    "the message is shown as text",
  );
  expectEqual(bubble?.querySelector("b"), null, "markup makes no element");
  expectTrue(
    document.querySelector("[data-chat-input]") === null,
    "the input is gone",
  );
}
