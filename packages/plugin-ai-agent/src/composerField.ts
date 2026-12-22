/**
 * @module
 * The composer's field rules (agent chat step 5, section 5.18), as pure functions so every limit is
 * tested without a page: Enter and Shift+Enter, a paste cut to the limit without splitting a
 * character, the counter that shows past 3,600 characters and the notes the field says. The limit
 * is `MAX_AGENT_QUESTION`, the longest question the core reads; text past it is never kept.
 */
import { MAX_AGENT_QUESTION } from "@notorious/protocol";

/**
 * The longest message, in characters.
 */
export const FIELD_LIMIT: number = MAX_AGENT_QUESTION;

/**
 * Where the counter starts to show: 400 characters before the limit.
 */
export const COUNTER_FROM: number = MAX_AGENT_QUESTION - 400;

/**
 * The most lines the field grows to before it scrolls.
 */
export const FIELD_MAX_LINES = 8;

/**
 * What a key press in the field is, as far as the composer cares.
 */
export interface FieldKey {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly nativeEvent: { readonly isComposing: boolean };
}

/**
 * Whether a key press is Enter that would send: not Shift+Enter, which adds a line, and not the
 * Enter that ends an input method's composition, which does neither.
 */
export function isPlainEnter(event: FieldKey): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing;
}

/**
 * What a paste leaves in the field.
 */
export interface PasteResult {
  readonly value: string;
  /**
   * Where the caret goes, in UTF-16 units.
   */
  readonly caret: number;
  /**
   * Whether the pasted text was cut to fit.
   */
  readonly cut: boolean;
}

/**
 * Whether the unit at `index` is the first half of a surrogate pair, which a cut must not split.
 */
function splitsPair(text: string, index: number): boolean {
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

/**
 * The field after `pasted` replaces the selection from `start` to `end` of `value`: whatever fits
 * within `limit` is kept, whole characters only, and `cut` says when some did not. A selection that
 * is out of range, or reversed, is read as the nearest one that is not. Never builds a string longer
 * than `limit` plus the field, however much is pasted.
 */
export function pasteResult(
  value: string,
  start: number,
  end: number,
  pasted: string,
  limit: number = FIELD_LIMIT,
): PasteResult {
  const from = Math.min(value.length, Math.max(0, Math.min(start, end)));
  const to = Math.min(value.length, Math.max(0, Math.max(start, end)));
  const room = Math.max(0, limit - (value.length - (to - from)));
  let take = Math.min(pasted.length, room);
  if (take < pasted.length && take > 0 && splitsPair(pasted, take)) take -= 1;
  const kept = pasted.slice(0, take);
  return {
    value: value.slice(0, from) + kept + value.slice(to),
    caret: from + kept.length,
    cut: take < pasted.length,
  };
}

/**
 * The text cut to `limit` characters, whole characters only.
 */
export function cutToLimit(text: string, limit: number = FIELD_LIMIT): string {
  if (text.length <= limit) return text;
  return splitsPair(text, limit) ? text.slice(0, limit - 1) : text.slice(0, limit);
}

/**
 * What the foot of the field says about the length: the characters left once past `COUNTER_FROM`,
 * and whether the limit is reached; nothing before.
 */
export function counterFor(
  length: number,
): { readonly left: number; readonly reached: boolean } | null {
  if (length < COUNTER_FROM) return null;
  return { left: Math.max(0, FIELD_LIMIT - length), reached: length >= FIELD_LIMIT };
}
