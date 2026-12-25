/**
 * @module
 * The change card and the mark of a removed block, drawn over the app's real page with its theme
 * and its styles (#4329), for nothing in the app shows them yet. `changeCard.ts` bundles it for the
 * browser and hands it data through `notoriousChangeCard`. It only draws: what is on screen is read
 * by the hands, never answered here.
 */
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Nui } from "@notorious/ui/kit";

/**
 * The words a change card is handed. A text left out has not arrived, or there is none.
 */
export interface CardWords {
  readonly before?: string;
  readonly after?: string;
  /**
   * What stands in the old text's place until it arrives.
   */
  readonly beforeNote?: string;
  /**
   * What happened, for a change with no words to compare.
   */
  readonly happened?: string;
}

const ground = document.createElement("div");
ground.className = "nui-app nui-root";
ground.style.cssText = "position: fixed; inset: 0; z-index: 2147483647; display: grid; " +
  "place-items: center; background: var(--background);";
document.body.append(ground);
const root = createRoot(ground);
let drawings = 0;

/**
 * Draws `part`: afresh for a new `drawing`, and in place for the one on screen.
 */
function draw(drawing: number, part: ReactNode): void {
  flushSync(() => root.render(<div key={drawing}>{part}</div>));
}

/**
 * The card of a change to the sticky "Travel plan".
 */
function card({ happened, ...words }: CardWords): ReactNode {
  return (
    <Nui.ChangeCard
      format="words"
      status="none"
      icon="sticky-note"
      title="Travel plan"
      style={{ width: 320 }}
      {...words}
    >
      {happened}
    </Nui.ChangeCard>
  );
}

Reflect.set(globalThis, "notoriousChangeCard", {
  /**
   * Draws a new card with `words`.
   */
  show(words: CardWords): void {
    drawings += 1;
    draw(drawings, card(words));
  },
  /**
   * Hands the card on screen other words.
   */
  hand(words: CardWords): void {
    draw(drawings, card(words));
  },
  /**
   * Draws the mark called `label` over the place a sticky had.
   */
  mark(label: string): void {
    drawings += 1;
    draw(
      drawings,
      <div style={{ position: "relative", width: 200, height: 200 }}>
        <Nui.PlaceMark label={label} />
      </div>,
    );
  },
});
