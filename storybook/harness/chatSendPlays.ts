/// <reference lib="dom" />
/**
 * @module
 * The checks of the chat's send stories (agent chat step 6, docs/features/agent-chat.md sections
 * 3.2, 5.8 to 5.10, 5.25 and 13): Enter sends and the person's line is there at once, the agent
 * is thinking with Stop in the send button's place, a reply lands as one line, Stop leaves a
 * calm line and the draft written meanwhile, a model that cannot be reached is said in plain words
 * with Open settings, a core that refuses is said, and a chat with no model says so honestly. Each
 * play reads only what a person or a screen reader meets: the page's elements, their words and the
 * focus. The core is the story's stand-in (`chatStory.tsx`), which answers as the story's script says.
 */
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import { chatStore } from "../../packages/plugin-ai-agent/src/chatStore.ts";
import { expectEqual, expectTrue } from "./assertions.ts";
import { field, host, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import { fitsWithin } from "./ringGeometry.ts";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * The lines of the conversation of one kind, in the page.
 */
function lines(context: Context, kind: string): HTMLElement[] {
  return [...context.canvasElement.querySelectorAll<HTMLElement>(`[data-chat-line='${kind}']`)];
}

/**
 * The text of the first line of a kind, or an empty string.
 */
function said(context: Context, kind: string): string {
  return lines(context, kind)[0]?.textContent ?? "";
}

/**
 * The send button, which is Stop while a turn runs.
 */
function sendButton(context: Context): HTMLButtonElement | null {
  return context.canvasElement.querySelector<HTMLButtonElement>("[data-chat-send]");
}

/**
 * Which empty state is drawn, or null when the conversation has replaced it.
 */
function emptyState(context: Context): string | null {
  const element = context.canvasElement.querySelector("[data-chat-empty-state]");
  return element?.getAttribute("data-chat-empty-state") ?? null;
}

/**
 * Presses a key on the field, as a keyboard does, and answers whether the chat took it.
 */
function press(context: Context, key: string, modifiers: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  field(context)?.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * The words the composer's note says now.
 */
function note(context: Context): string {
  return context.canvasElement.querySelector("[data-composer-live]")?.textContent ?? "";
}

/**
 * Types `text` as a person does and presses Enter in the field.
 */
async function send(context: Context, text: string): Promise<void> {
  chatStore.setDraft(text);
  field(context)?.focus();
  expectTrue(await until(() => field(context)?.value === text), "the field shows what was typed");
  expectTrue(press(context, "Enter"), "Enter is the chat's, not a new line");
}

/**
 * After a question was sent: the person's line is there at once with the context it went with, and
 * the draft is gone.
 */
async function personLineShows(context: Context, question: string): Promise<void> {
  expectTrue(
    await until(() => lines(context, "person").length === 1),
    "the person's line is there",
  );
  expectEqual(chatStore.snapshot().draft, "", "the draft is cleared by a send");
  expectTrue(said(context, "person").includes(question), "the question is shown");
  const marker = lines(context, "person")[0]?.querySelector("[data-chat-context-line]");
  expectTrue((marker?.textContent ?? "").includes("Lisbon"), "the line names its context");
}

/**
 * A question is sent with Enter, shown at once as the person's line with the context it went with,
 * answered with one line while the keyboard stays in the field, and the send button is Send again.
 */
export async function sendsAndAnswers(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  expectEqual(emptyState(context), "ready", "the empty state invites a question");
  const before = field(context);
  // The line names the context the question goes with, so the composer has to hold it first.
  expectTrue(
    await until(() => (context.canvasElement.textContent ?? "").includes("Lisbon")),
    "the composer shows the context",
  );
  await send(context, "What is selected?");
  await personLineShows(context, "What is selected?");
  expectTrue(
    await until(() => lines(context, "agent").length === 1),
    "the reply lands as one line",
  );
  expectTrue(said(context, "agent").includes("Two notes and a sticky"), "the reply is shown");
  expectTrue(await until(() => lines(context, "thinking").length === 0), "nothing is thinking");
  expectEqual(sendButton(context)?.getAttribute("data-chat-send"), "send", "Send is back");
  expectEqual(sendButton(context)?.disabled, true, "disabled for an empty field");
  expectEqual(field(context), before, "the field is the same element");
  expectEqual(context.canvasElement.ownerDocument.activeElement, before, "the keyboard stays");
  expectEqual(emptyState(context), null, "the conversation replaces the empty state");
}

/**
 * The agent is thinking with Stop where Send was; Enter during it keeps the draft and says why; Stop
 * leaves a calm stopped line, keeps the person's line and the draft written meanwhile, and the next
 * question can be sent.
 */
export async function thinksThenStops(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "A long job");
  expectTrue(await until(() => lines(context, "thinking").length === 1), "the agent is thinking");
  expectEqual(sendButton(context)?.getAttribute("data-chat-send"), "stop", "Send is Stop");
  expectEqual(sendButton(context)?.getAttribute("aria-label"), "Stop", "its name");
  expectEqual(sendButton(context)?.disabled, false, "Stop is always there");
  // The field stays editable: the next message is written while the agent works, and Enter keeps it.
  chatStore.setDraft("And then this");
  press(context, "Enter");
  const waits = () => note(context).startsWith("The agent is still answering");
  expectTrue(await until(waits), "Enter says the agent is still answering");
  expectEqual(chatStore.snapshot().draft, "And then this", "the draft is kept");
  expectEqual(lines(context, "person").length, 1, "nothing more was sent");
  sendButton(context)?.click();
  expectTrue(await until(() => lines(context, "stopped").length === 1), "the stopped line");
  expectEqual(said(context, "stopped"), "Stopped. What the agent did is kept.", "calm words");
  expectTrue(await until(() => lines(context, "thinking").length === 0), "nothing is thinking");
  expectEqual(lines(context, "person").length, 1, "the person's line stays");
  expectEqual(chatStore.snapshot().draft, "And then this", "the draft written meanwhile is kept");
  expectEqual(chatStore.snapshot().session.turn, null, "the turn is over");
  expectEqual(sendButton(context)?.getAttribute("data-chat-send"), "send", "Send is back");
}

/**
 * A model that cannot be reached is said in plain words that name the model and point to Settings,
 * Agents, with a button that opens it; the person's line stays and the draft is empty.
 */
export async function unreachableIsSaid(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "Hello?");
  expectTrue(await until(() => lines(context, "error").length === 1), "one calm line");
  const line = lines(context, "error")[0];
  const words = line?.textContent ?? "";
  expectTrue(
    words.includes("Can't reach llama3.2:3b"),
    "it names the model that cannot be reached",
  );
  expectTrue(words.includes("Settings, Agents"), "and where to fix it");
  expectEqual(line?.getAttribute("data-chat-code"), "model.unreachable", "by the error's code");
  expectEqual(lines(context, "person").length, 1, "the question stays shown");
  const buttons = [...(line?.querySelectorAll("button") ?? [])];
  const open = buttons.find((button) => (button.textContent ?? "").trim() === "Open settings");
  expectTrue(open !== undefined, "Open settings is offered");
  open?.click();
  expectTrue(await until(() => useAppStore.getState().settings !== null), "it opens the settings");
}

