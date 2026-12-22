/**
 * @module
 * The settle step of the card layer: a card whose block entered or faded (a block shown again by
 * its frame, one arriving, one set down) is drawn at the opacity its fade gives it frame by frame,
 * and once the scene hands it over whole its element is given exactly its own opacity back. The
 * last frame of the fade does not do this by itself: an element that mounted late, after the
 * frames that carried it to whole, can hold an opacity from the frame it was asked for, and would
 * stay nearly invisible with nothing left to change it (#2478).
 */
import type { DrawnCard } from "@notorious/canvas";
import type { CardElement } from "./kitCards/kitCard.tsx";

/**
 * Where a card's opacity is written besides its element's own style: a stylesheet rule, when the
 * element is moved by one.
 */
type OpacityRule = { readonly style: { setProperty(name: string, value: string): void } } | null;

/**
 * The cards drawn with an enter look that have not yet been seen whole with an element.
 */
export class CardSettle {
  readonly #waiting = new Set<string>();

  /**
   * Remembers the cards among `ids` that are drawn entering or fading.
   */
  note(ids: readonly string[], cards: ReadonlyMap<string, DrawnCard>): void {
    for (const id of ids) {
      if (cards.get(id)?.enter !== undefined) this.#waiting.add(id);
    }
  }

  /**
   * Gives the element of every remembered card that is now whole exactly its own opacity (the dim
   * of a dimmed card, else none), in its style and in its rule; only the card `only` when given,
   * as an element mounts. A card with no element yet is kept until one mounts, and a card that is
   * no longer drawn is forgotten.
   */
  settle(
    cards: ReadonlyMap<string, DrawnCard>,
    elements: ReadonlyMap<string, { readonly element: CardElement }>,
    ruleOf: (element: CardElement) => OpacityRule,
    only?: string,
  ): void {
    if (this.#waiting.size === 0) return;
    for (const id of only === undefined ? [...this.#waiting] : [only]) {
      if (!this.#waiting.has(id)) continue;
      const card = cards.get(id);
      if (card === undefined) this.#waiting.delete(id);
      if (card === undefined || card.enter !== undefined) continue;
      const entry = elements.get(id);
      if (entry === undefined) continue;
      ruleOf(entry.element)?.style.setProperty("opacity", "");
      entry.element.style.setProperty(
        "opacity",
        card.dimmed === true ? "var(--dim-unmatched)" : "",
      );
      this.#waiting.delete(id);
    }
  }
}
