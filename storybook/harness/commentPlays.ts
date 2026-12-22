/// <reference lib="dom" />
/**
 * @module
 * The comment plays (#208, ADR-0192), on the comments story (commentsStory.tsx): pins are
 * buttons named for who started the thread; a click opens the card with its messages as plain
 * text and an agent's badge; a free pin keeps its place; Enter posts and Shift+Enter keeps the
 * line break; Esc on an empty composer removes the pin and with text keeps a dashed draft; and
 * typing `@` offers the people on the board.
 */
import { expectEqual, expectSameList, expectTrue, StoryCheckError } from "./assertions.ts";
import { COMMENT_CALLS, COMMENT_STATE } from "./commentsStory.tsx";
import { expectChromeCardOnGrid } from "./chromeGrid.ts";
import { expectKitType, expectTextFits } from "./kitSurfaceChecks.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { appTranslator } from "../../packages/app/src/language.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectPressed } from "./pressedChecks.ts";

/**
 * The first element matching `selector`, or a failed check naming it.
 */
function found<Found extends Element>(selector: string): Found {
  const element = document.querySelector<Found>(selector);
  if (element === null) {
    throw new StoryCheckError(`nothing matches ${selector}`);
  }
  return element;
}

/**
 * The pin button named `label`, or throws.
 */
function pin(label: string): HTMLButtonElement {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[data-comment-pin] > button",
    ),
  ]
    .find((button) => button.getAttribute("aria-label")?.startsWith(label));
  if (found === undefined) throw new StoryCheckError(`no pin named ${label}`);
  return found;
}

/**
 * Waits for the pins to be drawn.
 */
async function pinsReady(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-comment-pin] > button") !== null,
    "the pins",
  );
  await animationFrames(2);
}

/**
 * The composer's box, once open.
 */
async function box(): Promise<HTMLTextAreaElement> {
  await waitUntil(
    () => document.querySelector("[data-comment-pin] textarea") !== null,
    "a box",
  );
  return found<HTMLTextAreaElement>("[data-comment-pin] textarea");
}

/**
 * Types text into a box as the browser would, so React hears an input.
 */
