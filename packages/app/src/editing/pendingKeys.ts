/**
 * @module
 * The keys pressed between asking for an edit and its field taking the keyboard (#1862), kept in
 * order and played into the field once its caret is in place, so a fast typist loses and reorders
 * none: a double click, then Ctrl+A, "one two", Enter and "three" at once gives "one two" and
 * "three" on two lines, as the reference whiteboard does. Text goes into the field as typed; every
 * other key the field answers (Enter, Backspace, Delete, Tab, the arrows, Home, End and Ctrl or Cmd
 * chords such as Ctrl+A or Ctrl+B) is sent to the field's editor as the key it was, where its own
 * keymap runs it. A paste of text onto a block that waits selected (#3921) is kept in the same
 * order and made in the field as a paste event of its own, so the field's paste rules read it.
 *
 * ```mermaid
 * flowchart LR
 *   KEYS["Keys while the edit opens"] --> KEPT["PendingKeys: text and presses, in order"]
 *   KEPT -->|"caret in place"| FIELD["text typed, presses sent to the field's keymap"]
 * ```
 */
import { MAX_PASTED_HTML } from "@notorious/commands";
import type { FieldView } from "../blocks/shared/contract.ts";
import { foreignEvent } from "../keyboard/eventOrigin.ts";

/**
 * A key as it was pressed: its `key` and the modifiers held.
 */
export interface PressedKey {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * The most keys kept while an edit opens; a key past it is left to the page, so a stuck key or a
 * flood of synthetic presses never grows the list without bound.
 */
export const MOST_PENDING_KEYS = 1_000;

/**
 * The most text kept at once from an input event while an edit opens: a paste past it is left to
 * the page.
 */
export const MOST_PENDING_TEXT = 100_000;

/**
 * The most HTML kept with a paste while an edit opens: what a paste reads at most (ADR-0121).
 */
export const MOST_PENDING_HTML = MAX_PASTED_HTML;

/**
 * The keys with no character the field answers, which are kept and sent to it as presses.
 */
const FIELD_KEYS: ReadonlySet<string> = new Set([
  "Enter",
  "Backspace",
  "Delete",
  "Tab",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
]);

/**
 * What a paste carried: its plain text and its HTML, each empty when the clipboard held none.
 */
export interface PastedClipboard {
  readonly plain: string;
  readonly html: string;
}

/**
 * One kept key: text to type, a press to send, or a paste to make.
 */
type PendingKey =
  | { readonly text: string }
  | { readonly press: PressedKey }
  | { readonly paste: PastedClipboard };

/**
 * Whether a key types its character: one character, with no Ctrl, Cmd or Alt held.
 */
function typesText(press: PressedKey): boolean {
  return [...press.key].length === 1 && !press.ctrlKey && !press.metaKey && !press.altKey;
}

/**
 * Whether a key is one the field answers: a key with a character, a field key, or a chord of a
 * character with Ctrl or Cmd. Escape, the function keys and a modifier alone are not.
 */
export function keptKey(press: PressedKey): boolean {
  if (typeof press.key !== "string" || press.key === "") return false;
  if (typesText(press)) return true;
  if (FIELD_KEYS.has(press.key)) return true;
  return [...press.key].length === 1 && (press.ctrlKey || press.metaKey);
}

/**
 * The keys pressed while an edit opens, in order.
 */
export class PendingKeys {
  readonly #keys: PendingKey[] = [];
  #count = 0;

  /**
   * Keeps a key; false when it is no key the field answers or the list is full.
   */
  add(press: PressedKey): boolean {
    if (!keptKey(press) || this.#count >= MOST_PENDING_KEYS) return false;
    // Read field by field: a browser's key event holds its fields on its prototype.
    const { key, ctrlKey, metaKey, altKey, shiftKey } = press;
    this.#push(
      typesText(press) ? { text: key } : { press: { key, ctrlKey, metaKey, altKey, shiftKey } },
    );
    return true;
  }

