/**
 * @module
 * A short message that follows a person's cursor (#985, ADR-0238). It travels in presence, never
 * in the board, so nothing is stored and a connection that closes takes its message with it. The
 * sender keeps it in its presence for `CHAT_SHOW_MS` and then sends presence without it; each
 * watcher also stops showing a message after that long, so a writer that never clears one cannot
 * keep it on every screen. This module holds the limits and the one function that makes typed
 * text safe to send and to show.
 */
import { cutToUnits, isHiddenCharacter } from "./hiddenCharacters.ts";

/**
 * The longest cursor message, in UTF-16 units: one short line, as a speech bubble holds.
 */
export const MAX_CHAT = 80;

/**
 * How long a message is shown, in milliseconds, for the sender and for every watcher. The last
 * quarter of it is the fade.
 */
export const CHAT_SHOW_MS = 5_000;

/**
 * The fewest milliseconds between two messages from one person. A send sooner than this is
 * refused by name, so a held key or a script cannot flood the channel.
 */
export const CHAT_GAP_MS = 1_000;

/**
 * Typed text as a cursor message: every hidden character (control characters, zero-width
 * characters, direction overrides, tag characters) taken out, runs of spaces made one, the ends
 * trimmed, and the whole cut to `MAX_CHAT` units without splitting a character. Empty when
 * nothing visible is left. Cleaning twice changes nothing.
 */
export function chatTextOf(typed: string): string {
  const shown = Array.from(typed)
    .filter((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0))
    .join("")
    .replace(/ {2,}/g, " ")
    .trim();
  return cutToUnits(shown, MAX_CHAT).trimEnd();
}

/**
 * Whether `value` is a cursor message exactly as `chatTextOf` leaves it: something visible, within
 * the limit, nothing hidden. The server refuses a presence whose message is not.
 */
export function isShownChat(value: string): boolean {
  return value.length > 0 && value.length <= MAX_CHAT && chatTextOf(value) === value;
}
