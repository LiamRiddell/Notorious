/**
 * @module
 * What a board message says and how it should sound. A message that reports something that
 * worked ("Sticky note added") is plain text and is drawn in the neutral tone, which a screen
 * reader announces politely. A message that says something was refused or could not be done is
 * made with `failure`, is drawn in the danger tone with its alert icon, and is announced at once.
 * The kind travels with the message from the place that sends it, so nothing guesses it from the
 * words.
 */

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
 * @param text The plain words for the person.
 */
export function failure(text: string): Failure {
  return { failure: text, toString: () => text };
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