  /**
   * Keeps text the browser inserted by itself before the field took the keyboard (a paste, a
   * dictation or an assistive tool's text, which arrive as input events and not as keys), in order
   * with the keys: a Ctrl+End pressed first is played first, so the text lands at the end it asked
   * for. False for no text, text past MOST_PENDING_TEXT, or a full list.
   */
  addText(text: string): boolean {
    if (typeof text !== "string" || text === "" || text.length > MOST_PENDING_TEXT) return false;
    if (this.#count >= MOST_PENDING_KEYS) return false;
    this.#push({ text });
    return true;
  }

  /**
   * Keeps a paste made on a block that waits selected (a sticky just placed), to make it in the
   * field once its caret is in place, in order with the keys: the field reads it as it reads any
   * paste, so its marks, lines and limits apply. False for a clipboard with no text, text past
   * MOST_PENDING_TEXT, HTML past MOST_PENDING_HTML, or a full list.
   */
  addPaste(clipboard: PastedClipboard): boolean {
    const { plain, html } = clipboard;
    if (typeof plain !== "string" || typeof html !== "string") return false;
    if (plain === "" || plain.length > MOST_PENDING_TEXT || html.length > MOST_PENDING_HTML) {
      return false;
    }
    if (this.#count >= MOST_PENDING_KEYS) return false;
    this.#count++;
    this.#keys.push({ paste: { plain, html } });
    return true;
  }

  /**
   * The text kept before the first press, taken off the list: what a key typed on a selected
   * block opens with, after the key itself.
   */
  takeLeadingText(): string {
    const first = this.#keys[0];
    if (first === undefined || !("text" in first)) return "";
    this.#keys.shift();
    return first.text;
  }

  /**
   * Types and sends every kept key into `view`, in order, and empties the list.
   */
  playInto(view: FieldView): void {
    const keys = this.#keys.splice(0);
    this.#count = 0;
    for (const key of keys) {
      if ("text" in key) {
        view.dispatch(view.state.replaceSelection(key.text), { userEvent: "input.type" });
      } else if ("paste" in key) {
        sendPaste(view, key.paste);
      } else {
        sendPress(view, key.press);
      }
    }
  }

  #push(key: PendingKey): void {
    this.#count++;
    const last = this.#keys.at(-1);
    // Text typed in a row is kept as one run, so it goes in as one change.
    if (last !== undefined && "text" in last && "text" in key) {
      this.#keys[this.#keys.length - 1] = { text: last.text + key.text };
      return;
    }
    this.#keys.push(key);
  }
}

/**
 * Sends a press to the field's editor as the key it was, so the field's own keymap runs it (Enter
 * a new line, Ctrl+A everything selected). A page with no keyboard events, or a field with no
 * editor element, takes nothing.
 */
function sendPress(view: FieldView, press: PressedKey): void {
  const target = view.contentDOM;
  if (target === undefined || typeof globalThis.KeyboardEvent !== "function") return;
  target.dispatchEvent(
    new globalThis.KeyboardEvent("keydown", { ...press, bubbles: true, cancelable: true }),
  );
}

/**
 * Makes a paste in the field's editor as the page's paste event would, so the field's own paste
 * rules read it (marks and lines from HTML, a one line field's joining and cutting, its limits,
 * one step of its undo). Where the page has no clipboard events, or the editor leaves the event
 * unhandled, the plain text is typed in as one change instead.
 */
function sendPaste(view: FieldView, paste: PastedClipboard): void {
  const target = view.contentDOM;
  const { ClipboardEvent: PasteEvent, DataTransfer: Transfer } = globalThis;
  if (target !== undefined && typeof PasteEvent === "function" && typeof Transfer === "function") {
    const transfer = new Transfer();
    transfer.setData("text/plain", paste.plain);
    if (paste.html !== "") transfer.setData("text/html", paste.html);
    const event = new PasteEvent("paste", {
      clipboardData: transfer,
      bubbles: true,
      cancelable: true,
    });
    // The field's handler takes the paste and prevents its default: dispatching answers false.
    if (!target.dispatchEvent(event)) return;
  }
  view.dispatch(view.state.replaceSelection(paste.plain), { userEvent: "input.paste" });
}

/**
 * The plain text an input event is about to insert (a typed run, a paste, replacement text), or
 * null for any other input: a composition, a deletion, a format, an event with no text. A paste
 * reads its text from the clipboard data the event carries.
 */
export function insertedText(event: Event): string | null {
  // Read by field, since an input event holds its fields on its prototype and a page may not have
  // the InputEvent class.
  const type: unknown = Reflect.get(event, "inputType");
  if (Reflect.get(event, "isComposing") === true) return null;
  if (type === "insertText" || type === "insertReplacementText") {
    const data: unknown = Reflect.get(event, "data");
    return typeof data === "string" ? data : null;
  }
  if (type === "insertFromPaste") {
    const transfer: unknown = Reflect.get(event, "dataTransfer");
    const read = transfer !== null && typeof transfer === "object"
      ? Reflect.get(transfer, "getData")
      : undefined;
    const text: unknown = typeof read === "function"
      ? Reflect.apply(read, transfer, ["text/plain"])
      : null;
    return typeof text === "string" ? text : null;
  }
  return null;
}

/**
 * The part of an edit's link that keeps what is typed before its caret is in place.
 */
export interface KeyKeeper {
  buffer(press: PressedKey): boolean;
  bufferText(text: string): boolean;
}

/**
 * Keeps every key pressed before an edit's caret is in place (the field mounts on the next frame),
 * Enter and Ctrl+A alike, and the text the browser inserts itself (a paste, a dictation), in order
 * with them, for `link` to play in once it is: none lost or reordered (#1862). The text must not
 * land at the start of the field while a Ctrl+End waits to move the caret to its end. Answers how
 * to stop listening.
 */
export function keepKeysFor(link: KeyKeeper): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing || foreignEvent(event) || !keptKey(event)) return;
    if (!link.buffer(event)) return void removeEventListener("keydown", onKey, true);
    event.preventDefault();
    event.stopPropagation();
  };
  const onText = (event: Event) => {
    const text = insertedText(event);
    if (text === null || foreignEvent(event) || !link.bufferText(text)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  addEventListener("keydown", onKey, true);
  addEventListener("beforeinput", onText, true);
  return () => {
    removeEventListener("keydown", onKey, true);
    removeEventListener("beforeinput", onText, true);
  };
}
