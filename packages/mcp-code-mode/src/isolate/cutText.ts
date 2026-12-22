/**
 * @module
 * Cutting text to a length without cutting a character in half. A string is a sequence of UTF-16
 * units, and a character outside the first 65,536 (an emoji, most of the letters of some scripts) is
 * two of them, a high half and a low half. `text.slice(0, max)` that ends between the two leaves a
 * lone half, which no text can carry: written as UTF-8 it becomes a replacement character, and a
 * schema that checks well-formed text refuses it. Every cut of text a script wrote (its output, its
 * error's name and message) goes through `cutText`, so the cut falls before a pair, never inside it.
 */

/**
 * Whether `unit` is the high (first) half of a surrogate pair.
 */
function isHighHalf(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff;
}

/**
 * Whether `unit` is the low (second) half of a surrogate pair.
 */
function isLowHalf(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff;
}

/**
 * The first `max` UTF-16 units of `text`, or one fewer when the `max`th would be the first half of
 * a pair whose second half is cut off. A lone half that the text already holds is kept as it is: the
 * script wrote it, and cutting does not make it worse. A `max` below one answers the empty string.
 */
export function cutText(text: string, max: number): string {
  const limit = Math.floor(max);
  if (!(limit > 0)) return "";
  if (text.length <= limit) return text;
  const last = text.charCodeAt(limit - 1);
  const next = text.charCodeAt(limit);
  return isHighHalf(last) && isLowHalf(next) ? text.slice(0, limit - 1) : text.slice(0, limit);
}