function type(area: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setter?.call(area, text);
  area.setSelectionRange(text.length, text.length);
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Presses a key in the box.
 */
function press(area: HTMLTextAreaElement, key: string, shift = false): boolean {
  const event = new KeyboardEvent("keydown", {
    key,
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
  });
  area.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * Pins are buttons named for who started the thread, a free pin is marked detached, and a click
 * opens the card with plain text, the agent's badge and the age of each message.
 */
export async function commentsPinsAndCard(): Promise<void> {
  // Pins first, then the card a click opens.
  await pinsReady();
  const first = pin("Comment, Ana Reyes");
  expectEqual(
    first.getAttribute("aria-label"),
    "Comment, Ana Reyes, 2 messages, unread",
    "the label",
  );
  expectTrue(
    document.querySelector("[data-comment-pin='t2']")?.hasAttribute(
      "data-detached",
    ) === true,
    "a free pin is marked",
  );
  first.click();
  await waitUntil(
    () => document.querySelector("[data-comment-message='m2']") !== null,
    "the card",
  );
  const card = found("[data-comment-pin='t1']");
  expectTrue(
    (card.textContent ?? "").includes("<b>Not markup</b>"),
    "markup is shown as text",
  );
  expectTrue((card.textContent ?? "").includes("Agent"), "the agent's badge");
  expectEqual(
    card.querySelector("time") !== null,
    true,
    "each message is dated",
  );
}

/**
 * Enter posts a reply, Shift+Enter keeps the line break, and the reply shows at once.
 */
export async function commentsReply(): Promise<void> {
  await pinsReady();
  const area = await box();
  type(area, "First line");
  expectEqual(
    press(area, "Enter", true),
    false,
    "Shift+Enter is left to the box",
  );
  type(area, "First line\nSecond line");
  expectEqual(press(area, "Enter"), true, "Enter is taken to post");
  // Opening the card marks the thread read first, so the reply is found among the calls.
  await waitUntil(
    () => COMMENT_CALLS.some((call) => call.command === "board.comment.reply"),
    "the reply to be sent",
  );
  const reply = COMMENT_CALLS.find((call) => call.command === "board.comment.reply");
  expectEqual(reply?.command, "board.comment.reply", "the command");
  expectEqual(
    reply?.input["text"],
    "First line\nSecond line",
    "the text",
  );
  await waitUntil(
    () =>
      (document.querySelector("[data-comment-pin='t1']")?.textContent ?? "")
        .includes("Second line"),
    "the reply to show",
  );
}

/**
 * Esc on an empty composer takes the pin back, and Esc on text keeps it as a dashed draft.
 */
export async function commentsEscape(): Promise<void> {
  await pinsReady();
  const area = await box();
  expectEqual(area.value, "Half written", "the draft comes back");
  press(area, "Escape");
  await waitUntil(
    () => document.querySelector("[data-comment-state='draft']") !== null,
    "the draft pin",
  );
  const dashed = found("[data-comment-state='draft']");
  // The draft look is the kit's rule on the pin's state, so the drawn border style is read.
  expectEqual(getComputedStyle(dashed).borderStyle, "dashed", "the pin is dashed");
}

/**
 * Typing `@` offers the people on the board, and choosing one writes the name.
 */
export async function commentsMention(): Promise<void> {
  await pinsReady();
  const area = await box();
  type(area, "Thanks @be");
  await waitUntil(
    () => document.querySelector("[role='option']") !== null,
    "the picker",
  );
  const option = found("[role='option']");
  expectTrue((option.textContent ?? "").startsWith("Ben"), "the name matches");
  press(area, "Enter");
  await waitUntil(
    () => area.value.includes("@Ben Okafor"),
    "the name to be written",
  );
}

/**
 * The emoji button of the open composer writes a choice at the caret and puts the caret after it,
 * a second choice lands in the middle where the caret was put, Esc on the grid closes it and leaves
 * the composer, and Enter posts the text with both emoji (#1910, R4).
 */
export async function commentsEmoji(): Promise<void> {
  await pinsReady();
  const area = await box();
  type(area, "Shipped ");
  const open = async () => {
    found<HTMLButtonElement>("[data-comment-pin] .nui-composer__emoji").click();
    await waitUntil(() => document.querySelector("[data-emoji-grid]") !== null, "the emoji grid");
  };
  const pick = (name: string) =>
    found<HTMLButtonElement>(`[data-emoji-grid] [aria-label='${name}']`);
  await open();
  pick("Party popper").click();
  await waitUntil(() => area.value === "Shipped \u{1F389}", "the emoji written at the caret");
  expectEqual(document.querySelector("[data-emoji-grid]"), null, "the grid closed by the choice");
  expectEqual(area.selectionStart, area.value.length, "the caret after the emoji");
  // A choice in the middle: the caret put after "Shipped", then Thumbs up.
  area.setSelectionRange(7, 7);
  await open();
  pick("Thumbs up").click();
  await waitUntil(
    () => area.value === "Shipped\u{1F44D} \u{1F389}",
    "the second emoji written where the caret was",
  );
  expectEqual(area.selectionStart, 9, "the caret after the second emoji");
  // Esc on the grid closes it and does not take the composer with it.
  await open();
  found<HTMLElement>("[data-emoji-grid]").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitUntil(() => document.querySelector("[data-emoji-grid]") === null, "the grid closed");
  expectTrue(document.querySelector("[data-comment-pin] textarea") !== null, "the composer stays");
  expectEqual(area.value, "Shipped\u{1F44D} \u{1F389}", "the text is as it was");
  press(area, "Enter");
  await waitUntil(
    () => COMMENT_CALLS.some((call) => call.command === "board.comment.reply"),
    "the reply to be sent",
  );
  expectEqual(
    COMMENT_CALLS.find((call) => call.command === "board.comment.reply")?.input["text"],
    "Shipped\u{1F44D} \u{1F389}",
    "the text with both emoji",
  );
}

/**
 * The emoji grid left open under the composer's button, for the picture.
 */
export async function commentsEmojiGridOpen(): Promise<void> {
  await pinsReady();
  await box();
  found<HTMLButtonElement>("[data-comment-pin] .nui-composer__emoji").click();
  await waitUntil(() => document.querySelector("[data-emoji-grid]") !== null, "the emoji grid");
  expectTrue(
    found<HTMLElement>("[data-emoji-grid]").querySelectorAll("button").length >= 24,
    "the bundled emoji are offered",
  );
  // The card is wholly on the screen, in either direction: a card hung from the wrong edge of its
  // pin runs off it.
  const card = found<HTMLElement>(".nui-comment-card-place").getBoundingClientRect();
  expectTrue(card.left >= 0 && card.right <= innerWidth, "the card is wholly on the screen");
  // The grid hangs from the composer's end edge: the right in a left to right page, the left in a
  // right to left one (ADR-0312), so a mirrored page mirrors it.
  const grid = found<HTMLElement>("[data-emoji-grid]");
  const parent = grid.offsetParent?.getBoundingClientRect();
  expectTrue(parent !== undefined, "the grid sits in the composer");
  const at = grid.getBoundingClientRect();
  const mirrored = getComputedStyle(grid).direction === "rtl";
  const gap = mirrored ? at.left - (parent?.left ?? 0) : (parent?.right ?? 0) - at.right;
  expectTrue(Math.abs(gap) < 1, `the grid is on the composer's end edge (${gap} apart)`);
  await animationFrames(3);
}

/**
 * The pin element named `thread`'s button, or throws.
 */
function pinOf(thread: string): HTMLButtonElement {
  return found<HTMLButtonElement>(`[data-comment-pin='${thread}'] > button`);
}

/**
 * A pin is blue while its thread holds a message the person has not read, plain once read, and
 * gray with a check once resolved; each says so to a screen reader (#209).
 */
export async function commentsTones(): Promise<void> {
  // Each pin is read for its tone and its label.
  await pinsReady();
  expectEqual(
    pinOf("t1").getAttribute("data-comment-state"),
    "unread",
    "unread",
  );
  expectEqual(
    pinOf("t2").getAttribute("data-comment-state"),
    "unread",
    "unread, no block",
  );
  expectEqual(
    pinOf("t3").getAttribute("data-comment-state"),
    "resolved",
    "resolved",
  );
  expectTrue(
    (pinOf("t3").getAttribute("aria-label") ?? "").endsWith(", resolved"),
    `the label says resolved, not "${pinOf("t3").getAttribute("aria-label")}"`,
  );
  expectTrue(
    pinOf("t3").querySelector("svg") !== null,
    "a check, not initials",
  );
  await pinLabelFollowsLanguage();
}

/**
 * The resolved pin's label follows a change of language while it stays on the page: in the accented
 * pseudo-language it is another sentence with none of the English words, and back in the first
 * language it ends ", resolved" again. The play changes the language itself, so it does not
 * depend on the story before it.
 */
async function pinLabelFollowsLanguage(): Promise<void> {
  const first = appTranslator.current.language;
  const english = pinOf("t3").getAttribute("aria-label") ?? "";
  try {
    await appTranslator.use("en-XA");
    await waitUntil(
      () => (pinOf("t3").getAttribute("aria-label") ?? "") !== english,
      "the resolved pin's label to change with the language",
    );
    const accented = pinOf("t3").getAttribute("aria-label") ?? "";
    expectTrue(
      !/Comment|message|resolved/.test(accented),
      `no English words are left in the label "${accented}"`,
    );
  } finally {
    await appTranslator.use(first);
  }
  await waitUntil(
    () => pinOf("t3").getAttribute("aria-label") === english,
    "the resolved pin's label to come back with the language",
  );
}

/**
 * A message no other device holds yet says "Not yet synced" beside its age, and only that one;
 * the label goes when the set empties (#943).
 */
export async function commentsNotYetSynced(): Promise<void> {
  // Only the message no other device holds says so, and the label goes with the set.
  await pinsReady();
  pinOf("t1").click();
  await waitUntil(
    () => document.querySelector("[data-comment-message='m2']") !== null,
    "the card",
  );
  const labels = [...document.querySelectorAll("[data-comment-unsynced]")];
  expectEqual(labels.length, 1, "one label");
  expectEqual(labels[0]?.textContent, "Not yet synced", "its words");
  expectEqual(
    labels[0]?.closest("[data-comment-message]")?.getAttribute(
      "data-comment-message",
    ),
    "m2",
    "on the agent's reply",
  );
  COMMENT_STATE.current?.setUnsynced(new Set());
  await waitUntil(
    () => document.querySelector("[data-comment-unsynced]") === null,
    "the label to go",
  );
}

/**
 * Opening an unread thread reads it, Resolve gray-checks the pin, and Reopen brings it back;
 * Mark unread closes the card and turns the pin blue again (#209).
 */
export async function commentsResolve(): Promise<void> {
  // Open, resolve, reopen and mark unread, each waiting for the pin to change.
  await pinsReady();
  pinOf("t1").click();
  await waitUntil(
    () => pinOf("t1").getAttribute("data-comment-state") === "read",
    "the thread to read",
  );
  expectEqual(
    COMMENT_CALLS[0]?.command,
    "board.comment.mark_read",
    "opening reads it",
  );
  const resolve = found<HTMLButtonElement>(
    "[data-comment-pin='t1'] [aria-label='Resolve']",
  );
  resolve.click();
  // Resolving closes the card, and the pin hides while resolved threads are hidden.
  await waitUntil(
    () => document.querySelector("[data-comment-pin='t1']") === null,
    "the resolved pin to hide",
  );
  expectEqual(
    COMMENT_CALLS.at(-1)?.command,
    "board.comment.resolve",
    "resolve is a command",
  );
  // Shown again, it is gray with a check, and its card reopens it.
  useBoardStore.getState().setCommentsResolvedShown(true);
  await waitUntil(
    () =>
      document.querySelector("[data-comment-pin='t1'] > button")?.getAttribute(
        "data-comment-state",
      ) === "resolved",
    "the resolved pin, shown",
  );
  pinOf("t1").click();
  await waitUntil(
    () =>
      document.querySelector(
        "[data-comment-pin='t1'] [aria-label='Reopen']",
      ) !== null,
    "the card",
  );
  found<HTMLButtonElement>("[data-comment-pin='t1'] [aria-label='Reopen']")
    .click();
  await waitUntil(
    () => pinOf("t1").getAttribute("data-comment-state") === "read",
    "the pin to reopen",
  );
  found<HTMLButtonElement>("[data-comment-pin='t1'] [aria-label='Mark unread']")
    .click();
  await waitUntil(
    () => pinOf("t1").getAttribute("data-comment-state") === "unread",
    "the pin to turn blue",
  );
}

/**
 * The rows the panel lists.
 */
function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-comment-row]")];
}

