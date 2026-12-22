/// <reference lib="dom" />
/**
 * @module
 * The checks of the chat's step stories (agent chat step 9, docs/features/agent-chat.md sections
 * 5.11, 5.27 and 7.5): rows that appear as the agent works, each in plain words and in its state; the
 * group that folds into "3 steps" when the turn ends and opens again; Show, which selects, frames
 * and rings the blocks that are still there and says so when they are gone; the ring a hovered, focused
 * or pressed row puts on its blocks; a refused row with its sentence and no Show; what a stopped turn
 * keeps; and the caret and shimmer, which stand still under reduced motion. Each play reads only what
 * a person or a screen reader meets. The core and the board are the story's stand-ins
 * (`chatStory.tsx`).
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { chatStore } from "../../packages/plugin-ai-agent/src/chatStore.ts";
import { expectEqual, expectTrue } from "./assertions.ts";
import { field, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import { withReducedMotion } from "./storyMotion.ts";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * The moved blocks of the stepped run's first step.
 */
const MOVED = ["note-budget", "note-days", "sticky-pack"];

/**
 * The newest element of the page that matches `selector`: the turn's own line, never one still
 * leaving the log.
 */
function last(context: Context, selector: string): HTMLElement | null {
  // Once the turn is over, only its own line is read, never a row still leaving the log.
  const settled = chatStore.snapshot().session.turn === null
    ? [...context.canvasElement.querySelectorAll<HTMLElement>(FINAL_LINE)].at(-1)
    : undefined;
  const root = settled ?? context.canvasElement;
  return [...root.querySelectorAll<HTMLElement>(selector)].at(-1) ?? null;
}

/**
 * The line a finished turn ends with: the agent's reply or what a stopped or failed turn kept.
 */
const FINAL_LINE = "[data-chat-line='agent']:not([data-chat-streaming]), [data-chat-system]";

/**
 * Whether the story is in the mirrored language, where words are not the English ones.
 */
function mirrored(context: Context): boolean {
  return getComputedStyle(context.canvasElement).direction === "rtl";
}

/**
 * Says a pointer arrived on `target` or left it, as the browser's pointer events do, which is what
 * the page's handlers hear.
 */
function pointer(target: HTMLElement | null, entering: boolean): void {
  target?.dispatchEvent(
    new PointerEvent(entering ? "pointerover" : "pointerout", {
      bubbles: true,
      relatedTarget: entering ? null : document.body,
    }),
  );
}

/**
 * The step row drawn now, by step id.
 */
function row(context: Context, step: string): HTMLElement | null {
  return last(context, `[data-step-row='${step}']`);
}

/**
 * The words of a row.
 */
function words(context: Context, step: string): string {
  return row(context, step)?.textContent ?? "";
}

/**
 * The folded line of the group, which opens and folds it.
 */
function fold(context: Context): HTMLElement | null {
  return last(context, "[data-step-fold]");
}

/**
 * The Show button of a step.
 */
function show(context: Context, step: string): HTMLElement | null {
  return last(context, `[data-step-show='${step}']`);
}

/**
 * The rings the board was asked to draw, newest last, and the commands it ran.
 */
function logs(): {
  readonly halos: readonly string[][];
  readonly commands: readonly string[];
} {
  const halos: unknown = Reflect.get(globalThis, "notoriousHaloLog");
  const commands: unknown = Reflect.get(globalThis, "notoriousCommandLog");
  return {
    halos: Array.isArray(halos) ? halos : [],
    commands: Array.isArray(commands) ? commands : [],
  };
}

/**
 * Sends `text` as a person does.
 */
async function send(context: Context, text: string): Promise<void> {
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
 * Sends a question and waits for the turn to end with its reply, the group folded.
 */
async function finishedTurn(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "Tidy the plan");
  expectTrue(
    await until(() =>
      context.canvasElement.querySelector(
          "[data-chat-line='agent']:not([data-chat-streaming])",
        ) !==
        null && chatStore.snapshot().session.turn === null
    ),
    "the turn ends with a reply",
  );
}

/**
 * Opens the folded group of the finished turn.
 */
