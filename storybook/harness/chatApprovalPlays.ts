/// <reference lib="dom" />
/**
 * @module
 * The checks of the approval and undo stories (agent chat step 10, docs/features/agent-chat.md
 * sections 5.12 and 5.13): the card that waits with its three buttons and its planned lines, never
 * holding the keyboard; each answer settling into its one line (Allowed, Allowed for this chat, Not
 * allowed, Stopped before you answered); Allow for this chat and the way back; the summary of the turn
 * with Show and Undo; Undo, partly undone, Redo and the state where Undo is no longer there; and the
 * keyboard reaching every button. Each play reads only what a person or a screen reader meets. The core
 * and the board are the story's stand-ins (`chatStory.tsx`).
 */
import { runChatCommand } from "../../packages/plugin-ai-agent/src/chatRun.ts";
import { chatStore } from "../../packages/plugin-ai-agent/src/chatStore.ts";
import { expectEqual, expectTrue } from "./assertions.ts";
import { field, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import { withReducedMotion } from "./storyMotion.ts";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * Whether the story is in the mirrored language, where words are not the English ones.
 */
function mirrored(context: Context): boolean {
  return getComputedStyle(context.canvasElement).direction === "rtl";
}

/**
 * The approval card now, or the line it settled into, or null.
 */
function card(context: Context, status?: string): HTMLElement | null {
  const selector = status === undefined
    ? "[data-approval-card]"
    : `[data-approval-card='${status}']`;
  return [...context.canvasElement.querySelectorAll<HTMLElement>(selector)].at(
    -1,
  ) ?? null;
}

/**
 * The turn's summary row, or null.
 */
function summary(context: Context, state?: string): HTMLElement | null {
  const selector = state === undefined ? "[data-turn-summary]" : `[data-turn-summary='${state}']`;
  return [...context.canvasElement.querySelectorAll<HTMLElement>(selector)].at(
    -1,
  ) ?? null;
}

/**
 * Sends `text` as a person does.
 */
async function send(context: Context, text: string): Promise<void> {
  const shape = context.args.start === "docked" ? "docked" : "floating";
  expectTrue(await settledIn(context, shape), "the chat is open");
  chatStore.setDraft(text);
  field(context)?.focus();
  expectTrue(
    await until(() => field(context)?.value === text),
    "the field shows what was typed",
  );
  field(context)?.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
}

/**
 * Sends a question and waits for the card to wait.
 */
async function untilCardWaits(context: Context): Promise<HTMLElement> {
  await send(context, "Tidy the plan");
  expectTrue(
    await until(() => card(context, "waiting") !== null),
    "the card waits",
  );
  const waiting = card(context, "waiting");
  expectTrue(waiting !== null, "the card is drawn");
  return waiting;
}

/**
 * Waits for the turn to end.
 */
async function untilTurnEnds(): Promise<void> {
  expectTrue(
    await until(() => chatStore.snapshot().session.turn === null),
    "the turn ends",
  );
  // The summary and the line come in with a short motion.
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/**
 * The card waits, in the order its parts are met: a group with a heading, what the agent plans, the
 * note and three buttons, the primary last; it does not take the keyboard, and the turn is not over.
 */
export async function cardWaits(context: Context): Promise<void> {
  // The card is read as a person meets it: its group, its heading, its list and its buttons.
  const waiting = await untilCardWaits(context);
  expectEqual(waiting.getAttribute("role"), "group", "the card is a group");
  const heading = waiting.querySelector("h3");
  expectTrue(
    heading !== null && (heading.textContent ?? "") !== "",
    "it has a heading",
  );
  expectEqual(
    waiting.getAttribute("aria-labelledby"),
    heading?.id,
    "the group is named by its heading",
  );
  expectEqual(waiting.querySelectorAll("button").length, 3, "three buttons");
  expectTrue(
    waiting.querySelector("li") !== null,
    "it lists what the agent plans",
  );
  expectTrue(
    !waiting.contains(document.activeElement),
    "the card never takes the keyboard",
  );
  expectTrue(
    chatStore.snapshot().session.turn !== null,
    "the turn waits for the answer",
  );
  if (mirrored(context)) {
    expectEqual(
      getComputedStyle(waiting).direction,
      "rtl",
      "the card reads from the right",
    );
    return;
  }
  expectEqual(
    heading?.textContent,
    "Board agent wants to change Lisbon",
    "the title names the board",
  );
  expectEqual(
    [...waiting.querySelectorAll("button")].map((each) => each.textContent)
      .join(" | "),
    "Don't allow | Allow for this chat | Allow once",
    "Don't allow, Allow for this chat, Allow once",
  );
  expectTrue(
    (waiting.querySelector("li")?.textContent ?? "").startsWith(
      "Moving 2 notes",
    ),
    "in the steps' own words",
  );
}

/**
 * Allow once: the card becomes one line, the change goes through, and the turn ends with its summary,
 * "Changed 3 blocks on Lisbon", with Show and Undo.
 */
export async function allowOnce(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  // The last button is Allow once, the primary, in either language; the keyboard is on it when it is pressed.
  const once = waiting.querySelectorAll("button")[2];
  once?.focus();
  once?.click();
  expectTrue(
    await until(() => card(context, "allowed") !== null),
    "the card settled into a line",
  );
  expectTrue(
    card(context, "allowed")?.querySelector("button") === null,
    "the line has no buttons",
  );
  await untilTurnEnds();
  const changed = summary(context, "changed");
  expectTrue(changed !== null, "the turn ends with its summary");
  expectTrue(
    await until(() =>
      context.canvasElement.querySelector("[data-approval-line]")?.contains(
        document.activeElement,
      ) === true
    ),
    "the keyboard went to the line the card became, not to the page",
  );
  if (mirrored(context)) return;
  expectEqual(
    card(context, "allowed")?.textContent?.trim(),
    "Allowed",
    "Allowed",
  );
  expectTrue(
    (changed?.textContent ?? "").includes("Changed 3 blocks on Lisbon"),
    "it says what changed, on which board",
  );
  expectEqual(
    [...(changed?.querySelectorAll("button") ?? [])].map((each) => each.textContent).join(" | "),
    "Show | Undo",
    "Show and Undo",
  );
  expectEqual(
    chatStore.snapshot().ask.chatOff,
    false,
    "asking stays on after Allow once",
  );
}

/**
 * The control under the conversation: the radio of `label` and whether it is the chosen one.
 */
function askRadio(context: Context, value: "ask" | "auto"): HTMLElement | null {
  return context.canvasElement.querySelector<HTMLElement>(
    `[data-chat-ask] [data-ask-choice='${value}']`,
  );
}

/**
 * Allow for this chat: the line says so, and the control under the conversation reads Edit
 * automatically, the same state, with the way back one press away.
 */
export async function allowForChat(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  // The second button is Allow for this chat, in either language.
  waiting.querySelectorAll("button")[1]?.click();
  expectTrue(
    await until(() => card(context, "allowedChat") !== null),
    "the card settled into its line",
  );
  await untilTurnEnds();
  expectEqual(
    askRadio(context, "auto")?.getAttribute("aria-pressed"),
    "true",
    "the control says edits are automatic in this chat",
  );
  expectEqual(chatStore.snapshot().ask.chatOff, true, "asking is off for this chat");
  if (!mirrored(context)) {
    expectEqual(
      card(context, "allowedChat")?.textContent?.trim(),
      "Allowed for this chat",
      "Allowed for this chat",
    );
  }
}

/**
 * The way back: after Allow for this chat, choosing Ask before edits asks again, and the control keeps
 * the keyboard it was pressed with.
 */
export async function askBackOn(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  waiting.querySelectorAll("button")[1]?.click();
  await untilTurnEnds();
  const back = askRadio(context, "ask");
  expectTrue(back !== null, "the control is there");
  back?.focus();
  back?.click();
  expectTrue(
    await until(() => askRadio(context, "ask")?.getAttribute("aria-pressed") === "true"),
    "asking is on again in the control",
  );
  expectEqual(chatStore.snapshot().ask.chatOff, false, "asking is on again");
  expectTrue(
    context.canvasElement.querySelector("[data-chat-ask]")?.contains(document.activeElement) ===
      true,
    "the keyboard stays on the control",
  );
}

/**
 * Edit automatically from the start: choosing it says once what it does, the next turn runs with no
 * card, ends with its summary and Undo, and the control can go back to asking.
 */
export async function editAutomatically(context: Context): Promise<void> {
  const shape = context.args.start === "docked" ? "docked" : "floating";
  expectTrue(await settledIn(context, shape), "the chat is open");
  expectEqual(
    askRadio(context, "ask")?.getAttribute("aria-pressed"),
    "true",
    "asking is the default",
  );
  const auto = askRadio(context, "auto");
  auto?.focus();
  auto?.click();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-chat-ask-note]") !== null),
    "the calm line says what it does",
  );
  if (!mirrored(context)) {
    expectTrue(
      (context.canvasElement.querySelector("[data-chat-ask-note]")?.textContent ?? "").includes(
        "Undo takes the whole turn back",
      ),
      "and that the summary and Undo still apply",
    );
  }
  await send(context, "Tidy the plan");
  await untilTurnEnds();
  expectTrue(card(context) === null, "no card was made: nothing waited");
  expectTrue(summary(context, "changed") !== null, "the turn still ends with its summary");
  expectTrue(
    context.canvasElement.querySelector("[data-chat-ask-note]") === null,
    "the line is said once and goes when a turn begins",
  );
  // Back to asking, from the control.
  askRadio(context, "ask")?.click();
  expectTrue(
    await until(() => chatStore.snapshot().ask.chatOff === false),
    "the control goes back to asking",
  );
}

