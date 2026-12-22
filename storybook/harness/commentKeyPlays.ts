/// <reference lib="dom" />
/**
 * @module
 * The comment keys with the keyboard alone (#1907, rubric R10 and R1): from the board's Tab stop,
 * three presses of Alt+PageDown open the third unread thread and the live region says which, the
 * first on the board and each after it in the opened card's own reply box, which the registry
 * binds no key in; Alt+PageUp steps back; Escape in a thread's card and in a new comment's card
 * gives the keyboard back to the board; Ctrl+Alt+M starts a draft in the middle of the view or on
 * the one selected block; and the page's other text fields keep Alt+PageDown. No pointer event is
 * made anywhere.
 */
import { expectDefined, expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import type { CommentsBoardPart } from "../../packages/plugin-comments/src/commentsBoardPart.ts";
import { COMMENT_KEYS, KEY_BLOCK } from "./commentKeysStory.tsx";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The board's Tab stop.
 */
function boardStop(): HTMLElement {
  return expectDefined(
    document.querySelector<HTMLElement>("[data-board-focus]") ?? undefined,
    "the board's stop",
  );
}

/**
 * The live region's words now.
 */
function spoken(): string {
  return document.querySelector("[data-board-live]")?.textContent ?? "";
}

/**
 * Waits for the pins to be drawn and for the story's shortcut listener to be attached, which its
 * effect does after the first paint: a key sent before goes to nobody.
 */
async function boardReady(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-comment-pin='u1']") !== null && COMMENT_KEYS.listening,
    "the pins and the shortcut listener",
  );
}

/**
 * The comments part of the story.
 */
function keysPart(): CommentsBoardPart {
  return expectDefined(COMMENT_KEYS.part ?? undefined, "the comments part");
}

/**
 * The thread whose card is open, or null.
 */
function openThread(): string | null {
  return keysPart().comments.state().open;
}

/**
 * Presses a key on whatever has the keyboard, as the browser sends it, and answers whether the
 * board took it.
 */
