/**
 * @module
 * Lists of choices in a sentence a person reads, such as the kinds of block a refusal names:
 * "a note, a sticky or a frame". Built once from the lists they name, so a message never falls
 * behind the list it describes.
 */

/**
 * The words as one choice in a sentence: "a", "a or b", "a, b or c". An empty list is an empty
 * string.
 */
export function joinChoices(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
}

/**
 * A noun with the indefinite article English gives it by its first letter: "a note", "an
 * image". It reads the spelling only, which suits the kind names the protocol lists.
 */
export function withArticle(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`;
}