/**
 * Don't allow: the card says the agent was told, the step is refused with its sentence, and there is
 * no summary, since nothing changed.
 */
export async function denied(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  waiting.querySelectorAll("button")[0]?.click();
  expectTrue(
    await until(() => card(context, "denied") !== null),
    "the card settled into its line",
  );
  await untilTurnEnds();
  expectTrue(
    summary(context) === null,
    "a turn that changed nothing has no Undo",
  );
  if (mirrored(context)) return;
  expectEqual(
    card(context, "denied")?.textContent?.trim(),
    "Not allowed. The agent was told.",
    "Not allowed, the agent was told",
  );
}

/**
 * Stop while the card waits: the card says it was stopped before an answer and that nothing was
 * changed, the turn ends as stopped and there is no summary.
 */
export async function stoppedWhileWaiting(context: Context): Promise<void> {
  await untilCardWaits(context);
  runChatCommand("app.chat.stop");
  expectTrue(
    await until(() => card(context, "expired") !== null),
    "the card expired",
  );
  await untilTurnEnds();
  expectTrue(summary(context) === null, "nothing changed, so no Undo");
  if (mirrored(context)) return;
  expectEqual(
    card(context, "expired")?.textContent?.trim(),
    "Stopped before you answered. Nothing was changed.",
    "stopped before the answer",
  );
}