/**
 * A core that refuses the question (a model it does not know) is said in its own calm line.
 */
export async function refusedIsSaid(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "Hello?");
  expectTrue(await until(() => lines(context, "error").length === 1), "one calm line");
  const code = lines(context, "error")[0]?.getAttribute("data-chat-code");
  expectEqual(code, "chat.refused", "the refusal's code");
  const words = said(context, "error");
  expectTrue(words.includes("Check the model in Settings, Agents"), "it points to the settings");
}

/**
 * With no model set up the empty state says so and where to add one, and the field is read only.
 */
export async function noModelSaysSo(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  expectEqual(emptyState(context), "noModel", "the empty state says the model is missing");
  const content = context.canvasElement.querySelector("[data-chat-content]")?.textContent ?? "";
  expectTrue(content.includes("Add one in Settings, Agents"), "and where to add it");
  expectEqual(field(context)?.readOnly, true, "the field is read only");
  expectEqual(lines(context, "person").length, 0, "nothing was sent");
}

/**
 * Enter sends, Shift+Enter adds a line and an input method's Enter does neither; the Send button is
 * disabled for an empty field and enabled with text.
 */
export async function keysOfTheField(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  field(context)?.focus();
  expectEqual(sendButton(context)?.disabled, true, "Send is disabled for an empty field");
  chatStore.setDraft("Draft");
  expectTrue(await until(() => sendButton(context)?.disabled === false), "Send is enabled");
  expectEqual(press(context, "Enter", { shiftKey: true }), false, "Shift+Enter adds a line");
  expectEqual(press(context, "Enter", { isComposing: true }), false, "an input method's Enter");
  expectEqual(chatStore.snapshot().session.lines.length, 0, "neither sent anything");
  expectTrue(press(context, "Enter"), "Enter sends");
  expectTrue(await until(() => chatStore.snapshot().session.lines.length >= 1), "it was sent");
}

/**
 * A long reply is drawn in the docked column, the log is a list of rows, and the column keeps its
 * height.
 */
