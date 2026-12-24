/**
 * @module
 * What a board message says and how it should sound. A message that reports something that
 * worked ("Sticky note added") is plain text and is drawn in the neutral tone, which a screen
 * reader announces politely. A message that says something was refused or could not be done is
 * made with `failure`, is drawn in the danger tone with its alert icon, and is announced at once.
 * The kind travels with the message from the place that sends it, so nothing guesses it from the
 * words.
 */
import { shortenHome } from "@notorious/validation/errors";

/**
 * A message that says something was refused or could not be done.
 */
export interface Failure {
  readonly failure: string;
  /**
   * The words alone, so a failure joined into other text reads as its words.
   */
  toString(): string;
}

/**
 * What the board is told to say: plain text for what worked, a `Failure` for what did not.
 */
export type BoardMessage = string | Failure;

/**
 * How a message is drawn: `neutral` for what worked, `danger` for what failed.
 */
export type MessageTone = "neutral" | "danger";

/**
 * Marks `text` as a failure: a refusal, or something that could not be done.
 *
 * A path under the person's home folder is written with `~`, as the log does, so no message
 * names the account.
 *
 * @param text The plain words for the person.
 */
export function failure(text: string): Failure {
  const words = shortenHome(text);
  return { failure: words, toString: () => words };
}

/**
 * The words of a message.
 */
export function messageText(message: BoardMessage): string {
  return typeof message === "string" ? message : message.failure;
}

/**
 * The tone a message is drawn in: danger for a `Failure`, neutral for plain text.
 */
export function messageTone(message: BoardMessage): MessageTone {
  return typeof message === "string" ? "neutral" : "danger";
}

/**
 * The quotation marks that open a quote, each with the mark that closes it.
 */
const QUOTES: ReadonlyMap<string, string> = new Map([
  ['"', '"'],
  ["\u201c", "\u201d"],
  ["\u00ab", "\u00bb"],
]);

/**
 * Where the first sentence of `text` ends: the index of the first ". " that is not inside
 * quotation marks, so a name a person typed ("Q1. Plan") is never cut in two; -1 for none. A quote
 * that never closes holds the rest of the text.
 */
function firstStop(text: string): number {
  let closing: string | null = null;
  for (let index = 0; index < text.length; index++) {
    const mark = text.charAt(index);
    if (closing !== null) {
      if (mark === closing) closing = null;
    } else if (QUOTES.has(mark)) closing = QUOTES.get(mark) ?? null;
    else if (mark === "." && text.charAt(index + 1) === " ") return index;
  }
  return -1;
}

/**
 * A message cut for a toast: its first sentence as the title, and what follows as the description,
 * which the toast clamps at three lines where the title clamps at two, so a hint that says what to
 * do is not cut off (#4002). A message of one sentence is all title, and a stop inside quotation
 * marks is part of a name, not the end of a sentence.
 */
export function toastParts(text: string): { title: string; description: string | null } {
  const cut = firstStop(text);
  const rest = cut < 0 ? "" : text.slice(cut + 2).trim();
  if (cut < 1 || rest === "") return { title: text, description: null };
  return { title: text.slice(0, cut + 1), description: rest };
}
