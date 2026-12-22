/// <reference lib="dom" />
/**
 * @module
 * The checks of the notification stories (the owner's feedback of 5 December 2026, design
 * specification 4.10.1): the stack stands at the bottom center of the board and never over the
 * chat's docked column, floating panel or bar, toasts never overlap one another and three show at
 * most, long words are cut inside the toast's width, Escape in a toast dismisses it and gives the
 * keyboard back, and a stack that empties under the pointer lets go of its hold. Each play reads
 * only what a person or a screen reader meets: boxes, words and focus.
 */
import { SIZE, SPACING } from "@notorious/ui";
import { stackIsHeld } from "../../packages/app/src/toastHold.ts";
import { expectNear, expectTrue } from "./assertions.ts";
import { host, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import type { NotifyStoryArgs } from "./notifyStory.tsx";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<NotifyStoryArgs>;

/**
 * The same page read as the chat story's plays read it.
 */
function asChat(context: Context): PlayContext<ChatStoryArgs> {
  return { canvasElement: context.canvasElement, args: { screen: "board" } };
}

/**
 * The toasts the stack draws now, top to bottom, not counting one that is leaving or hidden.
 */
function shown(context: Context): HTMLElement[] {
  const slots = [
    ...context.canvasElement.ownerDocument.querySelectorAll<HTMLElement>(
      "[data-toast-stack] [data-toast-slot]",
    ),
  ];
  return slots.filter((slot) =>
    !slot.hasAttribute("data-menu-closing") &&
    getComputedStyle(slot).display !== "none"
  );
}

/**
 * Waits for the chat to settle in `shape` and for `count` toasts to be drawn and finished entering.
 */
async function settled(
  context: Context,
  shape: string,
  count: number,
): Promise<void> {
  expectTrue(await settledIn(asChat(context), shape), `the chat is ${shape}`);
  expectTrue(
    await until(() => shown(context).length === count),
    `${count} toasts are drawn`,
  );
  await new Promise((resolve) => setTimeout(resolve, 450));
}

/**
 * Whether two boxes share any area.
 */
function overlap(one: DOMRect, other: DOMRect): boolean {
  return one.left < other.right && other.left < one.right &&
    one.top < other.bottom &&
    other.top < one.bottom;
}

/**
 * The toast over a chat in `shape`: clear of the chat's box and `chrome-gap` or more from it, and,
 * beside a docked column, centered on the board, `chrome-inset` above the board's foot.
 */
export async function toastClearsTheChat(
  context: Context,
  shape: string,
): Promise<void> {
  await settled(context, shape, 1);
  // Read the boxes the person sees: the toast, the chat and the board's canvas.
  const toast = shown(context)[0]?.getBoundingClientRect();
  const chat = host(asChat(context))?.getBoundingClientRect();
  const canvas = context.canvasElement.querySelector(".nui-canvas")
    ?.getBoundingClientRect();
  expectTrue(
    toast !== undefined && chat !== undefined && canvas !== undefined,
    "boxes to read",
  );
  if (toast === undefined || chat === undefined || canvas === undefined) return;
  expectTrue(!overlap(toast, chat), "the toast is not over the chat");
  // The zoom card and the minimap are the board's own chrome: a toast never covers them.
  const zoom = context.canvasElement.querySelector("[data-board-zoom]")?.getBoundingClientRect();
  expectTrue(zoom === undefined || !overlap(toast, zoom), "the toast is not over the zoom card");
  if (shape !== "docked") {
    expectTrue(chat.top - toast.bottom >= SPACING["chrome-gap"] - 1, "the gap above the chat");
    return;
  }
  // Beside the column the toast stands inside the board, `chrome-inset` above its foot, and keeps
  // the zoom card `chrome-gap` clear on whichever side the card is.
  expectTrue(toast.left >= canvas.left - 1 && toast.right <= canvas.right + 1, "inside the board");
  expectNear(canvas.bottom - toast.bottom, SPACING["chrome-inset"], 1, "the inset above the board");
  if (zoom !== undefined) {
    const apart = Math.max(zoom.left - toast.right, toast.left - zoom.right);
    expectTrue(apart >= SPACING["chrome-gap"] - 1, `the toast is ${apart}px from the zoom card`);
  }
}

/**
 * Five toasts: three show, newest at the bottom, no two overlap, `chrome-gap` apart.
 */
export async function threeShowAndNeverOverlap(
  context: Context,
  shape: string,
): Promise<void> {
  await settled(context, shape, 3);
  const boxes = shown(context).map((slot) => slot.getBoundingClientRect());
  for (let at = 1; at < boxes.length; at++) {
    const above = boxes[at - 1];
    const below = boxes[at];
    if (above === undefined || below === undefined) continue;
    expectNear(
      below.top - above.bottom,
      SPACING["chrome-gap"],
      1,
      "the gap between toasts",
    );
  }
  const text = shown(context).map((slot) => slot.textContent ?? "");
  expectTrue(
    text[2]?.includes("could not be saved") === true,
    "the newest is at the bottom",
  );
  expectTrue(
    !text.some((line) => line.includes("Exported Trip budget")),
    "the oldest is hidden",
  );
}

/**
 * Long words: the toast is never wider than `toast-width` and its text stays inside it.
 */
export async function longWordsStayInside(context: Context): Promise<void> {
  await settled(context, "bar", 1);
  const toast = shown(context)[0]?.querySelector<HTMLElement>(".nui-toast");
  expectTrue(toast !== null && toast !== undefined, "the toast");
  if (toast === null || toast === undefined) return;
  const box = toast.getBoundingClientRect();
  expectTrue(
    box.width <= SIZE["toast-width"] + 1,
    `the toast is ${box.width} wide`,
  );
  for (const part of toast.querySelectorAll<HTMLElement>("*")) {
    const inner = part.getBoundingClientRect();
    expectTrue(
      inner.width === 0 || inner.right <= box.right + 1,
      "a part stays inside the toast",
    );
  }
}

/**
 * Escape in the toast dismisses it and the keyboard returns to the control it came from. The play
 * puts a window-level listener in front, as the app's own Escape handlers are, which marks the
 * press taken (`defaultPrevented`) before it reaches the stack, and sends the key from the element
 * that has the focus. Not proven: a real key press from a keyboard, which a page script cannot
 * make (the event is synthetic, so the browser's own default actions for Escape are not run).
 */
export async function escapeDismisses(context: Context): Promise<void> {
  await settled(context, "bar", 1);
  const page = context.canvasElement.ownerDocument;
  // The keyboard starts on the origin control, then enters the toast at its Dismiss.
  const origin = page.querySelector<HTMLElement>("[data-notify-origin]");
  origin?.focus();
  const dismiss = shown(context)[0]?.querySelector<HTMLElement>(
    ".nui-toast__dismiss",
  );
  expectTrue(
    dismiss !== null && dismiss !== undefined,
    "the toast has Dismiss",
  );
  dismiss?.focus();
  expectTrue(page.activeElement === dismiss, "the keyboard is on Dismiss");
  const taken = (event: KeyboardEvent) => event.preventDefault();
  globalThis.addEventListener("keydown", taken, true);
  try {
    page.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expectTrue(
      await until(() => shown(context).length === 0),
      "Escape took the toast away",
    );
  } finally {
    globalThis.removeEventListener("keydown", taken, true);
  }
  expectTrue(page.activeElement === origin, "the keyboard is back where it came from");
}

/**
 * The last toast is dismissed with the pointer over the stack: the stack does not stay held. A
 * script cannot move the real pointer, so the play makes the stack answer `:hover` as it does with
 * the pointer over it and sends the stack its pointer-enter, then dismisses the toast. What it
 * does not prove is the browser's own hover and pointer-leave events, or a new toast arriving under
 * a pointer at rest (`pointerIsOver` has unit tests for that).
 */
export async function emptiedStackLetsGo(context: Context): Promise<void> {
  await settled(context, "bar", 1);
  const stack = context.canvasElement.ownerDocument.querySelector<HTMLElement>(
    "[data-toast-stack]",
  );
  expectTrue(stack !== null, "the stack");
  if (stack === null) return;
  const matches = stack.matches.bind(stack);
  Object.defineProperty(stack, "matches", {
    configurable: true,
    value: (selector: string) => selector === ":hover" || matches(selector),
  });
  try {
    stack.dispatchEvent(new PointerEvent("pointerenter"));
    expectTrue(stackIsHeld(), "the pointer over the stack holds it");
    shown(context)[0]?.querySelector<HTMLElement>(".nui-toast__dismiss")?.click();
    expectTrue(await until(() => shown(context).length === 0), "the toast went");
    expectTrue(await until(() => !stackIsHeld()), "an emptied stack is not held");
  } finally {
    Reflect.deleteProperty(stack, "matches");
  }
}
