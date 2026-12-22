/**
 * @module
 * The collapsed cards someone else edited since the person last looked (ADR-0166, #784): the
 * activity dot on a collapsed note's or table's header. Another person or an agent changing the
 * title or the text of a collapsed card, or the columns, rows or cells of a collapsed table (not
 * how the table is sorted, filtered or laid out), marks it (`editedWhileCollapsed`); the person
 * looking at it (selecting it), expanding it, or the card going clears it. The marks are the
 * person's own and never written: each page keeps its own, and a page opened afresh starts with
 * none.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Seen
 *   Seen --> Unseen: someone else edits it while collapsed and not selected
 *   Unseen --> Seen: selected, expanded, removed, or the board read afresh
 * ```
 */
import { sameTableContent, type TableData } from "@notorious/model/blocks";

/**
 * What the marks read of a card: its id, whether it is collapsed, its title and its text, and
 * what a table holds.
 */
export interface UnseenCard {
  readonly id: string;
  readonly collapsed: boolean;
  readonly title: string;
  readonly text: string;
  readonly table?: TableData | undefined;
}

/**
 * Whether the tables two cards hold differ in what they hold: both having one, their columns,
 * rows and cells; one having it and the other not, always.
 */
function tableEdited(was: UnseenCard, is: UnseenCard): boolean {
  if (was.table === undefined || is.table === undefined) return was.table !== is.table;
  return !sameTableContent(was.table, is.table);
}

/**
 * The cards of a change (`changed`, as they now are) that `others` names and whose title or
 * text differs from how they were (`before`) while they were collapsed: the ones someone else
 * edited while folded. A card someone else collapses, moves or restyles is not one they edited,
 * and a card new to the board was not folded before.
 */
export function editedWhileCollapsed(
  before: (id: string) => UnseenCard | undefined,
  changed: readonly UnseenCard[],
  others: readonly string[],
): string[] {
  if (others.length === 0) return [];
  const now = new Map(changed.map((card) => [card.id, card]));
  return others.filter((id) => {
    const was = before(id);
    const is = now.get(id);
    if (was === undefined || is === undefined || !was.collapsed) return false;
    return was.title !== is.title || was.text !== is.text || tableEdited(was, is);
  });
}

/**
 * The most cards marked at once: a change by someone else to more collapsed cards than this marks
 * none past it, so an agent rewriting a whole board never grows the set without end.
 */
export const MOST_UNSEEN = 10_000;

/**
 * The collapsed cards changed by someone else that the person has not looked at since.
 */
export class UnseenChanges {
  readonly #unseen = new Set<string>();

  /**
   * How many cards are marked.
   */
  get size(): number {
    return this.#unseen.size;
  }

  /**
   * Whether card `id` shows the dot.
   */
  has(id: string): boolean {
    return this.#unseen.has(id);
  }

  /**
   * Takes in a change: each card in `changed` that is open now is seen (its content is on show),
   * and each in `others`, the ones someone else edited, is marked while it is collapsed, unless
   * the person is looking at it (`looking`). Answers whether any mark came or went.
   */
  heard(
    changed: readonly { readonly id: string; readonly collapsed: boolean }[],
    others: readonly string[],
    looking: (id: string) => boolean,
  ): boolean {
    let moved = false;
    const collapsed = new Map(changed.map((card) => [card.id, card.collapsed]));
    for (const [id, folded] of collapsed) if (!folded) moved = this.#unseen.delete(id) || moved;
    for (const id of others) {
      if (collapsed.get(id) !== true || looking(id) || this.#unseen.has(id)) continue;
      if (this.#unseen.size >= MOST_UNSEEN) break;
      this.#unseen.add(id);
      moved = true;
    }
    return moved;
  }

  /**
   * The person looked at `ids` (selected them): their marks go. Answers whether any went.
   */
  looked(ids: Iterable<string>): boolean {
    let moved = false;
    for (const id of ids) moved = this.#unseen.delete(id) || moved;
    return moved;
  }

  /**
   * Every mark goes: the board was read afresh, so there is no "since" to count from.
   */
  clear(): void {
    this.#unseen.clear();
  }
}
