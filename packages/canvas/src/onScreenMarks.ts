/**
 * @module
 * The marked blocks on screen (#1313): the blocks a board-wide set marks (locked in place,
 * folded, reacted to) that are also among the blocks on screen, for the overlay's badges and
 * pills. Whichever of the two sets is smaller is walked and the other is asked, as the names
 * above a selection are found, so a board of 10,000 locked blocks zoomed in on a few walks
 * those few, and a board with a few locked blocks zoomed out walks only those.
 *
 * ```mermaid
 * flowchart LR
 *   MARKED["Marked blocks"] --> SMALLER{"Which set is smaller?"}
 *   VISIBLE["Blocks on screen"] --> SMALLER
 *   SMALLER -->|"walk it"| WALKED["Each id of the smaller set"]
 *   WALKED -->|"in the other set"| TAKE["take(id)"]
 *   TAKE -->|"something, under the cap"| TAKEN["Badges"]
 * ```
 */

/**
 * The marks a frame draws for the blocks in both `marked` and `visible`: `take` is asked for
 * each such block and gives its mark, or undefined for a block that carries none (too small on
 * screen, say). The smaller set is walked and the other asked, the marked set when both are the
 * same size, and the walk stops at `most` marks, rounded down; a cap that is no number above 0
 * takes nothing. The marks come in the walked set's order.
 */
export function takeOnScreen<Mark>(
  marked: ReadonlySet<string>,
  visible: ReadonlySet<string>,
  most: number,
  take: (id: string) => Mark | undefined,
): Mark[] {
  const taken: Mark[] = [];
  const limit = Math.floor(most);
  if (!(limit > 0) || marked.size === 0 || visible.size === 0) return taken;
  const markedFewer = marked.size <= visible.size;
  const walked = markedFewer ? marked : visible;
  const asked = markedFewer ? visible : marked;
  for (const id of walked) {
    if (!asked.has(id)) continue;
    const mark = take(id);
    if (mark === undefined) continue;
    taken.push(mark);
    if (taken.length >= limit) break;
  }
  return taken;
}
