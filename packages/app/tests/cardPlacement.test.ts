/**
 * @module
 * Tests for a card's place and its look while its block enters (../src/cardPlacement.ts, rule P4
 * of ADR-0417): the transform scales about the block's middle from 0.96 to whole, after any turn;
 * the opacity follows the fade and is the empty string once the card is whole; hostile numbers
 * never write a scale or opacity outside the two ends.
 */
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { DrawnCard, SceneBlock } from "@notorious/canvas";
import { cardDimStyle, cardOpacity, cardPlacement } from "../src/cardPlacement.ts";
import { drawsSame, looksSame } from "../src/kitCards/kitCardParts.ts";

/**
 * A card for a sticky at 100, 50, 200 by 100, entering as given, turned by `rotation`.
 */
function card(enter?: { alpha: number; scale: number }, rotation?: number): DrawnCard {
  // The block as the board draws it, a turn added only when asked for.
  const block: SceneBlock = {
    id: "b1",
    kind: "sticky",
    x: 100,
    y: 50,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(rotation === undefined ? {} : { rotation }),
  };
  return {
    block,
    rect: { x: 100, y: 50, w: 200, h: 100 },
    results: [],
    selected: false,
    ...(enter === undefined ? {} : { enter }),
  };
}

Deno.test("card placement: a card that enters is scaled about its middle, a whole one is not", () => {
  assertEquals(cardPlacement(card(), 0), "translate(100px, 50px)");
  assertEquals(
    cardPlacement(card({ alpha: 0.5, scale: 0.98 }), 0),
    "translate(100px, 50px) translate(100px, 50px) scale(0.98) translate(-100px, -50px)",
  );
  // A scale of 1 writes nothing, so a landed card's transform is plain; one picked up is a little
  // larger, and a scale past what a pick up uses is never written.
  assertEquals(cardPlacement(card({ alpha: 1, scale: 1 }), 0), "translate(100px, 50px)");
  assertEquals(
    cardPlacement(card({ alpha: 1, scale: 1.02 }), 0),
    "translate(100px, 50px) translate(100px, 50px) scale(1.02) translate(-100px, -50px)",
  );
  assertEquals(cardPlacement(card({ alpha: 1, scale: 1.4 }), 0), "translate(100px, 50px)");
  assertEquals(cardPlacement(card({ alpha: 1, scale: 0 }), 0), "translate(100px, 50px)");
});

Deno.test("card placement: the scale follows a turn, about the same middle", () => {
  const placed = cardPlacement(card({ alpha: 0.5, scale: 0.97 }, 30), 0);
  assertEquals(
    placed,
    "translate(100px, 50px) translate(100px, 50px) rotate(30deg) translate(-100px, -50px) " +
      "translate(100px, 50px) scale(0.97) translate(-100px, -50px)",
  );
});

Deno.test("card opacity: the fade while it enters, the empty string once it is whole", () => {
  assertEquals(cardOpacity(card()), "");
  assertEquals(cardOpacity(card({ alpha: 0, scale: 0.96 })), "0");
  assertEquals(cardOpacity(card({ alpha: 0.25, scale: 0.97 })), "0.25");
  // Hostile numbers are held to the two ends or written as no opacity at all.
  assertEquals(cardOpacity(card({ alpha: 7, scale: 1 })), "1");
  assertEquals(cardOpacity(card({ alpha: -3, scale: 1 })), "0");
  assertEquals(cardOpacity(card({ alpha: Number.NaN, scale: 1 })), "");
  assertEquals(cardOpacity(card({ alpha: Number.POSITIVE_INFINITY, scale: 1 })), "");
  assert(!cardPlacement(card({ alpha: 0.5, scale: Number.NaN }), 0).includes("NaN"));
});

Deno.test("card placement: a card drawn again as it enters is a different card, a whole one is the same", () => {
  // The same callbacks and the same block and results every time, as the layer hands them: only
  // the enter differs.
  const onHeight = () => {};
  const onElement = () => {};
  const whole = card();
  const entering = (alpha: number, scale: number): DrawnCard => ({
    ...whole,
    enter: { alpha, scale },
  });
  const props = (shown: DrawnCard) => ({
    card: shown,
    onHeight,
    onElement,
    editing: undefined,
    surface: undefined,
  });
  assert(drawsSame(props(whole), props({ ...whole })));
  assert(!drawsSame(props(entering(0.2, 0.97)), props(entering(0.4, 0.98))));
  assert(!drawsSame(props(entering(0.2, 0.97)), props(whole)));
  assert(drawsSame(props(entering(0.2, 0.97)), props(entering(0.2, 0.97))));
  assert(!looksSame(entering(0.2, 0.97), entering(0.4, 0.98)));
  assert(looksSame(entering(0.2, 0.97), entering(0.2, 0.97)));
});

Deno.test("card dim style: a dimmed card goes to dim-unmatched and comes back over duration-fast", () => {
  const fade = "opacity var(--duration-fast) var(--ease-standard)";
  assertEquals(cardDimStyle(true, false, false), {
    opacity: "var(--dim-unmatched)",
    transition: fade,
  });
  // A card let go has no opacity of its own but keeps the transition, so it fades back.
  assertEquals(cardDimStyle(false, false, false), { transition: fade });
});

Deno.test("card dim style: reduced motion changes at once and an entering card takes no transition", () => {
  assertEquals(cardDimStyle(true, false, true), { opacity: "var(--dim-unmatched)" });
  assertEquals(cardDimStyle(false, false, true), {});
  assertEquals(cardDimStyle(true, true, false), {});
  assertEquals(cardDimStyle(false, true, true), {});
});
