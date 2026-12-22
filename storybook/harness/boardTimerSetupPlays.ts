/// <reference lib="dom" />
/**
 * @module
 * The timer setup's plays (#1908), on the setup story (boardTimerSetupStory.tsx): the fields open
 * at 5 minutes with the 5 minute chip pressed; a chip fills the fields and Start runs its length;
 * 90 seconds typed in starts 1 minute 30 seconds; 5 seconds and 6 hours 1 second are refused in the
 * field with their reason and start nothing; Escape closes; and the chime switch flips.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { SETUP_CLOSES, SETUP_STARTS } from "./boardTimerSetupStory.tsx";
import { typeInto } from "./canvasControlsPlays.ts";
import { pressWithMouse } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The setup form on the page.
 */
async function setup(): Promise<HTMLElement> {
  await waitUntil(() => document.querySelector("[data-timer-setup]") !== null, "the setup");
  const form = document.querySelector<HTMLElement>("[data-timer-setup]");
  if (form === null) throw new StoryCheckError("no setup");
  return form;
}

/**
 * One of the setup's fields.
 */
function field(form: HTMLElement, name: "minutes" | "seconds"): HTMLInputElement {
  const input = form.querySelector<HTMLInputElement>(
    `[data-timer-${name}] input, input[data-timer-${name}]`,
  );
  if (input === null) throw new StoryCheckError(`no ${name} field`);
  return input;
}

/**
 * The setup's button whose words are `words`.
 */
function button(form: HTMLElement, words: string): HTMLButtonElement {
  const found = [...form.querySelectorAll<HTMLButtonElement>("button")].find((each) =>
    (each.textContent ?? "").trim() === words
  );
  if (found === undefined) throw new StoryCheckError(`no ${words} button`);
  return found;
}

/**
 * Fills the fields and presses Start, then waits for the form to settle.
 */
async function startWith(form: HTMLElement, minutes: string, seconds: string): Promise<void> {
  typeInto(field(form, "minutes"), minutes);
  typeInto(field(form, "seconds"), seconds);
  await waitUntil(() => field(form, "minutes").value === minutes, "the minutes typed");
  await pressWithMouse(button(form, "Start"));
}

/**
 * Opens at 5 minutes with its chip pressed; a chip fills the fields; Start runs the length.
 */
export async function setupStartsFromAChip(): Promise<void> {
  SETUP_STARTS.length = 0;
  const form = await setup();
  expectEqual(field(form, "minutes").value, "5", "5 minutes at first");
  expectEqual(button(form, "5 minutes").getAttribute("aria-pressed"), "true", "its chip pressed");
  await pressWithMouse(button(form, "15 minutes"));
  await waitUntil(() => field(form, "minutes").value === "15", "the chip filled the minutes");
  await pressWithMouse(button(form, "Start"));
  await waitUntil(() => SETUP_STARTS.length === 1, "a start");
  expectEqual(SETUP_STARTS[0], "15:0", "15 minutes");
}

/**
 * 1 minute 30 seconds typed in starts 90 seconds.
 */
export async function setupStartsFromTheFields(): Promise<void> {
  SETUP_STARTS.length = 0;
  const form = await setup();
  await startWith(form, "1", "30");
  await waitUntil(() => SETUP_STARTS.length === 1, "a start");
  expectEqual(SETUP_STARTS[0], "1:30", "1 minute 30 seconds");
}

/**
 * 5 seconds and 6 hours 1 second are refused with their reasons, and start nothing.
 */
export async function setupRefusesTooShortAndTooLong(): Promise<void> {
  SETUP_STARTS.length = 0;
  const form = await setup();
  await startWith(form, "0", "5");
  await waitUntil(
    () => (form.textContent ?? "").includes("at least 10 seconds"),
    "the short reason in the field",
  );
  await startWith(form, "360", "1");
  await waitUntil(
    () => (form.textContent ?? "").includes("at most 6 hours"),
    "the long reason in the field",
  );
  expectEqual(SETUP_STARTS.length, 0, "nothing started");
  expectTrue(
    form.querySelector("[aria-invalid='true']") !== null,
    "the field is marked invalid",
  );
}

/**
 * The chime switch flips, and Escape closes the setup.
 */
export async function setupChimeAndEscape(): Promise<void> {
  SETUP_CLOSES.length = 0;
  const form = await setup();
  const chime = form.querySelector<HTMLElement>("[role='switch']");
  if (chime === null) throw new StoryCheckError("no chime switch");
  const was = chime.getAttribute("aria-checked");
  await pressWithMouse(chime);
  await waitUntil(() => chime.getAttribute("aria-checked") !== was, "the chime switch flipped");
  field(form, "minutes").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitUntil(() => SETUP_CLOSES.length === 1, "closed with Escape");
}