async function openGroup(context: Context): Promise<void> {
  expectEqual(
    fold(context)?.getAttribute("aria-expanded"),
    "false",
    "the group is folded",
  );
  fold(context)?.click();
  expectTrue(
    await until(() => row(context, "c1") !== null),
    "the rows are drawn when it opens",
  );
}

/**
 * The first step's row works, then is done, and the next row follows it, in the order the agent
 * made them.
 */
async function rowsAppearInOrder(context: Context): Promise<void> {
  // Each step is read from the page as a person meets it.
  expectTrue(
    await until(() => row(context, "c1") !== null),
    "the first row appears as it happens",
  );
  expectTrue(
    await until(() => row(context, "c1")?.getAttribute("data-look") === "working"),
    "it works with the working mark",
  );
  expectTrue(
    await until(() => row(context, "c1")?.getAttribute("data-look") === "done"),
    "and is done with a check",
  );
  if (!mirrored(context)) {
    expectTrue(
      await until(() => words(context, "c1").startsWith("Moved 2 notes, 1 sticky")),
      "in the past tense",
    );
  }
  expectTrue(
    await until(() => row(context, "c2") !== null),
    "the second row follows, in order",
  );
  const order = row(context, "c1")?.compareDocumentPosition(
    row(context, "c2") ?? document.body,
  ) ?? 0;
  expectTrue(
    (order & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    "rows keep the order the agent made them",
  );
}

/**
 * The refused step warns, says its sentence and has no Show.
 */
async function refusedRowWarns(context: Context): Promise<void> {
  expectTrue(
    await until(() => row(context, "c3") !== null),
    "the refused step appears",
  );
  expectTrue(
    await until(() => row(context, "c3")?.getAttribute("data-look") === "warning"),
    "with a warning",
  );
  if (!mirrored(context)) {
    expectTrue(
      words(context, "c3").includes("That board is locked"),
      "and the sentence",
    );
  }
  expectEqual(show(context, "c3"), null, "a refused step has no Show");
}

/**
 * The turn ends and the group folds into "3 steps", which a press opens and folds again.
 */
async function groupFoldsAndOpens(context: Context): Promise<void> {
  // The turn is over, so the rows read are the final line's.
  expectTrue(
    await until(() => chatStore.snapshot().session.turn === null),
    "the turn ends",
  );
  expectTrue(
    await until(() => row(context, "c1") === null),
    "the rows fold away with the turn",
  );
  if (!mirrored(context)) {
    expectTrue(
      (fold(context)?.textContent ?? "").includes("3 steps"),
      "into one line, 3 steps",
    );
  }
  expectEqual(fold(context)?.getAttribute("aria-expanded"), "false", "folded");
  fold(context)?.click();
  expectTrue(
    await until(() => row(context, "c1") !== null),
    "a press opens it again",
  );
  expectEqual(
    fold(context)?.getAttribute("aria-expanded"),
    "true",
    "and says so",
  );
  fold(context)?.click();
  expectTrue(
    await until(() => row(context, "c1") === null),
    "and a press folds it",
  );
}

/**
 * Rows appear as the agent works and read in the present, then in the past; the turn ends and the
 * group folds into one line that opens again; the refused step has a warning, its sentence and no Show.
 */
export async function stepsWhileItWorks(context: Context): Promise<void> {
  const shape = context.args.start === "docked" ? "docked" : "floating";
  expectTrue(await settledIn(context, shape), "the chat is open");
  await send(context, "Tidy the plan");
  await rowsAppearInOrder(context);
  await refusedRowWarns(context);
  await groupFoldsAndOpens(context);
}

/**
 * Show selects the blocks the step touched, frames them with `app.view.fit_selection` and rings them
 * in the agent's halo, in that order.
 */
export async function showSelectsAndRings(context: Context): Promise<void> {
  // The turn is over and its group is opened by a press.
  await finishedTurn(context);
  await openGroup(context);
  const button = show(context, "c1");
  expectTrue(button !== null, "the move has Show");
  if (!mirrored(context)) {
    expectTrue(
      (button?.getAttribute("aria-label") ?? "").includes(
        "Moved 2 notes, 1 sticky",
      ),
      "its name says which step",
    );
  }
  button?.click();
  expectTrue(
    await until(() => logs().commands.includes("app.view.fit_selection")),
    "the blocks are framed",
  );
  expectEqual(
    [...useBoardStore.getState().selection].sort().join(","),
    [...MOVED].sort().join(","),
    "the blocks are selected",
  );
  expectEqual(logs().halos.at(-1)?.join(","), MOVED.join(","), "and ringed");
  // The pointer leaving the row must not take the ring Show just made.
  pointer(row(context, "c1"), true);
  pointer(row(context, "c1"), false);
  expectEqual(logs().halos.at(-1)?.join(","), MOVED.join(","), "the ring outlasts the pointer");
  expectEqual(
    logs().commands.filter((name) => name !== "app.view.fit_selection").at(0),
    "board.select",
    "selection comes first, through the board's own selection",
  );
}

/**
 * Show on a step whose blocks were all removed since says so in its place and selects nothing.
 */
export async function showOnRemovedBlocks(context: Context): Promise<void> {
  // The turn is over and its group is opened by a press.
  await finishedTurn(context);
  await openGroup(context);
  useBoardStore.setState({ selection: [] });
  const board = () => logs().commands.filter((name) => !name.startsWith("say:")).length;
  const before = board();
  show(context, "c2")?.focus();
  show(context, "c2")?.click();
  expectTrue(
    await until(() => show(context, "c2") === null),
    "Show is replaced",
  );
  expectEqual(
    context.canvasElement.ownerDocument.activeElement,
    row(context, "c2"),
    "the keyboard stays in the row the button left",
  );
  expectTrue(
    row(context, "c2")?.querySelector("[role='status']") !== null,
    "by words that say the blocks were removed",
  );
  if (!mirrored(context)) {
    expectTrue(
      words(context, "c2").includes("These blocks were removed"),
      "in plain words",
    );
  }
  expectEqual(
    useBoardStore.getState().selection.length,
    0,
    "nothing was selected",
  );
  expectEqual(board(), before, "no command ran on the board");
  expectTrue(
    logs().commands.some((name) => name.startsWith("say:")),
    "the board's status line said so",
  );
}

/**
 * Hovering a row rings its blocks on the board; leaving takes the ring away; a key inside the row
 * does the same.
 */
export async function rowRingsItsBlocks(context: Context): Promise<void> {
  // The turn is over and its group is opened by a press.
  await finishedTurn(context);
  await openGroup(context);
  const target = row(context, "c1");
  expectTrue(target !== null, "the row is there");
  pointer(target, true);
  expectEqual(
    logs().halos.at(-1)?.join(","),
    MOVED.join(","),
    "hover rings the blocks",
  );
  pointer(target, false);
  expectEqual(logs().halos.at(-1)?.length, 0, "leaving takes the ring away");
  show(context, "c1")?.focus();
  expectTrue(
    await until(() => logs().halos.at(-1)?.join(",") === MOVED.join(",")),
    "focus rings",
  );
  show(context, "c1")?.blur();
  expectTrue(
    await until(() => logs().halos.at(-1)?.length === 0),
    "blur takes it away",
  );
  const refused = row(context, "c3");
  const count = logs().halos.length;
  pointer(refused, true);
  expectEqual(logs().halos.length, count, "a refused row rings nothing");
}

/**
 * A press on a row (a finger, where there is no hover) rings its blocks while it is held, and the
 * ring goes when the press leaves; a press on a refused row rings nothing.
 */
export async function pressedRowRings(context: Context): Promise<void> {
  await finishedTurn(context);
  await openGroup(context);
  const target = row(context, "c1");
  target?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  expectEqual(
    logs().halos.at(-1)?.join(","),
    MOVED.join(","),
    "the press rings the blocks",
  );
  pointer(target, false);
  expectEqual(
    logs().halos.at(-1)?.length,
    0,
    "the ring goes when the press leaves",
  );
  const count = logs().halos.length;
  row(context, "c3")?.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true }),
  );
  expectEqual(logs().halos.length, count, "a refused row rings nothing");
}

