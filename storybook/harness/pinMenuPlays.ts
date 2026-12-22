/// <reference lib="dom" />
/**
 * @module
 * The menu a right-click on a comment pin opens (#1834): Open thread, Resolve, Mark read or unread,
 * Copy link to thread and, for a thread the person started, Delete thread; each row does what the
 * card's own button does, and Escape puts the focus back on the pin. Thread t1 is Ana's own and
 * arrives unread, t2 is Ben's.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { COMMENT_CALLS } from "./commentsStory.tsx";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The pin button of thread `id`, once the pins are drawn.
 */
async function pinOf(id: string): Promise<HTMLElement> {
  const selector = `[data-comment-pin='${id}'] > button`;
  await waitUntil(() => document.querySelector(selector) !== null, `the pin of ${id}`);
  const pin = document.querySelector<HTMLElement>(selector);
  if (pin === null) throw new StoryCheckError(`no pin for ${id}`);
  return pin;
}

/**
 * The rows of the open menu, by their words.
 */
function rows(): string[] {
  const items = document.querySelectorAll<HTMLElement>("[role='menu'] [role^='menuitem']");
  return [...items].map((item) => item.textContent?.trim() ?? "");
}

/**
 * Right-clicks thread `id`'s pin as the browser sends it, at the pin's middle, and waits for the
 * menu to be drawn.
 */
async function openMenuOn(id: string): Promise<void> {
  const pin = await pinOf(id);
  const box = pin.getBoundingClientRect();
  pin.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
  await waitUntil(() => rows().length > 0, "the pin's menu");
  await animationFrames(2);
}

/**
 * Chooses the row named `label` of the open menu with a click.
 */
async function choose(label: string): Promise<void> {
  const items = [...document.querySelectorAll<HTMLElement>("[role='menu'] [role^='menuitem']")];
  const row = items.find((item) => item.textContent?.trim() === label);
  if (row === undefined) throw new StoryCheckError(`no row named ${label} in ${rows().join(", ")}`);
  row.click();
  await waitUntil(() => rows().length === 0, `the menu closed after ${label}`);
}

/**
 * Whether a call of `command` on thread `thread` was made.
 */
function called(command: string, thread: string): boolean {
  return COMMENT_CALLS.some((call) =>
    call.command === command && Reflect.get(call.input, "thread") === thread
  );
}

/**
 * A right-click opens the menu with the rows the thread allows: Ana's own, unread, offers Delete
 * and Mark read; Ben's offers no Delete; the rows run the card's commands, and Escape closes it.
 */
export async function pinMenuRowsAndCommands(): Promise<void> {
  await openMenuOn("t1");
  expectEqual(
    rows().join("|"),
    "Open thread|Resolve|Mark read|Copy link to thread|Delete thread",
    "Ana's own unread thread",
  );
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(escape);
  await waitUntil(() => rows().length === 0, "Escape closes the menu");
  await openMenuOn("t2");
  expectTrue(!rows().includes("Delete thread"), "no Delete on a thread Ben started");
  await choose("Copy link to thread");
  await waitUntil(() => called("app.comment.copy_link", "t2"), "the link copied");
  await openMenuOn("t1");
  await choose("Resolve");
  await waitUntil(() => called("board.comment.resolve", "t1"), "the thread resolved");
}

/**
 * Delete thread opens the card on its question and removes nothing until it is answered.
 */
export async function pinMenuDeleteAsksFirst(): Promise<void> {
  await openMenuOn("t1");
  await choose("Delete thread");
  await waitUntil(() => document.querySelector("[role='alertdialog']") !== null, "the question");
  expectTrue(!called("board.comment.remove", "t1"), "nothing deleted before the answer");
}

/**
 * The menu left open on Ana's thread, for the screenshot.
 */
export async function pinMenuOpen(): Promise<void> {
  await openMenuOn("t1");
}