/**
 * The panel lists the open threads with unread dots, shows resolved ones when asked, narrows to a
 * search, marks everything read, and a click on a row opens the thread (#209).
 */
export async function commentsPanel(): Promise<void> {
  // The open threads first, then resolved on request, then a search, a click and Mark all read.
  await waitUntil(() => rows().length > 0, "the rows");
  expectSameList(
    rows().map((row) => row.dataset["commentRow"]).sort(),
    ["t1", "t2", "t4"],
    "open threads",
  );
  expectEqual(
    document.querySelectorAll("[data-unread-dot]").length,
    3,
    "three unread dots",
  );
  // A row held down takes the pressed fill and does not scale (#1696).
  await expectPressed(rows()[0] ?? document.body, "accent-pressed", false, "a thread's row");
  const panelButtons = () => [
    ...document.querySelectorAll<HTMLElement>(
      "[data-comments-panel] button, [data-comments-panel] label",
    ),
  ];
  panelButtons().find((one) => (one.textContent ?? "").includes("Show resolved"))?.click();
  await waitUntil(() => rows().length === 4, "the resolved thread");
  const search = found<HTMLInputElement>(
    "[data-comments-panel] input[type='search']",
  );
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(search, "deleted");
  search.dispatchEvent(new Event("input", { bubbles: true }));
  await waitUntil(() => rows().length === 1, "the search to narrow");
  expectEqual(
    rows()[0]?.dataset["commentRow"],
    "t2",
    "the thread that holds the word",
  );
  rows()[0]?.querySelector<HTMLButtonElement>("button")?.click();
  await waitUntil(
    () => document.querySelector("[data-comment-pin='t2'] textarea") !== null,
    "the card to open",
  );
  setter?.call(search, "");
  search.dispatchEvent(new Event("input", { bubbles: true }));
  const all = panelButtons().find((one) => one.textContent === "Mark all read");
  expectTrue(all !== undefined, "the Mark all read button");
  all?.click();
  await waitUntil(
    () => COMMENT_CALLS.some((call) => call.command === "board.comment.mark_all_read"),
    "mark all read",
  );
}

