/**
 * @module
 * The "did you mean" of Code Mode's errors (ADR-0413): the known name nearest a name that is not
 * one, by edit distance, when it is near enough to be a typo rather than another word.
 */

/**
 * The most names compared, so a type with very many fields stays fast.
 */
const MAX_CANDIDATES = 500;

/**
 * The longest name compared, in characters.
 */
const MAX_NAME = 64;

/**
 * The edit distance between two names: insertions, deletions, substitutions and swaps of two
 * neighbors, each one edit.
 */
export function editDistance(first: string, second: string): number {
  const rows = Array.from(
    { length: first.length + 1 },
    (_unused, row) =>
      Array.from(
        { length: second.length + 1 },
        (_also, column) => (row === 0 ? column : column === 0 ? row : 0),
      ),
  );
  for (let row = 1; row <= first.length; row += 1) {
    for (let column = 1; column <= second.length; column += 1) {
      const same = first[row - 1] === second[column - 1] ? 0 : 1;
      const above = rows[row - 1] ?? [];
      const here = rows[row] ?? [];
      let best = Math.min(
        (above[column] ?? 0) + 1,
        (here[column - 1] ?? 0) + 1,
        (above[column - 1] ?? 0) + same,
      );
      // Two neighbors swapped ("mvoe" for "move") count as one edit.
      const swapped = row > 1 && column > 1 && first[row - 1] === second[column - 2] &&
        first[row - 2] === second[column - 1];
      if (swapped) best = Math.min(best, (rows[row - 2]?.[column - 2] ?? 0) + 1);
      here[column] = best;
    }
  }
  return rows[first.length]?.[second.length] ?? 0;
}

/**
 * The candidate nearest `name`, or undefined when none is near: within a third of the name's
 * length, at least one edit and at most three, or one that starts the same way with a case change.
 */
export function nearestName(name: string, candidates: readonly string[]): string | undefined {
  if (name.length === 0 || name.length > MAX_NAME) return undefined;
  const most = Math.min(3, Math.max(1, Math.floor(name.length / 3)));
  let best: { readonly name: string; readonly distance: number } | undefined;
  for (const candidate of candidates.slice(0, MAX_CANDIDATES)) {
    if (candidate === name || candidate.length > MAX_NAME) continue;
    const distance = candidate.toLowerCase() === name.toLowerCase()
      ? 0
      : editDistance(name, candidate);
    if (distance <= most && (best === undefined || distance < best.distance)) {
      best = { name: candidate, distance };
    }
  }
  if (best !== undefined) return best.name;
  // No typo is near: a word models often use for a field of another name.
  return (SYNONYMS.get(name.toLowerCase()) ?? []).find((synonym) => candidates.includes(synonym));
}

/**
 * Words models often write for a field the API names otherwise, nearest first: `name` for a
 * frame's `title`, `width` for a block's `w`.
 */
// A map, not an object, so a name such as `constructor` finds nothing of an object's own.
const SYNONYMS: ReadonlyMap<string, readonly string[]> = new Map([
  ["name", ["title", "text"]],
  ["label", ["title", "text"]],
  ["caption", ["title", "text"]],
  ["heading", ["title"]],
  ["content", ["text"]],
  ["body", ["text"]],
  ["color", ["fill", "textColor"]],
  ["background", ["fill"]],
  ["width", ["w"]],
  ["height", ["h"]],
  ["left", ["x"]],
  ["top", ["y"]],
  ["type", ["kind"]],
  ["items", ["ids", "blocks"]],
  ["children", ["ids", "blocks"]],
  ["blocks", ["ids"]],
]);