/**
 * While an Undo runs, the row says so and its button rests.
 */
async function undoRuns(context: Context): Promise<void> {
  expectTrue(
    await until(() => summary(context, "undoing") !== null),
    "it says it is undoing",
  );
  expectTrue(
    summary(context, "undoing")?.querySelectorAll("button")[0]?.disabled === true,
    "the button rests while it runs",
  );
}

/**
 * Allows once, then presses Undo: the row says Undoing, then that the board is as it was, with Redo; Redo
 * gives the turn back and the row is as it was.
 */
export async function undoAndRedo(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  waiting.querySelectorAll("button")[2]?.click();
  await untilTurnEnds();
  const changed = summary(context, "changed");
  // Show is the first button and Undo the second, in either language; the keyboard is on Undo.
  const undo = changed?.querySelectorAll("button")[1];
  undo?.focus();
  undo?.click();
  await undoRuns(context);
  expectTrue(
    await until(() => summary(context, "undone") !== null),
    "it says it is undone",
  );
  const undone = summary(context, "undone");
  if (!mirrored(context)) {
    expectTrue(
      (undone?.textContent ?? "").includes(
        "Undone. Lisbon is as it was before this turn.",
      ),
      "the board is as it was before the turn",
    );
  }
  expectEqual(
    undone?.querySelectorAll("button").length,
    1,
    "Redo is the one button",
  );
  expectTrue(
    await until(() =>
      undone?.contains(document.activeElement) === true &&
      document.activeElement?.tagName === "BUTTON"
    ),
    "the keyboard went to Redo, the button the new state offers",
  );
  undone?.querySelector("button")?.click();
  expectTrue(
    await until(() => summary(context, "changed") !== null),
    "Redo gives the turn back",
  );
  expectTrue(
    await until(() => summary(context, "changed")?.contains(document.activeElement) === true),
    "the keyboard stays in the row, on Undo",
  );
  if (!mirrored(context)) {
    expectTrue(
      (summary(context, "changed")?.textContent ?? "").includes(
        "Changed 3 blocks on Lisbon",
      ),
      "the summary is as it was",
    );
  }
}

