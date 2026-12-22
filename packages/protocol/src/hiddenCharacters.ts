/**
 * @module
 * The characters a name or note shown to people must not hold, checked in one place for every
 * package that shows writer-supplied text: the collaboration server's hello reader, the MCP
 * gateway's writer names, the timeline's commit authors and notes, the vault tree's and the
 * thread index's names, tag and layer names, link addresses, the words a note's editor offers,
 * the window title, and the text of a thread's messages, which agents read (ADR-0056).
 */

/**
 * The ranges of hidden characters, first and last code point of each, inclusive. Each one is a
 * character a person cannot see that can still change what text says or how it reads.
 */
const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  // Control characters: C0, delete and C1 (U+0085, next line, among them).
  [0x00, 0x1f],
  [0x7f, 0x9f],
  // The soft hyphen, shown only where a line wraps, and the Arabic letter mark, a direction mark.
  [0xad, 0xad],
  [0x061c, 0x061c],
  // The Mongolian vowel separator, which shows nothing outside Mongolian.
  [0x180e, 0x180e],
  // Zero-width spaces and joiners, and the left-to-right and right-to-left marks.
  [0x200b, 0x200f],
  // Direction embeddings and overrides.
  [0x202a, 0x202e],
  // The word joiner and the invisible function application, times, separator and plus.
  [0x2060, 0x2064],
  // Direction isolates.
  [0x2066, 0x2069],
  // Half of a broken character: a lone surrogate.
  [0xd800, 0xdfff],
  // The byte order mark, a zero-width no-break space within text.
  [0xfeff, 0xfeff],
  // Interlinear annotation marks, which wrap text that is meant to be read apart from the line.
  [0xfff9, 0xfffb],
  // Tag characters: an invisible copy of ASCII, which can carry a whole hidden instruction.
  [0xe0000, 0xe007f],
];

/**
 * True for a character a name or note shown to people must not hold: control characters (C0,
 * delete and C1), zero-width and other invisible formatting characters (the soft hyphen, the word
 * joiner, the invisible operators, the Mongolian vowel separator, interlinear annotation marks),
 * direction marks, embeddings, overrides and isolates (which can make a name read as something
 * else), the byte order mark, the tag characters U+E0000 to U+E007F (an invisible copy of ASCII),
 * and half of a broken character (a lone surrogate). Takes a code point, so a tag character,
 * which UTF-16 writes as two units, is checked whole; a number that is no code point at all
 * (negative, past U+10FFFF, fractional or NaN) names nothing that can be shown, so it is hidden.
 */
export function isHiddenCharacter(codePoint: number): boolean {
  // Printable ASCII, most of any text, is never hidden, so it is answered without the ranges.
  if (codePoint >= 0x20 && codePoint <= 0x7e) return false;
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return true;
  return HIDDEN_RANGES.some(([first, last]) => codePoint >= first && codePoint <= last);
}

/**
 * `text` cut to at most `limit` UTF-16 units, the count every schema's `text({ max })` limit
 * reads, without splitting a character: a cut that would fall between the two halves of a
 * surrogate pair (an emoji, or a letter outside the Basic Multilingual Plane) leaves the whole
 * character out. A limit below one, or one that is not a number, keeps nothing.
 */
export function cutToUnits(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, Math.max(0, limit));
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * `text` with every hidden character taken out and the ends trimmed, cut to at most `limit`
 * UTF-16 units without splitting a character (#842), and trimmed again, so cleaning twice
 * changes nothing. The limit counts units, as the schemas a cleaned name is read by do, so 41
 * letters from outside the Basic Multilingual Plane are cut to 40 rather than kept as 82 units.
 */
export function withoutHiddenCharacters(text: string, limit: number): string {
  const shown = Array.from(text)
    .filter((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0))
    .join("")
    .trim();
  return cutToUnits(shown, limit).trimEnd();
}

/**
 * True for a character a message's text keeps although a name drops it: a line break, a tab,
 * and the zero-width joiners that join the parts of an emoji or a word in some scripts.
 */
function keptInMessages(codePoint: number): boolean {
  return codePoint === 0x0a || codePoint === 0x09 || codePoint === 0x200c || codePoint === 0x200d;
}

/**
 * Every line break a message's text may hold that is not `\n` itself: a carriage return with or
 * without a line feed after it, a next line (U+0085), a line separator (U+2028) and a paragraph
 * separator (U+2029). Each one becomes `\n`, so a line break of any kind reads as one.
 */
const OTHER_LINE_BREAKS = /\r\n?|[\u0085\u2028\u2029]/g;

/**
 * The text of a message posted to a thread as it is kept (ADR-0056): line breaks of any kind
 * become `\n`, every hidden character other than a line break, a tab or a joiner is taken out
 * (so a direction override cannot make the message read as something else, and tag characters
 * cannot carry an instruction an agent reads and a person never sees), the ends are trimmed, and
 * the text is cut to at most `limit` UTF-16 units without splitting a character (and trimmed
 * again, so cleaning twice changes nothing). Empty when nothing shown is left.
 */
export function messageText(text: string, limit: number): string {
  // Characters are read by code point, so a tag character (two UTF-16 units) is taken out whole.
  const shown = Array.from(text.replace(OTHER_LINE_BREAKS, "\n"))
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return keptInMessages(codePoint) || !isHiddenCharacter(codePoint);
    })
    .join("")
    .trim();
  return cutToUnits(shown, limit).trimEnd();
}
