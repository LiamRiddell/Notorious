/**
 * @module
 * Keeping a line of words inside its box (#3025, #1838): the canvas draws a card's one line (an
 * image placeholder's words, a link card's title at the middle level) at one place from the box's
 * top left corner and does not cut it to the box, so a long one drew out past the card beside it.
 * `fitLineToWidth` cuts the line to the room the box leaves inside its padding,
 * with an ellipsis, and drops it where fewer than two characters fit, so nothing is drawn outside
 * the box at any size, close up or as a tile. Each character is held to a width at or above what
 * the sans typeface draws it at (narrow letters and marks, ordinary letters and digits, capitals
 * and the widest letters, and the full width of a Chinese, Japanese or Korean character or an
 * emoji), so the cut is a little early and never late.
 *
 * ```mermaid
 * flowchart LR
 *   LINE["The line"] --> ROOM{"Room inside the padding?"}
 *   ROOM -->|"fewer than two characters"| NONE["No line drawn"]
 *   ROOM -->|"the line fits"| WHOLE["The whole line"]
 *   ROOM -->|"more than fits"| CUT["Cut at the room, with an ellipsis"]
 * ```
 */

/**
 * The most characters read of a line: past this a long alt text is cut by its first characters, so
 * a hostile one costs no more to fit than an ordinary one.
 */
const MAX_FITTED_CHARACTERS = 4_096;

/**
 * Characters narrower than an ordinary letter: a space, a mark and the thin letters.
 */
const NARROW = new Set([..." .,:;!|'`ijl\u2019\u2018\u00B7"]);

/**
 * Letters wider than a capital.
 */
const WIDEST = new Set([..."mwMWQ@%&"]);

/**
 * How wide the sans typeface draws character `code`, as a share of its size, held at or above its
 * real width: a narrow mark, an ordinary letter or digit, a capital, one of the widest letters, a
 * full width character or an emoji.
 */
export function characterWidth(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  if (code >= 0x1100 && (code < 0x1200 || code >= 0x2e80)) return 1.1;
  if (NARROW.has(character)) return 0.32;
  if (WIDEST.has(character)) return 0.95;
  return /\p{Lu}/u.test(character) ? 0.72 : 0.6;
}

/**
 * The line cut to a box `width` wide (board units) with `padding` on each side, in type of `size`:
 * the whole line when it fits, the line cut at the room with an ellipsis (never in the middle of a
 * character made of two code units), and the empty string when fewer than two characters fit, for
 * a width that is no number, a size that is none and a line that is empty.
 */
export function fitLineToWidth(
  words: string,
  width: number,
  padding: number,
  size: number,
): string {
  const room = width - padding * 2;
  if (!(room > 0) || !(size > 0) || !Number.isFinite(room) || !Number.isFinite(size)) return "";
  // Characters, not code units, so an emoji is one and is never split; read only so many.
  const characters = [...words.slice(0, MAX_FITTED_CHARACTERS * 2)].slice(0, MAX_FITTED_CHARACTERS);
  const ellipsis = characterWidth("\u2026") * size;
  let used = 0;
  let kept = 0;
  let cutAt = 0;
  for (const character of characters) {
    used += characterWidth(character) * size;
    if (used > room) {
      return kept < 2 ? "" : `${characters.slice(0, cutAt).join("").trimEnd()}\u2026`;
    }
    kept += 1;
    // Where a cut leaves room for the ellipsis after it.
    if (used + ellipsis <= room) cutAt = kept;
  }
  return characters.join("");
}
