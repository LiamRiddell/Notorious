/// <reference lib="dom" />
/**
 * @module
 * Two states of the comments (#1804): pins hidden with Shift+C draw nothing on the board while
 * the threads stay in the panel, and a reply the board refuses keeps what was typed in the box,
 * posts no message and leaves the card open.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { COMMENT_CALLS } from "./commentsStory.tsx";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * Pins hidden: the layer says so and draws no pin, and the panel still lists the threads.
 */
export async function commentsHidden(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-comment-layer]") !== null,
    "the comment layer",
  );
  await animationFrames(2);
  const layer = document.querySelector("[data-comment-layer]");
  expectEqual(layer?.getAttribute("data-comments-shown"), "false", "the pins are hidden");
  expectEqual(document.querySelectorAll("[data-comment-pin] > button").length, 0, "no pin drawn");
  expectTrue(
    document.querySelectorAll("[data-comments-list-row]").length > 0,
    "the panel still lists the threads",
  );
}

/**
 * Types `text` into the reply box as the browser would, so React hears an input.
 */
function typeReply(area: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(area, text);
  area.setSelectionRange(text.length, text.length);
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * A reply the board refuses: the command is asked, no message joins the thread, and the box
 * keeps what was typed.
 */
export async function commentsRefusedPost(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-comment-pin] textarea") !== null,
    "the reply box",
  );
  const area = document.querySelector<HTMLTextAreaElement>("[data-comment-pin] textarea");
  if (area === null) throw new StoryCheckError("no reply box");
  const messages = () =>
    document.querySelectorAll("[data-comment-pin='t1'] [data-comment-message]");
  const before = messages().length;
  typeReply(area, "Kept when refused");
  // Enter posts; the refusing board answers no.
  area.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
  await waitUntil(
    () => COMMENT_CALLS.some((call) => call.command === "board.comment.reply"),
    "the reply to be asked",
  );
  await animationFrames(3);
  expectEqual(messages().length, before, "no message joined the thread");
  const kept = document.querySelector<HTMLTextAreaElement>("[data-comment-pin] textarea");
  expectEqual(kept?.value, "Kept when refused", "the box keeps what was typed");
}