export async function longReplyScrolls(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the column is open");
  await send(context, "Plan every day");
  expectTrue(await until(() => lines(context, "agent").length === 1), "the long reply lands");
  expectTrue(
    context.canvasElement.querySelector("[data-virtual-rows='chat']") !== null,
    "the log is a list of rows",
  );
  const column = context.canvasElement.querySelector("[data-chat-host]");
  expectTrue((column?.getBoundingClientRect().height ?? 0) > 0, "the column kept its height");
  expectTrue(said(context, "agent").includes("Paragraph 14"), "the whole reply is in its line");
  // The log is its own scroller that ends above the Ask pills: no line of the reply runs under them.
  const log = context.canvasElement.querySelector<HTMLElement>("[data-virtual-rows='chat']");
  const pills = context.canvasElement.querySelector("[data-chat-ask]");
  expectTrue(log !== null && pills !== null, "the log and the pills are drawn");
  expectTrue(
    (log?.getBoundingClientRect().bottom ?? Infinity) <= (pills?.getBoundingClientRect().top ?? 0),
    "the log ends above the pills",
  );
  expectTrue(
    (log?.scrollHeight ?? 0) > (log?.clientHeight ?? 0),
    "the long reply is longer than the log",
  );
  // Without its own scroll the reply's lines spill out of the log over the pills.
  expectEqual(
    log === null ? "" : getComputedStyle(log).overflowY,
    "auto",
    "the log scrolls itself",
  );
}

/**
 * The layer throws after a conversation: the boundary redraws the chat with the conversation and
 * the draft as they were.
 */
export async function conversationSurvivesAFault(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "Before the fault");
  expectTrue(await until(() => lines(context, "agent").length === 1), "the reply lands");
  chatStore.setDraft("not lost");
  const breakIt = Reflect.get(globalThis, "notoriousBreakChat");
  expectTrue(typeof breakIt === "function", "the story can break the layer");
  if (typeof breakIt === "function") breakIt();
  const card = () => context.canvasElement.querySelector("[role='alert']") !== null;
  expectTrue(await until(card), "the card replaces the chat");
  expectEqual(chatStore.snapshot().draft, "not lost", "the draft is kept");
  expectEqual(chatStore.snapshot().session.lines.length, 2, "the conversation is kept");
}

/**
 * The reply grows while the run works: the thinking line gives way to the words under the agent's
 * name, which only ever grow, and the whole reply replaces them as one line when the turn ends.
 */
export async function streamsWhileItWorks(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "Describe the selection");
  expectTrue(await until(() => lines(context, "thinking").length === 1), "thinking first");
  const live = () => context.canvasElement.querySelector("[data-chat-streaming]");
  expectTrue(await until(() => live() !== null), "the first words replace the thinking line");
  expectEqual(lines(context, "thinking").length, 0, "no thinking line beside the words");
  const first = live()?.textContent ?? "";
  const height = host(context)?.getBoundingClientRect().height ?? 0;
  expectTrue(await until(() => (live()?.textContent ?? "").length > first.length), "it grows");
  expectTrue((live()?.textContent ?? "").startsWith(first), "the words only ever grow");
  expectTrue(await until(() => live() === null), "the streamed words go");
  expectTrue(await until(() => lines(context, "agent").length === 1), "one agent line");
  expectTrue(said(context, "agent").includes("whichever you like"), "the whole reply replaced it");
  expectEqual(
    host(context)?.getBoundingClientRect().height ?? 0,
    height,
    "the panel kept its height",
  );
  expectEqual(chatStore.snapshot().session.turn, null, "the turn is over");
}

/**
 * The chat log taking the keyboard in the docked column (#3194, pitfall P13): its ring is the kit's
 * one ring, drawn inside its own box in `ring` over the card with no outline of its own, and that
 * box lies inside every ancestor that clips, so no parent can cut the ring.
 */
