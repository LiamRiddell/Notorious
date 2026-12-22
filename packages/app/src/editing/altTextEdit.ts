/**
 * @module
 * An image's alt text edit (#180, ADR-0124, #1327): the board's side of the alt text field, so
 * what is typed outlives the field. The field reports each change (`typed`), and the edit ends
 * with Done (Enter, Escape, a press outside), another image's field, the board closing or the
 * page going, or the image removed:
 *
 * - **Ended with changed text**, the text goes as one `board.image.alt_text`, kept until the
 *   board takes it (keptSend.ts): sent again while the board cannot be reached, with "Not saved
 *   yet" and Copy text, and on a refusal (a locked image, a lock someone holds, a read-only
 *   board) the board's words with Copy text. Opening the field again while it waits opens it
 *   with that text.
 * - **The image removed** by someone else or an agent ends the field, and typed text is offered
 *   back with Copy text.
 * - **Someone else changes the alt text** while the field is open: the field shows the board's
 *   text (`view().board`). Untouched, the field takes it; typed into, it shows theirs beside the
 *   person's, with Use theirs and Keep mine (altTextField.tsx), so nothing is overwritten unseen.
 *
 * Untouched text is never sent, so closing a field the person only looked at never writes a
 * peer's change back over.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Open: Alt text in the image's toolbar
 *   Open --> Open: typed, or the board's text changed (shown in the field)
 *   Open --> Kept: Done, another image, close, the page going (changed text)
 *   Open --> [*]: the image removed (typed text offered back)
 *   Kept --> [*]: taken, or refused (text offered back)
 * ```
 */
import { failure } from "../boardMessage.ts";
import { MAX_ALT_TEXT } from "@notorious/model/blocks";
import type { CommandCall } from "../edits.ts";
import { translate } from "../language.ts";
import { KeptSend, type KeptSendHost, KeptSends, type KeptSendWords } from "./keptSend.ts";

/**
 * What the open field shows: its image, the alt text on the board now, and the text it opened
 * with (the board's, or text from an earlier edit the board has not taken yet).
 */
export interface AltTextView {
  readonly block: string;
  readonly board: string;
  readonly draft: string;
}

/**
 * What the alt text edit needs from the board.
 */
export interface AltTextHost extends KeptSendHost {
  /**
   * An image's alt text on the board now, or undefined when there is no such image.
   */
  text(block: string): string | undefined;
  /**
   * Shows the field for `block`, or with null closes it.
   */
  show(block: string | null): void;
}

/**
 * Why an alt text edit ended.
 */
export type AltTextLeave = "done" | "switch" | "close" | "removed";

/**
 * What an alt text's kept send says: not saved yet, saved, and refused for a reason.
 */
export function altTextWords(): KeptSendWords {
  return {
    waiting: translate("edit.altTextNotSavedYet"),
    saved: translate("edit.altTextSaved"),
    refused: (reason) => translate("edit.altTextRefused", { reason }),
    copy: translate("edit.copyText"),
  };
}

/**
 * The message for an image removed while its alt text was typed.
 */
export function altTextImageGone(): string {
  return translate("edit.altTextImageGone");
}

/**
 * The open field: its image, what the person typed (null until they type), and whether it opened
 * with text an earlier change still held, which may yet land, so whatever it ends with is sent.
 */
interface Open {
  readonly block: string;
  typed: string | null;
  readonly fromKept: boolean;
}

/**
 * The one alt text edit of a board, at most one open at a time.
 */
export class AltTextEdit {
  readonly #host: AltTextHost;
  readonly #kept = new KeptSends();
  readonly #listeners = new Set<() => void>();
  #open: Open | null = null;
  #view: AltTextView | null = null;

  constructor(host: AltTextHost) {
    this.#host = host;
  }

  /**
   * What the open field shows, or null with none open. The same object until it changes, so a
   * screen can read it as an outside store.
   */
  readonly view = (): AltTextView | null => this.#view;

  /**
   * Hears every change to `view`; answers how to stop.
   */
  readonly subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Opens `block`'s field, ending any other; false for no such image.
   */
  open(block: string): boolean {
    this.leave("switch");
    const board = this.#host.text(block);
    if (board === undefined) return false;
    // Text an earlier edit left that the board has not taken yet is the person's latest.
    const kept = this.#kept.take(block);
    this.#open = { block, typed: kept, fromKept: kept !== null };
    this.#publish({ block, board, draft: kept ?? board });
    this.#host.show(block);
    return true;
  }

  /**
   * The person typed: the field holds `text` now.
   */
  typed(text: string): void {
    if (this.#open !== null) this.#open.typed = text.slice(0, MAX_ALT_TEXT);
  }

  /**
   * The field closed with `text`: Done, Enter, Escape or a press outside. Text as the field
   * opened, never typed into, is the board's and is not sent.
   */
  done(text: string): void {
    const open = this.#open;
    if (open === null) return;
    if (open.typed !== null || text !== this.#view?.draft) open.typed = text.slice(0, MAX_ALT_TEXT);
    this.leave("done");
  }

  /**
   * Ends the open edit, sending typed text that is not the board's, or offering it back when
   * the image is gone.
   */
  leave(reason: AltTextLeave): void {
    const open = this.#open;
    if (open === null) return;
    this.#open = null;
    this.#publish(null);
    // Another image's field opens right after; every other end closes the field.
    if (reason !== "switch") this.#host.show(null);
    const text = open.typed;
    if (text === null) return;
    const board = this.#host.text(open.block);
    if (board === undefined) {
      if (text.trim() !== "") {
        this.#host.say(failure(altTextImageGone()), {
          label: translate("edit.copyText"),
          run: () => this.#host.copy(text),
        });
      }
      return;
    }
    if (text === board && !open.fromKept) return;
    const calls: CommandCall[] = [
      { command: "board.image.alt_text", input: { id: open.block, text } },
    ];
    this.#kept.keep(open.block, new KeptSend(this.#host, calls, text, altTextWords()));
  }

  /**
   * A change arrived, so the board can be reached: kept alt text goes now, a field whose image
   * is gone ends, and one whose alt text someone else changed shows it.
   */
  patched(): void {
    this.#kept.retryNow();
    const open = this.#open;
    const view = this.#view;
    if (open === null || view === null) return;
    const board = this.#host.text(open.block);
    if (board === undefined) this.leave("removed");
    else if (board !== view.board) this.#publish({ ...view, board });
  }

  /**
   * Resolves once every alt text an edit ended with is taken, refused or taken back.
   */
  async settled(): Promise<void> {
    await this.#kept.settled();
  }

  #publish(view: AltTextView | null): void {
    this.#view = view;
    for (const listener of [...this.#listeners]) listener();
  }
}
