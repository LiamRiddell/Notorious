/// <reference lib="dom" />
/**
 * @module
 * Play steps for the editor-unavailable notice (ADR-0167): it names what failed in the kit's
 * danger strip, leaves the read-only card to read, says the text is safe, and Try again asks for
 * the editor once more.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { EDITOR_RETRIES } from "./editorUnavailableStory.tsx";

/**
 * The notice is drawn as an alert beside the card, and Try again runs the retry once per press.
 */
export async function noticeOffersTryAgain(): Promise<void> {
  EDITOR_RETRIES.count = 0;
  // The wrapper holds the stand-in card and the notice.
  await waitUntil(
    () => document.querySelector("[data-editor-unavailable]") !== null,
    "the notice",
  );
  const wrapper = expectDefined(
    document.querySelector<HTMLElement>("[data-editor-unavailable]") ??
      undefined,
    "the notice's wrapper",
  );
  // The card stays drawn to read.
  const card = expectDefined(
    wrapper.querySelector("[data-story-card]") ?? undefined,
    "the read-only card",
  );
  expectTrue(
    (card.textContent ?? "").includes("2 * 640"),
    "the card still shows the text",
  );
  // The strip is an alert that names the failure and says the text is safe.
  const alert = expectDefined(
    wrapper.querySelector('[role="alert"]') ?? undefined,
    "the alert strip",
  );
  const words = alert.textContent ?? "";
  expectTrue(words.includes("Editing could not start"), "it names what failed");
  expectTrue(
    words.includes("The text is safe on the board"),
    "it says nothing was lost",
  );
  // Try again asks for the editor once more.
  const button = expectDefined(
    [...alert.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes("Try again")
    ),
    "the Try again button",
  );
  button.click();
  expectEqual(EDITOR_RETRIES.count, 1, "one press, one retry");
}
