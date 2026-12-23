/// <reference lib="dom" />
/**
 * @module
 * The checks of the model menu's stories (agent chat step 12d, docs/features/agent-chat.md section
 * 5.24): the chip shows the agent's model, the menu opens from the lists at once and draws only the
 * rows in view of five hundred, typing narrows, Up, Down and Enter choose and give the keyboard back
 * to the chip, Escape closes the menu before it leaves the chat, a turned off agent says what is
 * missing and offers one way forward without changing its model, and an agent with no model asks to
 * choose one. Each play reads only what a person or a screen reader meets.
 */
import { expectEqual, expectTrue } from "./assertions.ts";
import { host, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

function chip(context: Context): HTMLButtonElement | null {
  return context.canvasElement.querySelector<HTMLButtonElement>(
    "[data-chat-model-chip]",
  );
}

function menu(context: Context): HTMLElement | null {
  return context.canvasElement.querySelector<HTMLElement>("[data-model-menu]");
}

function options(context: Context): HTMLElement[] {
  return [
    ...context.canvasElement.querySelectorAll<HTMLElement>("[data-model-row]"),
  ];
}

function search(context: Context): HTMLInputElement | null {
  return context.canvasElement.querySelector<HTMLInputElement>(
    "[data-model-search]",
  );
}

/**
 * Types `text` into the search field as a person does: the value and an input event.
 */
function type(context: Context, text: string): void {
  const input = search(context);
  if (input === null) return;
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  set?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function press(context: Context, key: string): void {
  search(context)?.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

async function ready(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the chat floats");
  expectTrue(await until(() => chip(context) !== null), "the chip is drawn");
}

async function openMenu(context: Context): Promise<void> {
  chip(context)?.click();
  expectTrue(
    await until(() => menu(context) !== null && options(context).length > 0),
    "the menu opens",
  );
}

/**
 * The chip shows the agent's model, the menu draws a window of the rows, typing narrows, and Enter
 * chooses and gives the keyboard back to the chip.
 */
export async function menuChooses(context: Context): Promise<void> {
  // The chip, then the menu from the lists at once, then a search and a keyboard choice.
  await ready(context);
  expectEqual(
    chip(context)?.textContent?.includes("claude-sonnet-4"),
    true,
    "the model is on the chip",
  );
  await openMenu(context);
  expectEqual(
    document.activeElement,
    search(context),
    "the keyboard is in the search field",
  );
  const drawn = options(context).length;
  expectTrue(
    drawn > 0 && drawn < 60,
    `only the rows in view are drawn, not five hundred: ${drawn}`,
  );
  // The groups, by structure and not by words, so the mirrored language reads the same.
  const sections = [
    ...context.canvasElement.querySelectorAll("[data-model-head]"),
  ]
    .map((head) => head.getAttribute("data-model-head"));
  expectEqual(
    sections.join(","),
    "favorites,recents,provider,provider",
    "favorites, recent, two providers",
  );
  type(context, "gemini");
  expectTrue(
    await until(() => options(context).length === 1),
    "typing narrows to the match",
  );
  press(context, "ArrowDown");
  press(context, "Enter");
  expectTrue(
    await until(() => menu(context) === null),
    "choosing closes the menu",
  );
  expectEqual(
    chip(context)?.textContent?.includes("gemini"),
    true,
    "the chip shows the new model",
  );
  expectEqual(
    document.activeElement,
    chip(context),
    "the keyboard is back on the chip",
  );
}

/**
 * A provider that lists forty models, more than the rows in view: the menu says how many there are,
 * draws only a window of them, and scrolling reaches the last, which a search also finds.
 */
export async function menuListsEveryModel(context: Context): Promise<void> {
  await ready(context);
  await openMenu(context);
  const count = () =>
    context.canvasElement.querySelector<HTMLElement>("[data-model-count]")?.textContent ?? "";
  // Forty of the first provider and three of the local one, said where the eye is.
  expectTrue(
    await until(() => count() === "43 models"),
    "the menu says how many models there are",
  );
  expectTrue(
    !options(context).some((row) => row.textContent?.includes("model-35")),
    "the last model is below the rows in view",
  );
  const viewport = context.canvasElement.querySelector<HTMLElement>(
    "[data-model-viewport]",
  );
  expectTrue(viewport !== null, "the list scrolls in its own viewport");
  if (viewport !== null) {
    viewport.scrollTop = viewport.scrollHeight;
    viewport.dispatchEvent(new Event("scroll"));
  }
  expectTrue(
    await until(() => options(context).some((row) => row.textContent?.includes("model-35"))),
    "scrolling to the end draws the last model",
  );
  type(context, "model-35");
  expectTrue(
    await until(() => options(context).length === 1),
    "a search finds the last model too",
  );
  expectEqual(count(), "1 model", "the count follows the search");
}

/**
 * Escape closes the menu and leaves the chat as it was.
 */
export async function escapeClosesTheMenuFirst(
  context: Context,
): Promise<void> {
  await ready(context);
  await openMenu(context);
  press(context, "Escape");
  expectTrue(
    await until(() => menu(context) === null),
    "Escape closes the menu",
  );
  expectEqual(
    host(context)?.getAttribute("data-shape"),
    "floating",
    "the chat stays open",
  );
  expectEqual(
    document.activeElement,
    chip(context),
    "the keyboard is back on the chip",
  );
}

/**
 * A turned off agent says what is missing and that nothing was switched, offers Choose another model,
 * and keeps its model until the person chooses.
 */
export async function turnedOffAgent(context: Context): Promise<void> {
  // The chip and the line first, then the one way forward, which opens the menu and changes nothing.
  await ready(context);
  expectEqual(
    chip(context)?.getAttribute("data-chat-model-chip"),
    "off",
    "the chip is in the off state",
  );
  const line = context.canvasElement.querySelector<HTMLElement>(
    "[data-chat-agent-off]",
  );
  expectTrue(line !== null, "the line is there");
  expectTrue(
    (line?.textContent ?? "").length > 20,
    "the line says what is missing",
  );
  expectEqual(
    line?.getAttribute("data-chat-agent-off"),
    "model.not-listed",
    "and why",
  );
  context.canvasElement.querySelector<HTMLElement>("[data-chat-choose-model]")
    ?.click();
  expectTrue(
    await until(() => menu(context) !== null && options(context).length > 0),
    "the one way forward opens the menu with its models",
  );
  expectEqual(
    chip(context)?.textContent?.includes("model-1"),
    true,
    "the model is unchanged",
  );
}

/**
 * An agent whose provider refused its key says so, in the line and in the field, and never says the
 * key is gone.
 */
export async function refusedKeyAgent(context: Context): Promise<void> {
  await ready(context);
  const line = context.canvasElement.querySelector<HTMLElement>("[data-chat-agent-off]");
  expectEqual(line?.getAttribute("data-chat-agent-off"), "provider.credential-refused", "why");
  const words = line?.textContent ?? "";
  expectTrue(words.includes("did not accept the key"), "the line says the key was refused");
  expectTrue(!/is gone/.test(words), "and never that it is gone");
  const field = context.canvasElement.querySelector<HTMLTextAreaElement>("textarea");
  expectTrue(
    !(field?.placeholder ?? "").includes("Choose a model to start"),
    "the field does not ask for a model that is already chosen",
  );
}

/**
 * An agent with no model asks to choose one.
 */
export async function chooseAModel(context: Context): Promise<void> {
  await ready(context);
  expectEqual(
    chip(context)?.textContent?.includes("Choose a model"),
    true,
    "the chip asks",
  );
}

/**
 * A key press aimed at `target`, as a keyboard makes it. Answers the event, so the play reads
 * whether anything took it.
 */
function keyOn(
  target: Element | null,
  key: string,
  modifiers: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  target?.dispatchEvent(event);
  return event;
}

/**
 * Enter on Manage providers and on a provider's Refresh is that button's own: it never chooses the
 * highlighted model, never takes the key from the button, and the agent keeps its model.
 */
export async function enterOnAButtonIsTheButtons(context: Context): Promise<void> {
  // Tab reaches the buttons; Enter on one must be the button's, not the highlighted row's.
  await ready(context);
  await openMenu(context);
  const before = chip(context)?.textContent;
  const manage = context.canvasElement.querySelector<HTMLElement>("[data-model-manage]");
  const refresh = context.canvasElement.querySelector<HTMLElement>("[data-model-refresh]");
  expectTrue(manage !== null && refresh !== null, "the buttons are in the menu");
  for (const button of [manage, refresh]) {
    button?.focus();
    for (const key of ["Enter", "ArrowDown", "ArrowUp", "PageDown", "d"]) {
      const event = keyOn(button, key, { ctrlKey: key === "d" });
      expectEqual(event.defaultPrevented, false, `${key} on a button is left to the button`);
    }
  }
  expectTrue(menu(context) !== null, "the menu is still open");
  expectEqual(chip(context)?.textContent, before, "the agent's model did not change");
  expectEqual(
    context.canvasElement.querySelectorAll("[data-model-star='on']").length,
    1,
    "no favorite changed",
  );
}

/**
 * Ctrl D in the search field keeps the highlighted model as a favorite and nothing else: the board's
 * duplicate never hears it, and Ctrl Shift D is not the menu's.
 */
export async function ctrlDKeepsAFavoriteAndDuplicatesNothing(context: Context): Promise<void> {
  // The star count says whether a favorite changed; a window listener says whether anyone else heard.
  await ready(context);
  await openMenu(context);
  const stars = () => context.canvasElement.querySelectorAll("[data-model-star='on']").length;
  const before = stars();
  let heard = 0;
  const listen = () => void (heard += 1);
  globalThis.addEventListener("keydown", listen);
  const shifted = keyOn(search(context), "D", { ctrlKey: true, shiftKey: true });
  expectEqual(shifted.defaultPrevented, false, "Ctrl Shift D is not the menu's");
  expectEqual(stars(), before, "and keeps nothing");
  heard = 0;
  const plain = keyOn(search(context), "d", { ctrlKey: true });
  globalThis.removeEventListener("keydown", listen);
  expectEqual(plain.defaultPrevented, true, "Ctrl D is taken");
  expectEqual(heard, 0, "and goes no further, so the board duplicates nothing");
  expectTrue(await until(() => stars() !== before), "the highlighted model's star changed");
}
