/**
 * @module
 * List helpers every package shares: where a value belongs in a sorted list. Snapping and spacing
 * guides search their lines on every frame of a drag and the search index its words on every
 * query, so each helper takes one kind of list only (numbers in a `Float64Array`, or words), and
 * the engine keeps each monomorphic.
 */

/**
 * The first index in a sorted `Float64Array` whose value is not below `target`: where `target`
 * would go to keep the list sorted, before any equal values.
 *
 * NaN is below nothing and nothing is below it, so a NaN target answers 0 and a NaN in the list
 * counts as not below the target; a list with NaN in it is not sorted, and its answer is only
 * somewhere a binary search stopped.
 *
 * @param values Numbers sorted from smallest to largest.
 * @param target The number to place.
 * @returns From 0 to the length of the list.
 */
export function lowerBoundOfNumbers(values: Float64Array, target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((values[middle] ?? Number.POSITIVE_INFINITY) < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The first index in a sorted list of words, from `from` on, whose word is not below `word` in
 * the order `<` gives strings (UTF-16 code units, so upper case before lower case and every
 * look-alike letter in its own place).
 *
 * @param words Words sorted by `<`.
 * @param word The word to place.
 * @param from Where to start looking; held from 0 to the length of the list.
 * @returns From `from` to the length of the list.
 */
export function lowerBoundOfWords(words: readonly string[], word: string, from = 0): number {
  let low = from > 0 ? Math.min(Math.floor(from), words.length) : 0;
  let high = words.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((words[middle] ?? "") < word) low = middle + 1;
    else high = middle;
  }
  return low;
}