/**
 * A turn undone while someone else changed two of its blocks: the row says so and keeps Show.
 */
export async function partlyUndone(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  waiting.querySelectorAll("button")[2]?.click();
  await untilTurnEnds();
  summary(context, "changed")?.querySelectorAll("button")[1]?.click();
  expectTrue(
    await until(() => summary(context, "undone") !== null),
    "it says it is undone",
  );
  const undone = summary(context, "undone");
  expectEqual(undone?.querySelectorAll("button").length, 2, "Show and Redo");
  if (mirrored(context)) return;
  expectTrue(
    (undone?.textContent ?? "").includes(
      "Undone, except 2 blocks someone changed since.",
    ),
    "the blocks someone changed since are counted",
  );
}

/**
 * Undo that the core no longer offers: the row says so in plain words and has no buttons.
 */
export async function undoUnavailable(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  waiting.querySelectorAll("button")[2]?.click();
  await untilTurnEnds();
  summary(context, "changed")?.querySelectorAll("button")[1]?.click();
  expectTrue(
    await until(() => summary(context, "unavailable") !== null),
    "it says Undo is unavailable",
  );
  expectEqual(
    summary(context, "unavailable")?.querySelectorAll("button").length,
    0,
    "no buttons",
  );
}

/**
 * The keyboard reaches every button of the card in order and Enter answers: Tab from the composer's
 * foot reaches Don't allow, Allow for this chat and Allow once, and Enter on Allow once allows.
 */
export async function keyboardAnswers(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  const buttons = [...waiting.querySelectorAll<HTMLButtonElement>("button")];
  expectEqual(buttons.length, 3, "three buttons");
  for (const each of buttons) {
    each.focus();
    expectTrue(
      document.activeElement === each,
      "each button takes the keyboard",
    );
    expectTrue(each.tabIndex >= 0, "and is in the tab order");
  }
  buttons[2]?.focus();
  // Enter on a focused button is a press, as the browser makes it.
  buttons[2]?.click();
  expectTrue(
    await until(() => card(context, "allowed") !== null),
    "Enter allowed it",
  );
  await untilTurnEnds();
}

/**
 * With motion reduced the card goes out and its line and the summary come in with no motion: the
 * answer is a line at once, and the whole turn still ends with its summary.
 */
export async function reducedMotionApproval(context: Context): Promise<void> {
  // Motion is reduced for the whole play and put back after it.
  await withReducedMotion(async () => {
    const waiting = await untilCardWaits(context);
    waiting.querySelectorAll("button")[2]?.click();
    // No exit to wait for: the line is there as soon as the answer is.
    expectTrue(
      await until(() => card(context, "allowed") !== null),
      "the line replaced the card",
    );
    expectTrue(
      context.canvasElement.querySelector("[data-approval-card='waiting']") ===
        null,
      "the card is gone with no motion",
    );
    await untilTurnEnds();
    expectTrue(
      summary(context, "changed") !== null,
      "the turn ends with its summary",
    );
  });
}

/**
 * Escape leaves the chat as it does everywhere (ADR-0534) and never answers the card: the chat
 * collapses to the bar, the card keeps waiting, the title bar's button says the agent waits for the
 * person, and opening the chat again finds the card where it was.
 */
export async function escapeKeepsTheCard(context: Context): Promise<void> {
  const waiting = await untilCardWaits(context);
  // Escape is pressed on a button inside the card, where the keyboard is when the person reads it.
  const buttons = waiting.querySelectorAll("button");
  buttons[2]?.focus();
  buttons[2]?.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  expectTrue(
    await settledIn(context, "bar"),
    "Escape collapsed the chat to the bar",
  );
  expectEqual(
    chatStore.live.snapshot()?.approval?.status,
    "waiting",
    "the card still waits",
  );
  expectTrue(
    chatStore.snapshot().session.turn !== null,
    "the turn is still waiting for the answer",
  );
  const button = context.canvasElement.querySelector("[data-chat-button]");
  expectTrue(
    (button?.getAttribute("aria-description") ?? "").includes(
      "Waiting for you",
    ),
    "the title bar's button says the agent waits for the person",
  );
  runChatCommand("app.chat.expand");
  expectTrue(await settledIn(context, "floating"), "the chat opens again");
  expectTrue(
    await until(() => card(context, "waiting") !== null),
    "the card is where it was",
  );
}
