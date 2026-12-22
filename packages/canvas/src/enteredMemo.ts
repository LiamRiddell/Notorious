/**
 * @module
 * Keeps the group a selection has entered while the selection and the board stay as they were
 * (#3212): a pointer move asks it more than once, and a selection of 10,000 blocks in no group
 * is walked whole to find that out.
 */

/**
 * The last answer, with what it was worked out for.
 */
export class EnteredMemo {
  #kept: { selection: readonly string[]; version: number; group: string | null } | null = null;
  #worked = 0;

  /**
   * How many times the answer was worked out, for tests.
   */
  get worked(): number {
    return this.#worked;
  }

  /**
   * The group `selection` has entered at `version` (`sharedGroup`): the answer kept when both are
   * the ones it was worked out for (the same array, not an equal one), else worked out and kept.
   */
  read(
    selection: readonly string[],
    version: number,
    parentOf: (id: string) => string | null,
    gathers: (id: string) => boolean,
  ): string | null {
    const kept = this.#kept;
    if (kept !== null && kept.selection === selection && kept.version === version) {
      return kept.group;
    }
    this.#worked++;
    const group = sharedGroup(selection, parentOf, gathers);
    this.#kept = { selection, version, group };
    return group;
  }
}

/**
 * The group every block of `selection` sits directly in, or null when they sit in different
 * places, in no group, in a frame that does not gather, or nothing is selected (#189, ADR-0133).
 */
export function sharedGroup(
  selection: readonly string[],
  parentOf: (id: string) => string | null,
  gathers: (id: string) => boolean,
): string | null {
  let shared: string | null | undefined;
  for (const id of selection) {
    const parent = parentOf(id);
    if (shared === undefined) shared = parent;
    else if (parent !== shared) return null;
  }
  if (shared === undefined || shared === null) return null;
  return gathers(shared) ? shared : null;
}
