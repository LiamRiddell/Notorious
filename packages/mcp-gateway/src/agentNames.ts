/**
 * @module
 * The names an agent works under (#1441, ADR-0337): the built-in agent's mark, the claim of an
 * outside agent to be it taken off, and a name a person can read beside a cursor.
 */
import { MAX_NAME, withoutHiddenCharacters } from "@notorious/protocol";

/**
 * What the built-in agent's name ends with, beside the model's name (#1441, ADR-0337).
 */
export const BUILT_IN_MARK = "(built-in agent)";

/**
 * A name as it is compared for the mark: look-alike characters folded to the ones they imitate,
 * lowercase, and every run of spaces one space.
 */
function folded(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Whether a name claims to be the built-in agent's, written plainly or with look-alike
 * characters.
 */
export function claimsBuiltIn(name: string): boolean {
  return folded(name).endsWith(BUILT_IN_MARK);
}

/**
 * The name an outside agent works under: its own, with a claim to be the built-in agent taken
 * off, and "Agent" when nothing else is left.
 */
export function outsideName(name: string): string {
  if (!claimsBuiltIn(name)) return name;
  const plain = folded(name);
  return writerName(plain.slice(0, plain.length - BUILT_IN_MARK.length));
}

/**
 * A name a person can read beside a cursor: no control or direction characters, not too long.
 */
export function writerName(...candidates: readonly unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    // Only the start of a long name is read, so a hostile client cannot make this slow.
    const clean = withoutHiddenCharacters(candidate.slice(0, 4 * MAX_NAME), MAX_NAME);
    if (clean !== "") return clean;
  }
  return "Agent";
}
