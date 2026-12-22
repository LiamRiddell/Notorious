/// <reference lib="dom" />
/**
 * @module
 * The palette's no match state (§4.12, #1712): words no command matches draw the kit EmptyState
 * with one action, Clear search, and pressing it empties the field, gives it the keyboard back and
 * lists every command again.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { keyOnFocus } from "./railPlays.ts";

/**
 * The palette's field.
 */
function field(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>("[data-command-palette] input");
  if (input === null) throw new StoryCheckError("no command palette");
  return input;
}

/**
 * How many commands the palette lists now.
 */
function listed(): number {
  return document.querySelectorAll("[data-command-palette] [data-command]").length;
}

/**
 * Words no command matches offer one action, Clear search: pressed, the field is empty, holds the
 * keyboard again and every command is listed.
 */
export async function paletteClearSearch(): Promise<void> {
  await settledHarness();
  await keyOnFocus("/", { ctrlKey: true });
  await waitUntil(() => document.activeElement === field(), "the keyboard in the palette");
  // Words nothing matches draw the empty state and its one action.
  typeInto(field(), "zzzz");
  await waitUntil(
    () => document.querySelector("[data-command-palette-empty] .nui-empty-state") !== null,
    "the no match empty state",
  );
  const actions = document.querySelectorAll<HTMLButtonElement>(
    "[data-command-palette-empty] button",
  );
  expectEqual(actions.length, 1, "one action");
  // Clear search empties the field and hands the keyboard back to it.
  actions[0]?.click();
  await waitUntil(() => field().value === "" && listed() > 0, "the search cleared");
  expectTrue(document.activeElement === field(), "the field has the keyboard again");
  await keyOnFocus("Escape");
  await waitUntil(
    () => document.querySelector("[data-command-palette]") === null,
    "the palette closed",
  );
}