/**
 * The Comments button in the top right corner carries the unread count, says it in its name, and
 * opens and closes the panel (#209); its card is 4 + 40 + 4 inside its hairline (#1196, design specification 4.3.3).
 */
export async function commentsButton(): Promise<void> {
  // The badge first, then two presses: open, then closed again.
  const button = () => found<HTMLButtonElement>("[data-comments-button] button");
  await waitUntil(
    () =>
      document.querySelector("[data-comments-button] [data-comments-badge]") !==
        null,
    "the badge",
  );
  expectEqual(
    found("[data-comments-button] [data-comments-badge]").textContent,
    "3",
    "three threads unread",
  );
  // The island's card sits on the 4 px grid inside its hairline, 48 inside (#1196, 4.3.3).
  expectChromeCardOnGrid(found<HTMLElement>("[data-board-presence] > div"), "the people island");
  // The count is the kit's count style, at the type ramp's 12 px floor (#1189).
  const badge = found("[data-comments-button] [data-comments-badge]");
  expectKitType(badge, "text-mono-small", "the unread badge");
  expectTextFits(badge, "the unread badge");
  expectEqual(
    button().getAttribute("aria-label"),
    "Comments, 3 unread threads",
    "the name says the count",
  );
  button().click();
  await waitUntil(
    () => document.querySelector("[data-comments-panel]") !== null,
    "the panel",
  );
  expectEqual(
    button().getAttribute("aria-expanded"),
    "true",
    "the button shows it open",
  );
  button().click();
  await waitUntil(
    () => document.querySelector("[data-comments-panel]") === null,
    "closed",
  );
}

