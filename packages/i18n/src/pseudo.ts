/**
 * @module
 * Pseudo-localization (ADR-0272): English made to look foreign so a story shows clipping,
 * truncation and mirroring without a translator. `accent` swaps letters for accented ones and
 * lengthens the text by about a third; a message's arguments and syntax are never touched.
 */

/**
 * The letters that are swapped, and the accented letter at the same place in `ACCENTED`.
 */
const PLAIN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const ACCENTED = "áƃçðéƒĝĥîĵķļḿ" +
  "ñöþǫŕšţûṽŵẋýž" +
  "ÅƁÇÐÉƑĜĤÎĴĶĻḾ" +
  "ÑÖÞǪŔŠŢÛṼŴẊÝŽ";

const VOWELS = "aeiouAEIOU";

/**
 * One piece of a message's own text, accented. Every vowel is doubled to make the text about a
 * third longer (longer is the usual way a translation breaks a layout).
 */
export function accent(text: string): string {
  let out = "";
  for (const char of text) {
    const at = PLAIN.indexOf(char);
    const swapped = at === -1 ? char : ACCENTED.charAt(at);
    out += VOWELS.includes(char) ? swapped + swapped : swapped;
  }
  return out;
}
