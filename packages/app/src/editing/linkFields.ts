/**
 * @module
 * The link field of an open edit (#170, ADR-0121): Ctrl+K opens it under the run it works on,
 * filled with the link's address, or with the clipboard's when it holds a web address and the run
 * has none. Enter sets the address the link rule reads from what was typed, or takes the link away
 * when the field is empty; an address the rule refuses stays in the field with the reason under
 * it. Escape, a press away and the edit ending close it with nothing changed.
 */
import { readLink } from "@notorious/protocol";
import { fallbackWhenExpected, ignoreExpected } from "@notorious/validation/errors";
import type { LinkAnchor } from "./linkEditing.ts";

/**
 * The link field on screen.
 */
export interface LinkFieldView {
  /**
   * Which opening of the field this is: a new one for each Ctrl+K.
   */
  readonly id: number;
  /**
   * Where the run it works on is drawn on the page; the field opens under it.
   */
  readonly anchor: LinkAnchor;
  /**
   * The address of the link over the run now, or null.
   */
  readonly value: string | null;
  /**
   * A web address the clipboard held when the field opened on a run with no link, offered in the
   * field; null until it is read, or when it holds none.
   */
  readonly offered: string | null;
  /**
   * Why the address entered last was refused, or null.
   */
  readonly refusal: string | null;
}

/**
 * The open edit's part a link field talks to (`SessionLink`).
 */
export interface LinkFieldEdit {
  openLink(shown: (anchor: LinkAnchor, value: string | null) => void): boolean;
  applyLink(url: string | null): void;
  closeLink(): void;
}

/**
 * Reads the clipboard's text, or null when it cannot.
 */
export type ClipboardText = () => Promise<string | null>;

/**
 * The page's clipboard, read only when the person opens the field.
 */
export const PAGE_CLIPBOARD_TEXT: ClipboardText = async (): Promise<string | null> => {
  try {
    return await navigator.clipboard.readText();
  } catch (error) {
    // A page that may not read the clipboard (a DOMException), or has none (a TypeError), fills
    // nothing in.
    ignoreExpected(error, DOMException, TypeError);
    return null;
  }
};

/**
 * The link field of a board's edits, for `useSyncExternalStore`.
 */
export class LinkFields {
  readonly #edit: () => LinkFieldEdit | null;
  readonly #clipboard: ClipboardText;
  readonly #listeners = new Set<() => void>();
  #shown: LinkFieldView | null = null;
  #on: LinkFieldEdit | null = null;
  #opened = 0;

  constructor(edit: () => LinkFieldEdit | null, clipboard: ClipboardText = PAGE_CLIPBOARD_TEXT) {
    this.#edit = edit;
    this.#clipboard = clipboard;
  }

  current = (): LinkFieldView | null => this.#shown;

  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #show(shown: LinkFieldView | null): void {
    this.#shown = shown;
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * Opens the field on the open edit's field that has the keyboard (Ctrl+K). False when no edit
   * is open or its field takes no links; the key then does nothing.
   */
  open(): boolean {
    const edit = this.#edit();
    if (edit === null) return false;
    return edit.openLink((anchor, value) => {
      if (this.#edit() !== edit) return;
      this.#on = edit;
      this.#opened += 1;
      this.#show({ id: this.#opened, anchor, value, offered: null, refusal: null });
      if (value === null) void this.#offerClipboard(edit);
    });
  }

  /**
   * Offers the clipboard's address in a field opened on a run with no link.
   */
  async #offerClipboard(edit: LinkFieldEdit): Promise<void> {
    // A clipboard the page may not read offers nothing.
    const pasted = this.#clipboard().catch((error) =>
      fallbackWhenExpected(error, null, DOMException, TypeError)
    );
    const text = (await pasted)?.trim() ?? "";
    const shown = this.#shown;
    if (text === "" || shown === null || this.#on !== edit || /\s/.test(text)) return;
    const read = readLink(text);
    if (read.ok) this.#show({ ...shown, offered: read.url });
  }

  /**
   * Enter in the field: the link set to the address read from `typed`, or taken away when it is
   * empty; refused with the reason, the field staying open, when the rule refuses it.
   */
  apply(typed: string): void {
    const edit = this.#on;
    if (edit === null || this.#shown === null) return;
    const text = typed.trim();
    if (text === "") {
      this.#close(() => edit.applyLink(null));
      return;
    }
    const read = readLink(text);
    if (!read.ok) {
      this.#show({ ...this.#shown, refusal: read.message });
      return;
    }
    this.#close(() => edit.applyLink(read.url));
  }

  /**
   * Remove: the link over the run taken away.
   */
  remove(): void {
    const edit = this.#on;
    if (edit !== null) this.#close(() => edit.applyLink(null));
  }

  /**
   * Escape or a press away: closed with nothing changed, the keyboard back in the text.
   */
  cancel(): void {
    const edit = this.#on;
    if (edit !== null) this.#close(() => edit.closeLink());
  }

  /**
   * The edit changed: a field opened on an edit that ended closes.
   */
  follow(): void {
    if (this.#on === null || this.#edit() === this.#on) return;
    this.#on = null;
    this.#show(null);
  }

  #close(then: () => void): void {
    this.#on = null;
    this.#show(null);
    then();
  }
}