/**
 * A key pressed on the element that has the keyboard; whether the page took it.
 */
function key(target: Element | null, name: string): boolean {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
  });
  target?.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * Each row says where its thread is and how many replies it has; Up, Down, Home and End move the
 * keyboard between rows, and Escape closes the panel (#209, design specification §4.7.5).
 */
export async function commentsPanelKeys(): Promise<void> {
  // The places first, then the keys, each waiting for the keyboard to land.
  await waitUntil(() => rows().length === 3, "the rows");
  const placeOf = (id: string) =>
    found(`[data-comment-row='${id}'] [data-comment-place]`).textContent;
  expectEqual(
    placeOf("t1"),
    "On canvas · 1 reply",
    "a pin on the board, with its reply",
  );
  expectEqual(
    placeOf("t2"),
    "Attached block was deleted",
    "a pin whose block went",
  );
  expectEqual(placeOf("t4"), "On canvas", "a pin on the board with no replies");
  const buttonOf = (row: HTMLElement | undefined) =>
    row?.querySelector<HTMLButtonElement>("button") ?? null;
  const [first, second, last] = rows();
  buttonOf(first)?.focus();
  expectTrue(key(document.activeElement, "ArrowDown"), "Down is taken");
  await waitUntil(
    () => document.activeElement === buttonOf(second),
    "Down to the next row",
  );
  key(document.activeElement, "ArrowDown");
  await waitUntil(
    () => document.activeElement === buttonOf(last),
    "Down to the last row",
  );
  key(document.activeElement, "ArrowDown");
  await animationFrames(2);
  expectEqual(
    document.activeElement,
    buttonOf(last),
    "Down stops at the last row",
  );
  key(document.activeElement, "Home");
  await waitUntil(
    () => document.activeElement === buttonOf(first),
    "Home to the first row",
  );
  key(document.activeElement, "End");
  await waitUntil(
    () => document.activeElement === buttonOf(last),
    "End to the last row",
  );
  expectTrue(
    key(document.activeElement, "Escape"),
    "Escape is taken to close the panel",
  );
}

/**
 * A mention in a message is a chip with the writer's name, and an address is a link that runs
 * Open link rather than navigating the page (#208).
 */
export async function commentsChipsAndLinks(): Promise<void> {
  // Open the thread, read the chip, then follow the link.
  await pinsReady();
  pinOf("t1").click();
  await waitUntil(
    () =>
      document.querySelector("[data-comment-message='m2'] [data-mention]") !==
        null,
    "the mention chip",
  );
  const chip = found("[data-comment-message='m2'] [data-mention]");
  expectEqual(chip.textContent, "@Ana Reyes", "the chip names the writer");
  expectEqual(
    chip.getAttribute("data-mention"),
    "person",
    "a person's mention",
  );
  const link = found<HTMLAnchorElement>(
    "[data-comment-message='m2'] [data-comment-link]",
  );
  expectEqual(
    link.textContent,
    "https://example.com/labels",
    "the full stop is left off",
  );
  const before = location.href;
  link.click();
  await waitUntil(
    () => COMMENT_CALLS.some((call) => call.command === "app.link.follow"),
    "Open link",
  );
  expectEqual(
    COMMENT_CALLS.find((call) => call.command === "app.link.follow")
      ?.input["href"],
    "https://example.com/labels",
    "the address followed",
  );
  expectEqual(location.href, before, "the page did not navigate");
}

/**
 * A pin counts its replies and marks an agent's thread; a card says when its block was deleted and
 * dates each message in full on hover; deleting a thread asks first, and Cancel keeps it (#208).
 */
export async function commentsBadgesAndDelete(): Promise<void> {
  // The pins' badges, then the detached note, then the question before a delete.
  await pinsReady();
  expectEqual(
    document.querySelector("[data-comment-pin='t1'] [data-comment-replies]")
      ?.textContent,
    "1",
    "one reply on the pin",
  );
  const replies = found("[data-comment-pin='t1'] [data-comment-replies]");
  expectKitType(replies, "text-mono-small", "the reply count");
  expectTextFits(replies, "the reply count");
  expectTrue(
    document.querySelector("[data-comment-pin='t4'] [data-comment-agent]") !==
      null,
    "an agent's pin has its badge",
  );
  expectTrue(
    document.querySelector("[data-comment-pin='t1'] [data-comment-agent]") ===
      null,
    "a person's pin has none",
  );
  pinOf("t2").click();
  await waitUntil(
    () =>
      document.querySelector(
        "[data-comment-pin='t2'] [data-comment-detached]",
      ) !== null,
    "the detached note",
  );
  expectEqual(
    found("[data-comment-pin='t2'] [data-comment-detached]").textContent,
    "Attached block was deleted",
    "the note",
  );
  pinOf("t1").click();
  await waitUntil(
    () => document.querySelector("[data-comment-message='m2']") !== null,
    "the card",
  );
  expectTrue(
    (found("[data-comment-pin='t1'] time").getAttribute("title") ?? "").length >
      0,
    "the whole date on hover",
  );
  await deleteAsksFirst();
}

/**
 * Delete thread on Ana's thread asks first: Cancel keeps it, and Delete runs the command.
 */
async function deleteAsksFirst(): Promise<void> {
  // Each button of the question is found by its words; then ask, cancel, ask again and delete.
  const answer = (word: string) => {
    const button = [
      ...document.querySelectorAll<HTMLButtonElement>(
        "[data-comment-pin='t1'] [role='alertdialog'] button",
      ),
    ].find((one) => (one.textContent ?? "").trim() === word);
    if (button === undefined) {
      throw new StoryCheckError(`no ${word} button in the question`);
    }
    return button;
  };
  const remove = () =>
    found<HTMLButtonElement>(
      "[data-comment-pin='t1'] [aria-label='Delete thread']",
    );
  remove().click();
  await waitUntil(
    () =>
      document.querySelector("[data-comment-pin='t1'] [role='alertdialog']") !==
        null,
    "the question",
  );
  expectTrue(
    !COMMENT_CALLS.some((call) => call.command === "board.comment.remove"),
    "nothing is deleted before the answer",
  );
  answer("Cancel").click();
  await waitUntil(
    () =>
      document.querySelector("[data-comment-pin='t1'] [role='alertdialog']") ===
        null,
    "Cancel keeps it",
  );
  remove().click();
  await waitUntil(
    () =>
      document.querySelector("[data-comment-pin='t1'] [role='alertdialog']") !==
        null,
    "the question again",
  );
  answer("Delete").click();
  await waitUntil(
    () => COMMENT_CALLS.some((call) => call.command === "board.comment.remove"),
    "the delete",
  );
}

/**
 * The text of draft `d1` in the board's comments, or null once the draft is gone.
 */
function draftText(): string | null {
  const drafts = COMMENT_STATE.current?.state().drafts ?? [];
  return drafts.find((draft) => draft.id === "d1")?.text ?? null;
}

/**
 * The open composer of a new comment, once it holds the keyboard with no click (#1861).
 */
async function focusedBox(): Promise<HTMLTextAreaElement> {
  const area = await box();
  await waitUntil(() => document.activeElement === area, "the composer to hold the keyboard");
  return area;
}

/**
 * A new comment's composer holds the keyboard the moment its card opens: typing goes into the
 * draft with no click on the field.
 */
export async function commentsComposerTakesTheKeyboard(): Promise<void> {
  const area = await focusedBox();
  type(area, "hello");
  await waitUntil(() => draftText() === "hello", "the draft to hold hello");
}

/**
 * Escape on an empty draft takes the pin back whether or not the field was ever clicked.
 */
export async function commentsEscapeTakesAnEmptyDraft(): Promise<void> {
  const area = await focusedBox();
  type(area, "");
  await waitUntil(() => draftText() === "", "the draft to be empty");
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitUntil(() => draftText() === null, "the empty draft to go");
  await waitUntil(
    () => document.querySelector("[data-comment-state='draft']") === null,
    "its pin to go",
  );
}

/**
 * A press on the empty board takes an empty draft back, and keeps one that holds text.
 */
export async function commentsBoardPressTakesAnEmptyDraft(): Promise<void> {
  const area = await focusedBox();
  const surface = found<HTMLElement>("[data-comments-story]");
  const press = () =>
    surface.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5 }),
    );
  press();
  await animationFrames(3);
  expectEqual(draftText(), "Half written", "a draft with text stays");
  type(area, "");
  await waitUntil(() => draftText() === "", "the draft to be empty");
  press();
  await waitUntil(() => draftText() === null, "the empty draft to go");
}