/**
 * The row is filled while a key is inside it, and the rows are a list.
 */
export async function focusInsideTheGroup(context: Context): Promise<void> {
  await finishedTurn(context);
  await openGroup(context);
  const button = show(context, "c1");
  button?.focus();
  expectEqual(
    context.canvasElement.ownerDocument.activeElement,
    button,
    "Show takes the keyboard",
  );
  expectTrue(
    row(context, "c1")?.matches(":focus-within") === true,
    "its row holds the focus",
  );
  expectTrue(
    last(context, "[data-step-group] [role='list']") !== null,
    "the rows are a list",
  );
}

/**
 * Stop with a step open keeps the words the agent wrote and the steps it took under the stopped
 * notice, and the open step reads as stopped.
 */
export async function stoppedKeepsTheWork(context: Context): Promise<void> {
  // Stop is pressed while the second step is open.
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "A long job");
  expectTrue(
    await until(() => row(context, "c2") !== null),
    "the second step is open",
  );
  expectEqual(
    row(context, "c2")?.getAttribute("data-look"),
    "working",
    "and working",
  );
  context.canvasElement.querySelector<HTMLButtonElement>("[data-chat-send]")
    ?.click();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-chat-line='stopped']") !== null),
    `the stopped notice (the log says: ${
      context.canvasElement.querySelector("[data-virtual-rows='chat']")?.textContent?.slice(0, 300)
    })`,
  );
  const kept = [
    ...context.canvasElement.querySelectorAll<HTMLElement>(
      "[data-chat-system='stopped']",
    ),
  ].at(-1);
  if (!mirrored(context)) {
    expectTrue(
      (kept?.textContent ?? "").includes("Moving the notes first."),
      "the words are kept",
    );
    expectTrue((kept?.textContent ?? "").includes("2 steps"), "and the steps");
  }
  expectTrue(
    kept?.querySelector("[data-step-group]") !== null,
    "the steps are kept",
  );
  fold(context)?.click();
  expectTrue(await until(() => row(context, "c2") !== null), "the steps open");
  expectEqual(
    row(context, "c2")?.getAttribute("data-look"),
    "warning",
    "the open one warns",
  );
  if (!mirrored(context)) {
    expectTrue(
      words(context, "c2").includes("(stopped)"),
      "and reads as stopped",
    );
  }
}