export async function logFocusRingIsWhole(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the column is open");
  await send(context, "Plan every day");
  expectTrue(
    await until(() => lines(context, "agent").length === 1),
    "the reply lands",
  );
  const log = context.canvasElement.querySelector<HTMLElement>(
    "[data-virtual-rows='chat']",
  );
  expectTrue(log !== null, "the log is drawn");
  if (log === null) return;
  log.focus({ focusVisible: true });
  expectTrue(log.matches(":focus-visible"), "the log takes the keyboard");
  const probe = log.ownerDocument.createElement("span");
  probe.style.background = "var(--ring)";
  log.ownerDocument.body.append(probe);
  const ring = getComputedStyle(probe).backgroundColor;
  probe.remove();
  // The kit's one inside ring: an outline in the ring color, inset by the gap and the width, drawn
  // over the content with no ground color of its own to differ from the panel's.
  const style = getComputedStyle(log);
  expectTrue(
    style.outlineColor === ring && style.outlineStyle === "solid" &&
      parseFloat(style.outlineWidth) > 0 && parseFloat(style.outlineOffset) < 0,
    `the log draws the kit's ring inside its box (${style.outline}, offset ${style.outlineOffset})`,
  );
  expectTrue(
    style.boxShadow === "none",
    `the log adds no shadow of its own (${style.boxShadow})`,
  );
  const box = log.getBoundingClientRect();
  for (
    let parent = log.parentElement;
    parent !== null;
    parent = parent.parentElement
  ) {
    if (getComputedStyle(parent).overflow === "visible") continue;
    expectTrue(
      fitsWithin(box, parent.getBoundingClientRect()),
      `the ring is not cut by ${parent.tagName.toLowerCase()}`,
    );
  }
}

/**
 * A reply the model's length limit cut: it keeps its words and says calmly it was cut short, with
 * Continue; Continue asks the agent to go on as an ordinary message, and the note then rests without
 * the button while the whole reply that follows carries no note.
 */
export async function cutReplySaysSo(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "What is selected?");
  expectTrue(await until(() => lines(context, "cut").length === 1), "the note is there");
  expectTrue(said(context, "agent").includes("and the days of"), "the words are kept");
  expectTrue(
    said(context, "cut").includes("cut short because the model reached its length limit"),
    "the note says why in calm words",
  );
  const button = lines(context, "cut")[0]?.querySelector<HTMLButtonElement>("button");
  expectEqual(button?.textContent, "Continue", "the way to continue");
  button?.click();
  expectTrue(
    await until(() => lines(context, "agent").length === 2),
    "the agent goes on in a new reply",
  );
  expectEqual(lines(context, "person").length, 2, "Continue is a message of the chat");
  expectEqual(lines(context, "cut").length, 1, "the whole reply carries no note");
  expectEqual(
    lines(context, "cut")[0]?.querySelectorAll("button").length,
    0,
    "the older note no longer offers Continue",
  );
}

/**
 * The New chat button in the title row (ADR-0670), or null when the shape draws none.
 */
function newChatButton(context: Context): HTMLButtonElement | null {
  return context.canvasElement.querySelector<HTMLButtonElement>("[data-chat-pill='new-chat']");
}

/**
 * New chat is drawn and named but unavailable while nothing is said and while a turn runs; once an
 * answer has landed it is pressed with a pointer, which empties the transcript, keeps the draft and
 * puts the keyboard in the composer, and it is unavailable again on the empty chat.
 */
export async function newChatStartsAgain(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  // Drawn and named at once, with its tip, but unavailable on an empty chat.
  const button = newChatButton(context);
  expectEqual(button?.getAttribute("aria-label"), "New chat", "the button's name");
  expectEqual(button?.getAttribute("data-tip"), "New chat", "the tip says the same");
  expectEqual(button?.disabled, true, "nothing said, so nothing to start again from");
  await send(context, "What is selected?");
  expectEqual(newChatButton(context)?.disabled, true, "unavailable while the agent answers");
  expectTrue(
    await until(() => lines(context, "agent").length === 1),
    "the reply lands",
  );
  expectTrue(await until(() => newChatButton(context)?.disabled === false), "available once said");
  // Once said, a pointer press must reach the button itself, as the layout pills are checked.
  const box = newChatButton(context)?.getBoundingClientRect();
  const hit = context.canvasElement.ownerDocument.elementFromPoint(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
    (box?.y ?? 0) + (box?.height ?? 0) / 2,
  );
  expectTrue(
    hit !== null && newChatButton(context)?.contains(hit) === true,
    "nothing covers the button",
  );
  // The press empties the transcript and the id changes, but what is being written stays.
  const before = chatStore.chat;
  chatStore.setDraft("kept for the next one");
  newChatButton(context)?.click();
  expectTrue(await until(() => lines(context, "person").length === 0), "the transcript is empty");
  expectEqual(emptyState(context), "ready", "the empty state is back");
  expectEqual(chatStore.snapshot().draft, "kept for the next one", "the draft is kept");
  expectTrue(chatStore.chat !== before, "the chat has a new id");
  expectEqual(field(context)?.value, "kept for the next one", "the field shows the draft");
  expectEqual(
    context.canvasElement.ownerDocument.activeElement,
    field(context),
    "the keyboard is in the composer",
  );
  expectEqual(newChatButton(context)?.disabled, true, "empty again, so unavailable");
}