async function press(
  key: string,
  modifiers: { readonly altKey?: boolean; readonly ctrlKey?: boolean } = {},
): Promise<boolean> {
  const target = document.activeElement ?? document.body;
  const fields = {
    key,
    code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
    ...modifiers,
  };
  const down = new KeyboardEvent("keydown", {
    ...fields,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  target.dispatchEvent(down);
  target.dispatchEvent(
    new KeyboardEvent("keyup", { ...fields, bubbles: true, composed: true }),
  );
  await animationFrames(3);
  return down.defaultPrevented;
}

/**
 * Whether the keyboard is in a text field inside a comment card.
 */
function inReplyBox(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLTextAreaElement &&
    active.closest("[data-comment-pin]") !== null;
}

/**
 * The three steps forward of the board and of the card's box, then one back: the third unread
 * thread is reached, then the second, with its card left open.
 */
export async function stepsByKeyboardAlone(): Promise<void> {
  await boardReady();
  // From page load the keyboard is on the board's own stop, as Skip to the board leaves it.
  boardStop().focus();
  expectEqual(spoken(), "", "nothing said yet");
  expectTrue(await press("PageDown", { altKey: true }), "the first press is the board's");
  await waitUntil(() => openThread() === "u1", "the first unread thread open");
  expectEqual(spoken(), "Comment 1 of 4 by Ben Okafor", "the first thread said");
  // The card takes the keyboard in its reply box, and the next press is made from there.
  await waitUntil(inReplyBox, "the keyboard in the card's reply box");
  expectTrue(await press("PageDown", { altKey: true }), "the second press is the card's");
  await waitUntil(() => openThread() === "u2", "the second unread thread open");
  expectEqual(spoken(), "Comment 3 of 4 by Scout", "Ana's own thread is passed over");
  await waitUntil(inReplyBox, "the keyboard in the second card's reply box");
  await press("PageDown", { altKey: true });
  await waitUntil(() => openThread() === "u3", "the third unread thread open");
  expectEqual(spoken(), "Comment 4 of 4 by Ben Okafor", "the third unread thread said");
  expectEqual(
    COMMENT_KEYS.ran.join(","),
    Array(3).fill("app.comment.next").join(","),
    "the step command ran thrice, by the registered command",
  );
  // Alt+PageUp goes back one and leaves that card open.
  await waitUntil(inReplyBox, "the keyboard in the third card's reply box");
  await press("PageUp", { altKey: true });
  await waitUntil(() => openThread() === "u2", "back to the second");
  expectEqual(spoken(), "Comment 3 of 4 by Scout", "the way back said");
  await waitUntil(inReplyBox, "the keyboard in the second card's reply box again");
}

/**
 * Escape in a thread's card closes it and gives the keyboard back to the board's stop; Escape in a
 * new comment's card, empty and then holding words, does the same; every card is gone over its
 * exit, so the board is at rest.
 */
export async function escapeReturnsToTheBoard(): Promise<void> {
  await boardReady();
  boardStop().focus();
  await press("PageDown", { altKey: true });
  await waitUntil(() => openThread() === "u1" && inReplyBox(), "a thread's card with the keyboard");
  await press("Escape");
  await waitUntil(() => openThread() === null, "the card closed by Escape");
  expectTrue(document.activeElement === boardStop(), "the keyboard back on the board");
  // A new comment, empty: Escape takes it back and the keyboard goes to the board.
  await press("m", { ctrlKey: true, altKey: true });
  await waitUntil(() => keysPart().comments.state().drafts.length === 1 && inReplyBox(), "a draft");
  await press("Escape");
  await waitUntil(
    () => keysPart().comments.state().drafts.length === 0,
    "the empty draft taken back",
  );
  expectTrue(document.activeElement === boardStop(), "the keyboard back on the board again");
  // One holding words is kept as a draft, and Escape still gives the keyboard back.
  await press("m", { ctrlKey: true, altKey: true });
  await waitUntil(() => keysPart().comments.state().drafts.length === 1 && inReplyBox(), "a draft");
  typeIntoBox("Half a thought");
  await press("Escape");
  await waitUntil(() => openThread() === null, "the draft's card closed");
  expectTrue(document.activeElement === boardStop(), "the keyboard back on the board a third time");
  expectEqual(keysPart().comments.state().drafts.length, 1, "the words were kept as a draft");
  await waitUntil(
    () => document.querySelector(".nui-comment-card, .nui-composer") === null,
    "every card gone",
  );
}

/**
 * Types `text` into the box that has the keyboard, as the browser would, so React hears an input.
 */
function typeIntoBox(text: string): void {
  const box = document.activeElement;
  if (!(box instanceof HTMLTextAreaElement)) throw new StoryCheckError("no box has the keyboard");
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The page's other text fields keep Alt+PageDown and Alt+PageUp: in a search box, a chat box and a
 * sticky's inline editor the press is not taken, no card opens and no step command runs.
 */
export async function otherFieldsKeepTheKeys(): Promise<void> {
  await boardReady();
  const fields = [...document.querySelectorAll<HTMLElement>("[data-other-fields] > *")];
  expectEqual(fields.length, 3, "a search box, a chat box and an editor");
  for (const field of fields) {
    field.focus();
    expectTrue(
      document.activeElement === field,
      `the keyboard in ${field.getAttribute("aria-label")}`,
    );
    for (const key of ["PageDown", "PageUp"]) {
      const taken = await press(key, { altKey: true });
      expectTrue(!taken, `Alt+${key} in ${field.getAttribute("aria-label")} is the field's`);
    }
  }
  expectEqual(openThread(), null, "no card opened");
  expectEqual(COMMENT_KEYS.ran.length, 0, "no step command ran");
  expectEqual(spoken(), "", "nothing said");
}

/**
 * Ctrl+Alt+M starts a comment in the middle of the view with its card open for typing and words
 * typed, which keep the draft open.
 */
export async function draftByKeyboardAlone(): Promise<void> {
  await boardReady();
  // The keyboard is on the board's stop and no draft exists yet.
  boardStop().focus();
  const part = keysPart();
  expectEqual(part.comments.state().drafts.length, 0, "no draft yet");
  expectTrue(await press("m", { ctrlKey: true, altKey: true }), "Ctrl+Alt+M is the board's");
  await waitUntil(() => part.comments.state().drafts.length === 1, "a draft started");
  const draft = expectDefined(part.comments.state().drafts[0], "the draft");
  expectEqual(draft.anchor.type, "board", "pinned to the board");
  expectEqual(COMMENT_KEYS.ran.join(","), "app.comment.add", "one command ran");
  await waitUntil(inReplyBox, "the draft's box taking the keyboard");
  typeIntoBox("Move this to the left");
  await waitUntil(
    () => part.comments.state().drafts[0]?.text === "Move this to the left",
    "the words kept",
  );
}

/**
 * The draft stays: after a second of frames its pin is shown and painted, its card is open and
 * lies in the window, and the box still holds the words and the keyboard.
 */
async function draftStaysPainted(
  part: CommentsBoardPart,
  box: HTMLTextAreaElement,
): Promise<void> {
  await animationFrames(60);
  const kept = expectDefined(part.comments.state().drafts[0], "the draft kept");
  const pin = document.querySelector<HTMLElement>(`[data-comment-pin="${kept.id}"]`);
  expectTrue(pin !== null && !pin.hidden, "the draft's pin shown on the block");
  // Painted, not only present: the pin's button and the card have a size and lie in the window.
  const button = pin?.querySelector("button")?.getBoundingClientRect();
  const card = pin?.querySelector("section")?.getBoundingClientRect();
  const inWindow = (rect: DOMRect | undefined) =>
    rect !== undefined && rect.width > 0 && rect.height > 0 && rect.right > 0 &&
    rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight;
  expectTrue(
    inWindow(button) && inWindow(card),
    `the pin and its card painted in the window: pin ${JSON.stringify(button)}, card ${
      JSON.stringify(card)
    }, window ${innerWidth} by ${innerHeight}`,
  );
  expectTrue(
    document.activeElement === box && box.value === "Check this edge",
    "the box holds the words",
  );
}

/**
 * Ctrl+Alt+M with one block selected starts the comment on that block, its pin at the block's
 * middle, with the card open for typing (#1907, R1).
 */
export async function draftOnSelectedBlockByKeyboard(): Promise<void> {
  await boardReady();
  // The block is selected and the keyboard is on the board's stop.
  COMMENT_KEYS.selected = KEY_BLOCK.id;
  boardStop().focus();
  const part = keysPart();
  expectTrue(
    await press("m", { ctrlKey: true, altKey: true }),
    "Ctrl+Alt+M is the board's",
  );
  await waitUntil(
    () => part.comments.state().drafts.length === 1,
    "a draft started",
  );
  const draft = expectDefined(part.comments.state().drafts[0], "the draft");
  expectEqual(draft.anchor.type, "block", "pinned to the block");
  expectEqual(
    draft.anchor.type === "block" ? draft.anchor.block : "",
    KEY_BLOCK.id,
    "the selected block",
  );
  await waitUntil(inReplyBox, "the draft's box taking the keyboard");
  // Words typed into the box, as the keyboard sends them, keep the draft: an empty one is taken
  // back by the next press anywhere, and the story's picture shows the card open.
  const box = document.activeElement;
  if (!(box instanceof HTMLTextAreaElement)) return;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setter?.call(box, "Check this edge");
  box.dispatchEvent(new Event("input", { bubbles: true }));
  await waitUntil(
    () => part.comments.state().drafts[0]?.text === "Check this edge",
    "the words kept in the draft",
  );
  await draftStaysPainted(part, box);
}
