/**
 * @module
 * When the names must be shown again. A header that shows only while its block is selected or
 * under the pointer (ADR-0455: a picture's, a group's) is left out of the names until the name
 * label layer highlights it, and a header that lost a collision (`headerNeighbors.ts`) may win it
 * once a neighbor is no longer selected or hovered. The layer already knows which blocks are
 * highlighted, so the scene only needs to know, when the highlight changes, whether a block it
 * changed is one of those: then the names are shown again, and for no other change.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Header row: atRest false"] --> LABEL["NameLabel.atRest"]
 *   LABEL --> HIDE{"highlighted?"}
 *   HIDE -->|no| LEFT["Left out of the names drawn"]
 *   HIDE -->|yes| DRAW["Drawn with its action pill"]
 *   SEL["Selection or hover changes"] --> AGAIN{"A changed block rests hidden,<br/>or lost a collision?"}
 *   AGAIN -->|yes| SHOW["The names are shown again"]
 *   AGAIN -->|no| NONE["Nothing is drawn again"]
 * ```
 */
import type { NameLabel } from "./blocks/drawing.ts";
import type { DrawnLabel } from "./drawnLabels.ts";

/**
 * Whether a header is left out: its kind says it shows only while highlighted, and its block is
 * not.
 */
export function hiddenAtRest(label: Pick<NameLabel, "atRest">, highlighted: boolean): boolean {
  return label.atRest === false && !highlighted;
}

/**
 * Whether the highlight changed for a block whose header shows only while highlighted, so the
 * names must be shown again: some id is in one set and not the other and `hidesAtRest` says its
 * header rests hidden. Walks the two sets, which hold the selection and the hover, never the
 * board.
 */
export function restingChanged(
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
  hidesAtRest: (id: string) => boolean,
): boolean {
  for (const id of before) if (!after.has(id) && hidesAtRest(id)) return true;
  for (const id of after) if (!before.has(id) && hidesAtRest(id)) return true;
  return false;
}

/**
 * What the scene remembers of the names it last showed, to say when a change of the highlight
 * needs them shown again: the blocks they were shown for, and the headers a collision changed.
 */
export class NameShowing {
  #shownFor: ReadonlySet<string> = new Set();
  #collided: ReadonlySet<string> = new Set();
  readonly #hidesAtRest: (id: string) => boolean;

  /**
   * A memory whose `hidesAtRest` says whether a block's header shows only while highlighted.
   */
  constructor(hidesAtRest: (id: string) => boolean) {
    this.#hidesAtRest = hidesAtRest;
  }

  /**
   * Notes that the names were shown for `visible`, and which of the headers `offered` the
   * collisions changed or left out in `resolved`.
   */
  remember(
    visible: ReadonlySet<string>,
    offered: readonly DrawnLabel[],
    resolved: readonly DrawnLabel[],
  ): void {
    this.#shownFor = visible;
    if (offered === resolved) {
      if (this.#collided.size > 0) this.#collided = new Set();
      return;
    }
    const kept = new Map(resolved.map((label) => [label.id, label.form]));
    this.#collided = new Set(
      offered.filter((label) => kept.get(label.id) !== label.form).map((label) => label.id),
    );
  }

  /**
   * The blocks to show the names for again after the highlight went from `before` to `after`, or
   * null when nothing it changed is a header that rests hidden or lost a collision.
   */
  again(before: ReadonlySet<string>, after: ReadonlySet<string>): ReadonlySet<string> | null {
    const lost = (id: string) => this.#collided.has(id) || this.#hidesAtRest(id);
    return restingChanged(before, after, lost) ? this.#shownFor : null;
  }
}