/**
 * The caret breathes at the end of the words while they arrive and Thinking shimmers before them.
 */
export async function caretAndShimmer(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  await send(context, "Tidy the plan");
  const shimmer = () => context.canvasElement.querySelector<HTMLElement>(".nui-thinking-shimmer");
  expectTrue(await until(() => shimmer() !== null), "Thinking shimmers first");
  expectTrue(
    getComputedStyle(shimmer() ?? document.body).animationName.includes(
      "nui-thinking-shimmer",
    ),
    "the shimmer moves",
  );
  const caret = () => context.canvasElement.querySelector<HTMLElement>(".nui-streaming-caret");
  expectTrue(
    await until(() => caret() !== null),
    "the caret follows the words",
  );
  expectTrue(
    getComputedStyle(caret() ?? document.body).animationName.includes(
      "nui-caret-breath",
    ),
    "the caret breathes",
  );
  await until(() => chatStore.snapshot().session.turn === null);
}

/**
 * Under reduced motion the caret and the shimmer stand still.
 */
export async function reducedMotionStill(context: Context): Promise<void> {
  // Motion is reduced for the whole play and put back after it.
  await withReducedMotion(async () => {
    expectTrue(await settledIn(context, "floating"), "the panel is open");
    await send(context, "Tidy the plan");
    const shimmer = () => context.canvasElement.querySelector<HTMLElement>(".nui-thinking-shimmer");
    expectTrue(await until(() => shimmer() !== null), "Thinking is shown");
    expectEqual(
      getComputedStyle(shimmer() ?? document.body).animationName,
      "none",
      "the shimmer stands still",
    );
    const caret = () => context.canvasElement.querySelector<HTMLElement>(".nui-streaming-caret");
    expectTrue(await until(() => caret() !== null), "the caret is shown");
    expectEqual(
      getComputedStyle(caret() ?? document.body).animationName,
      "none",
      "it stands still",
    );
    expectEqual(
      getComputedStyle(caret() ?? document.body).opacity,
      "1",
      "at full opacity",
    );
    await until(() => chatStore.snapshot().session.turn === null);
  });
}
