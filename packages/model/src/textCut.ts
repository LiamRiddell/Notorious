/**
 * @module
 * Cutting stored text to a limit without breaking a character, for reads that meet text a hostile
 * document stored past what any write keeps.
 */

/**
 * `text` cut to at most `limit` UTF-16 units, never between the two halves of a character.
 */
export function cutWhole(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const last = cut.charCodeAt(cut.length - 1);
  // A high surrogate at the end has lost its pair, so it goes too.
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}
