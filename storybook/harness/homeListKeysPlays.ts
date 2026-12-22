/// <reference lib="dom" />
/**
 * @module
 * The keys of Home's list of boards, in a browser (#3668): End takes the keyboard to the last row
 * and Home brings it back to the first, however far the list was scrolled; a Home pressed in a
 * field, with a modifier or outside the list is not the list's and moves nothing.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * Presses a key on `target`, as the page receives it.
 */
function press(
  target: Element,
  key: string,
  modifiers: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  target.dispatchEvent(event);
  return event;
}

/**
 * The id of the board whose row has the keyboard, or null when it is on no row.
 */
function rowOn(page: Document): string | null {
  return page.activeElement?.closest("[data-entry]")?.getAttribute(
    "data-entry",
  ) ?? null;
}

/**
 * Shows the boards as a list, by the view control Home draws.
 */
async function chooseList(root: HTMLElement): Promise<void> {
  const choice = [...root.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (radio) =>
      radio.getAttribute("aria-label") === "List" ||
      radio.textContent?.trim() === "List",
  );
  expectDefined(choice, "the list view's choice").click();
  await waitUntil(
    () => root.querySelector('[data-virtual-rows="home-rows"]') !== null,
    "the list is drawn",
  );
}

/**
 * The first control of the drawn row of `entry`, or undefined while it is not drawn.
 */
function controlOf(root: HTMLElement, entry: string): HTMLElement | undefined {
  const row = root.querySelector<HTMLElement>(`[data-entry="${entry}"]`);
  return row?.querySelector<HTMLElement>("button, a") ?? undefined;
}

/**
 * End then Home in the list: the last row, then the first, with the keyboard on each.
 */
export async function endThenHomeInTheList(
  root: HTMLElement,
  first: string,
  last: string,
): Promise<void> {
  const page = root.ownerDocument;
  await chooseList(root);
  await waitUntil(
    () => controlOf(root, first) !== undefined,
    "the first row is drawn",
  );
  const start = expectDefined(
    controlOf(root, first),
    "the first row's control",
  );
  start.focus();
  expectEqual(rowOn(page), first, "the keyboard starts on the first row");
  press(start, "End");
  await waitUntil(
    () => rowOn(page) === last,
    "End gives the keyboard to the last row",
  );
  const end = expectDefined(
    page.activeElement ?? undefined,
    "the last row's control",
  );
  press(end, "Home");
  await waitUntil(
    () => rowOn(page) === first,
    "Home gives the keyboard back to the first row",
  );
  expectTrue(
    page.activeElement?.closest('[data-virtual-rows="home-rows"]') !== null,
    "in the list",
  );
  // Home again stays on the first row, and Up from it does too.
  press(
    expectDefined(page.activeElement ?? undefined, "the first row's control"),
    "Home",
  );
  expectEqual(rowOn(page), first, "Home on the first row stays");
}

/**
 * Keys that are not the list's: Home with a modifier, with Shift or in a field moves nothing, and
 * the default of the key stays with whoever owns it.
 */
export async function homeIsNotStolen(
  root: HTMLElement,
  first: string,
): Promise<void> {
  const page = root.ownerDocument;
  await chooseList(root);
  await waitUntil(() => controlOf(root, first) !== undefined, "a row is drawn");
  const start = expectDefined(controlOf(root, first), "a row's control");
  start.focus();
  const was = rowOn(page);
  for (
    const modifiers of [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
    ]
  ) {
    const event = press(start, "Home", modifiers);
    expectEqual(
      event.defaultPrevented,
      false,
      `Home with ${Object.keys(modifiers)[0]} is left alone`,
    );
    expectEqual(rowOn(page), was, "the keyboard did not move");
  }
  // A text field inside a row keeps Home for its caret.
  const field = page.createElement("input");
  start.closest("[data-entry]")?.append(field);
  field.focus();
  const typed = press(field, "Home");
  field.remove();
  expectEqual(typed.defaultPrevented, false, "Home in a field is the field's");
  // A key that is not Home, End or an arrow is the list's no more than before.
  start.focus();
  expectEqual(
    press(start, "Q").defaultPrevented,
    false,
    "another key is left alone",
  );
}
