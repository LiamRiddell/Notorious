/**
 * @module
 * The play every Select in the app gets (#1735, #3005): the kit's Select keeps no open state, so
 * each use must wire it, and a play that drives the real control proves it did. The control is found
 * by its accessible name and driven as a person drives it: a real press (pointer events, the
 * button focused), Enter or Space (a click with no pointer behind it), the arrows, Tab and Escape,
 * and a press on the scrim or the page behind it, checking each time where the keyboard is. A
 * Select that never opens fails the first wait.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The Select's trigger on the page: a combobox named `label`.
 */
function trigger(page: Document, label: string): HTMLButtonElement | null {
  return page.querySelector<HTMLButtonElement>(
    `[role="combobox"][aria-label="${label}"]`,
  );
}

/**
 * The Select's trigger, which a play that has waited for it may press.
 */
function triggerOf(page: Document, label: string): HTMLButtonElement {
  return expectDefined(
    trigger(page, label) ?? undefined,
    `the ${label} Select`,
  );
}

/**
 * Whether the page draws an open list.
 */
function listShown(page: Document): boolean {
  return page.querySelector('[role="listbox"]') !== null;
}

/**
 * A key on the element the keyboard is on.
 */
function pressKey(page: Document, key: string): void {
  (page.activeElement ?? page.body).dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * A real press of `target`, as a pointer makes it: the button takes the keyboard, the pointer
 * events and the mouse events come in order, and the click follows with one press behind it.
 */
function press(target: Element): void {
  if (target instanceof HTMLElement) target.focus();
  const at = {
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 0,
  } as const;
  for (const kind of ["pointerdown", "mousedown"]) {
    target.dispatchEvent(
      new PointerEvent(kind, { ...at, pointerType: "mouse" }),
    );
  }
  for (const kind of ["pointerup", "mouseup"]) {
    target.dispatchEvent(
      new PointerEvent(kind, { ...at, pointerType: "mouse" }),
    );
  }
  target.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }));
}

/**
 * Opens the list of `label` by a real press and checks it is open with the keyboard on the trigger
 * as drawn now, then closes it by pressing the trigger again.
 */
async function pressOpensAndCloses(
  page: Document,
  label: string,
): Promise<void> {
  const aria = () => trigger(page, label)?.getAttribute("aria-expanded");
  expectEqual(aria(), "false", `${label} starts closed`);
  press(triggerOf(page, label));
  await waitUntil(() => listShown(page), `a press opens the ${label} list`);
  expectEqual(aria(), "true", `${label} says it is open`);
  await waitUntil(
    () => page.activeElement === trigger(page, label),
    `the keyboard is on the ${label} trigger after a press opens it`,
  );
  press(triggerOf(page, label));
  await waitUntil(
    () => !listShown(page),
    `a press on the ${label} trigger closes the list`,
  );
}

/**
 * Opens the list by a press and presses the scrim or the page behind it: the list closes and what
 * `stays` names (the dialog the Select sits in) is still there.
 */
async function outsidePressOnlyCloses(
  page: Document,
  label: string,
  stays: string | null,
): Promise<void> {
  press(triggerOf(page, label));
  await waitUntil(() => listShown(page), `the ${label} list opens to be left`);
  const behind = page.querySelector("[data-slot='overlay']") ?? page.body;
  press(behind);
  await waitUntil(
    () => !listShown(page),
    `a press outside closes the ${label} list`,
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  if (stays !== null) {
    expectTrue(page.querySelector(stays) !== null, `${stays} stays after it`);
  }
}

/**
 * Opens the list with Enter or Space (a click with no pointer), which puts the keyboard on an
 * option, moves it with an arrow when there is a second option, and closes with Escape giving the
 * keyboard back to the trigger.
 */
async function keyboardOpensAndLeaves(
  page: Document,
  label: string,
  stays: string | null,
) {
  // Enter and Space press the button, which clicks with no pointer behind it.
  trigger(page, label)?.focus();
  trigger(page, label)?.click();
  await waitUntil(
    () => listShown(page),
    `Enter or Space opens the ${label} list`,
  );
  await waitUntil(
    () => page.activeElement?.getAttribute("role") === "option",
    `the keyboard goes into the ${label} list after Enter or Space`,
  );
  // An arrow moves the keyboard from one option to the next.
  const first = page.activeElement;
  if (page.querySelectorAll('[role="option"]').length > 1) {
    pressKey(page, "ArrowDown");
    expectTrue(
      page.activeElement !== first,
      `an arrow moves between the ${label} options`,
    );
  }
  // Escape closes the list and nothing else.
  pressKey(page, "Escape");
  await waitUntil(() => !listShown(page), `Escape closes the ${label} list`);
  if (stays !== null) {
    expectTrue(
      page.querySelector(stays) !== null,
      `${stays} stays after Escape`,
    );
  }
  await waitUntil(
    () => page.activeElement === trigger(page, label),
    `the keyboard is back on ${label}`,
  );
}

/**
 * Drives a Select named `label` as a person does and chooses the row with the text `item`: a press
 * opens it and a second closes it, a press behind it only closes it, Enter or Space opens it with
 * the keyboard inside, Tab leaves it closed, an arrow on the trigger opens it again, and Enter on
 * the row chooses it. `stays` is something that must stay on the page after each close (the dialog
 * the Select sits in), a selector.
 */
export async function drivesSelect(
  page: Document,
  label: string,
  item: string,
  stays: string | null = null,
): Promise<void> {
  await waitUntil(() => trigger(page, label) !== null, `the ${label} Select`);
  await pressOpensAndCloses(page, label);
  await outsidePressOnlyCloses(page, label, stays);
  await keyboardOpensAndLeaves(page, label, stays);
  // Tab out of an open list closes it and takes nothing with it.
  trigger(page, label)?.click();
  await waitUntil(
    () => listShown(page),
    `the ${label} list opens to be tabbed out of`,
  );
  pressKey(page, "Tab");
  await waitUntil(() => !listShown(page), `Tab closes the ${label} list`);
  // An arrow on the trigger opens it with the keyboard in the list, and Enter on a row chooses it.
  await waitUntil(
    () => trigger(page, label) !== null,
    `the ${label} trigger is drawn again`,
  );
  trigger(page, label)?.focus();
  pressKey(page, "ArrowDown");
  await waitUntil(() => listShown(page), `an arrow opens the ${label} list`);
  await waitUntil(
    () => page.activeElement?.getAttribute("role") === "option",
    `the keyboard goes into the ${label} list`,
  );
  const row = [...page.querySelectorAll<HTMLElement>('[role="option"]')].find((
    one,
  ) => one.textContent?.trim() === item);
  expectTrue(row !== undefined, `the ${label} list offers ${item}`);
  row?.focus();
  pressKey(page, "Enter");
  await waitUntil(() => !listShown(page), `a choice closes the ${label} list`);
}
