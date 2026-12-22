/// <reference lib="dom" />
/**
 * @module
 * The check of the chat's title row (the owner's feedback of 5 December 2026): in a shape the title
 * and the layout buttons sit `space-3` or more inside the host's edges on their own side, the title
 * and the buttons do not touch, every button keeps `hit-target-min`, and the first message starts
 * clear below the row with at least `space-3` of air. Each play reads only boxes the person sees.
 */
import { SIZE, SPACING } from "@notorious/ui";
import { chatStore } from "../../packages/plugin-ai-agent/src/chatStore.ts";
import { expectTrue } from "./assertions.ts";
import { field, host, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * The least air the row keeps from an edge and from the first message.
 */
const AIR = SPACING["space-3"];

/**
 * The row's real inset from the host's edges, `space-4` (`space-6` in full screen, which is more).
 * The check wants this and not the old `space-2`, so the cramped row cannot pass again.
 */
const INSET = SPACING["space-4"];

/**
 * Sends a question from the field with Enter, so a first message is on show.
 */
async function ask(context: Context): Promise<void> {
  chatStore.setDraft("What is selected?");
  field(context)?.focus();
  expectTrue(
    await until(() => field(context)?.value === "What is selected?"),
    "the question is in",
  );
  field(context)?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-chat-line]") !== null),
    "the first message is drawn",
  );
}

/**
 * The parts of the row and the first message, which a play reads the boxes of.
 */
interface RowParts {
  readonly root: HTMLElement;
  readonly title: HTMLElement;
  readonly first: HTMLElement;
  readonly buttons: readonly HTMLElement[];
}

/**
 * The row's parts, or a failed check naming the one missing.
 */
function rowParts(context: Context): RowParts {
  const root = host(context);
  const title = context.canvasElement.querySelector<HTMLElement>("[data-chat-title]");
  const first = context.canvasElement.querySelector<HTMLElement>("[data-chat-line]");
  const buttons = [...context.canvasElement.querySelectorAll<HTMLElement>("[data-chat-pill]")];
  expectTrue(
    root !== null && title !== null && first !== null,
    "the host, the title and a message",
  );
  expectTrue(buttons.length > 0, "the layout buttons are drawn");
  return { root, title, first, buttons };
}

/**
 * The title and the buttons sit `space-4` or more inside the host's edges, each on its own side.
 */
function sidesHaveRoom(parts: RowParts, rtl: boolean): void {
  const edge = parts.root.getBoundingClientRect();
  const text = parts.title.getBoundingClientRect();
  const room = rtl ? edge.right - text.right : text.left - edge.left;
  expectTrue(room >= INSET, `the title is ${room}px inside its edge, wanted ${INSET}`);
  const last = parts.buttons[parts.buttons.length - 1]?.getBoundingClientRect();
  const side = rtl ? (last?.left ?? 0) - edge.left : edge.right - (last?.right ?? 0);
  expectTrue(side >= INSET, `the buttons are ${side}px inside their edge, wanted ${INSET}`);
  const top = text.top - edge.top;
  expectTrue(top >= INSET, `the title is ${top}px below the top, wanted ${INSET}`);
  const above = (parts.buttons[0]?.getBoundingClientRect().top ?? 0) - edge.top;
  expectTrue(above >= INSET, `the buttons are ${above}px below the top, wanted ${INSET}`);
}

/**
 * Every button keeps the hit target, and the title ends before the group of buttons begins.
 */
function buttonsAreReachable(parts: RowParts, rtl: boolean): void {
  for (const button of parts.buttons) {
    const box = button.getBoundingClientRect();
    expectTrue(box.width >= SIZE["hit-target-min"], "a button is at least the hit target wide");
    expectTrue(box.height >= SIZE["hit-target-min"], "a button is at least the hit target tall");
  }
  const text = parts.title.getBoundingClientRect();
  const group = parts.buttons[0]?.parentElement?.getBoundingClientRect();
  expectTrue(group !== undefined, "the buttons are in one group");
  if (group === undefined) return;
  const clear = rtl ? text.left >= group.right : text.right <= group.left;
  expectTrue(clear, "the title does not run under a button");
}

/**
 * The first message and the content's own padding start `space-3` or more below the row.
 */
function messageClearsTheRow(context: Context, parts: RowParts): void {
  const rowBottom = Math.max(
    ...parts.buttons.map((button) => button.getBoundingClientRect().bottom),
  );
  const air = parts.first.getBoundingClientRect().top - rowBottom;
  expectTrue(air >= AIR, `the first message is ${air}px below the row, wanted ${AIR}`);
  // The room is the content's own, so it holds when a long reply fills the log up to its top.
  const content = context.canvasElement.querySelector<HTMLElement>("[data-chat-content]");
  const padding = parseFloat(getComputedStyle(content ?? parts.root).paddingTop);
  const begins = (content?.getBoundingClientRect().top ?? 0) + padding;
  expectTrue(begins - rowBottom >= AIR, `the content begins ${begins - rowBottom}px below the row`);
}

/**
 * In `shape`, with a first message sent: the row's room at the edge and from the message.
 */
export async function titleRowHasRoom(context: Context, shape: string): Promise<void> {
  expectTrue(await settledIn(context, shape), `the chat is in ${shape}`);
  await ask(context);
  const parts = rowParts(context);
  const rtl = getComputedStyle(parts.root).direction === "rtl";
  sidesHaveRoom(parts, rtl);
  buttonsAreReachable(parts, rtl);
  messageClearsTheRow(context, parts);
}

/**
 * The long title keeps the buttons in reach: the host sets the title's overflow to an ellipsis, a
 * title far longer than the row is cut (`scrollWidth` beyond `clientWidth`), and every button still
 * sits inside the host with its hit target. The title is a fixed catalog string, so the play puts
 * a long one into the span; it proves the style, not a translated title.
 */
export async function longTitleEndsInAnEllipsis(context: Context, shape: string): Promise<void> {
  expectTrue(await settledIn(context, shape), `the chat is in ${shape}`);
  await ask(context);
  const parts = rowParts(context);
  parts.title.textContent = "A title far longer than any row of this panel can hold, ".repeat(4);
  const rtl = getComputedStyle(parts.root).direction === "rtl";
  const style = getComputedStyle(parts.title);
  expectTrue(style.textOverflow === "ellipsis", "the title ends in an ellipsis");
  expectTrue(style.overflow === "hidden", "the title hides what does not fit");
  expectTrue(parts.title.scrollWidth > parts.title.clientWidth, "the long title is cut");
  const edge = parts.root.getBoundingClientRect();
  for (const button of parts.buttons) {
    const box = button.getBoundingClientRect();
    expectTrue(box.left >= edge.left && box.right <= edge.right, "a button stays in the host");
  }
  sidesHaveRoom(parts, rtl);
  buttonsAreReachable(parts, rtl);
}
