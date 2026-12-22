/**
 * @module
 * What the pin layer listens for (#2926): the wheel over a pin zooms the board, a wheel that scrolls
 * an open card's list stays with the card, a middle drag hands over, the keyboard coming to a pin is
 * told, and everything is taken away with the layer. Hostile: events with no numbers, targets that
 * are no elements, a card that does not scroll, a list at its end, Ctrl and Meta.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  CARD_SELECTOR,
  cardKeepsWheel,
  isLayerElement,
  type LayerElement,
  listenToPinLayer,
  PIN_SELECTOR,
  WHEEL_LATCH_MS,
  wheelOf,
} from "../src/pinSurface.ts";

/**
 * A fake element: where it sits, how far it scrolls, which selectors it answers to and the thread
 * it names, if it is a pin.
 */
class Fake implements LayerElement {
  parentElement: Fake | null = null;
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  scrolls = false;
  constructor(readonly selectors: readonly string[] = [], readonly pin: string | null = null) {}
  inside(parent: Fake): this {
    this.parentElement = parent;
    return this;
  }
  closest(selector: string): Fake | null {
    return this.selectors.includes(selector) ? this : this.parentElement?.closest(selector) ?? null;
  }
  getAttribute(name: string): string | null {
    return name === "data-comment-pin" ? this.pin : null;
  }
}

/**
 * A card with a list of messages in it that scrolls, and a bare pin beside it.
 */
function layerWithCard() {
  const layer = new Fake();
  const pin = new Fake([PIN_SELECTOR], "t1").inside(layer);
  const card = new Fake([CARD_SELECTOR]).inside(pin);
  const list = new Fake().inside(card);
  list.scrolls = true;
  list.scrollHeight = 900;
  list.clientHeight = 300;
  list.scrollTop = 100;
  const row = new Fake().inside(list);
  return { layer, pin, card, list, row };
}

const scrolls = (element: LayerElement): boolean => element instanceof Fake && element.scrolls;
const DOWN = { deltaX: 0, deltaY: 120, ctrlKey: false, metaKey: false };

Deno.test("pin layer: a wheel over a list that can scroll that way stays with the card", () => {
  const { row, list } = layerWithCard();
  assertEquals(cardKeepsWheel(DOWN, row, scrolls), true);
  assertEquals(cardKeepsWheel({ ...DOWN, deltaY: -120 }, row, scrolls), true);
  // At the end of the list the board takes the wheel, and at the top too going up.
  list.scrollTop = 600;
  assertEquals(cardKeepsWheel(DOWN, row, scrolls), false);
  assertEquals(cardKeepsWheel({ ...DOWN, deltaY: -120 }, row, scrolls), true);
  list.scrollTop = 0;
  assertEquals(cardKeepsWheel({ ...DOWN, deltaY: -120 }, row, scrolls), false);
});

Deno.test("pin layer: Ctrl and Meta zoom, a sideways wheel pans, and neither stays with the card", () => {
  const { row } = layerWithCard();
  assertFalse(cardKeepsWheel({ ...DOWN, ctrlKey: true }, row, scrolls));
  assertFalse(cardKeepsWheel({ ...DOWN, metaKey: true }, row, scrolls));
  assertFalse(
    cardKeepsWheel({ deltaX: 200, deltaY: 40, ctrlKey: false, metaKey: false }, row, scrolls),
  );
});

Deno.test("pin layer: a wheel over a bare pin, a card that does not scroll or no element is the board's", () => {
  const { pin, card, list, row } = layerWithCard();
  assertFalse(cardKeepsWheel(DOWN, pin, scrolls));
  assertFalse(cardKeepsWheel(DOWN, null, scrolls));
  list.scrollHeight = list.clientHeight;
  assertFalse(cardKeepsWheel(DOWN, row, scrolls));
  list.scrollHeight = 900;
  // An element that scrolls but is not in the card keeps nothing for it.
  const outside = new Fake().inside(new Fake());
  outside.scrolls = true;
  outside.scrollHeight = 1_000;
  assertFalse(cardKeepsWheel(DOWN, outside, scrolls));
  // The search stops at the card: a scroller above it is not the card's.
  const page = new Fake();
  page.scrolls = true;
  page.scrollHeight = 5_000;
  card.parentElement = page;
  list.scrolls = false;
  assertFalse(cardKeepsWheel(DOWN, row, scrolls));
});

Deno.test("pin layer: wheel numbers that are not numbers are no wheel, and prototype words are no element", () => {
  const event = (fields: Record<string, unknown>): Event =>
    Object.assign(new Event("wheel"), fields);
  assertEquals(wheelOf(event({ deltaX: 1, deltaY: 2, ctrlKey: true })), {
    deltaX: 1,
    deltaY: 2,
    ctrlKey: true,
    metaKey: false,
  });
  assertEquals(wheelOf(event({})), null);
  assertEquals(wheelOf(event({ deltaX: "1", deltaY: 2 })), null);
  assertEquals(wheelOf(event({ deltaX: 1, deltaY: null })), null);
  for (const value of [null, undefined, 7, "closest", [], {}, { closest: 1 }]) {
    assertFalse(isLayerElement(value));
  }
  assert(isLayerElement(new Fake()));
});

/**
 * A layer that records what is added to it and lets a test fire the events.
 */
function recordingLayer() {
  const added: { type: string; listener: (event: Event) => void; capture: boolean }[] = [];
  const removed: string[] = [];
  const layer = {
    addEventListener: (
      type: string,
      listener: (event: Event) => void,
      options?: boolean | { capture: boolean },
    ) =>
      void added.push({ type, listener, capture: typeof options === "object" && options.capture }),
    removeEventListener: (type: string) => void removed.push(type),
  };
  const fire = (type: string, fields: Record<string, unknown>) => {
    const event = new Event(type);
    for (const [name, value] of Object.entries(fields)) {
      Object.defineProperty(event, name, { value });
    }
    let stopped = false;
    Object.defineProperty(event, "stopPropagation", { value: () => (stopped = true) });
    for (const one of added) if (one.type === type) one.listener(event);
    return stopped;
  };
  return { layer, added, removed, fire };
}

Deno.test("pin layer: the board takes the wheel over a pin, the card keeps its own, and a stop takes it all away", () => {
  const { row, pin } = layerWithCard();
  const { layer, added, removed, fire } = recordingLayer();
  const events: string[] = [];
  const stop = listenToPinLayer(layer, {
    surface: () => {
      events.push("surface");
      return () => void events.push("surface stopped");
    },
    focused: (id) => void events.push(`focus ${id}`),
  }, scrolls);
  assertEquals(events, ["surface"]);
  assertEquals(added.map((one) => `${one.type}${one.capture ? " (capture)" : ""}`), [
    "wheel (capture)",
    "focusin",
  ]);
  // Over the list the card stops the wheel before the board's listener hears it; over a pin it does not.
  assertEquals(fire("wheel", { ...DOWN, target: row }), true);
  assertEquals(fire("wheel", { ...DOWN, target: pin }), false);
  assertEquals(fire("wheel", { ...DOWN, target: row, ctrlKey: true }), false);
  assertEquals(fire("wheel", { target: row }), false, "an event with no numbers is no wheel");
  assertEquals(fire("wheel", { ...DOWN, target: "not an element" }), false);
  // The keyboard coming to a pin, or to something in its card, names the pin; elsewhere says nothing.
  fire("focusin", { target: pin });
  fire("focusin", { target: row });
  fire("focusin", { target: new Fake() });
  fire("focusin", { target: null });
  assertEquals(events.slice(1), ["focus t1", "focus t1"]);
  stop();
  assertEquals(events.at(-1), "surface stopped");
  assertEquals(removed.sort(), ["focusin", "wheel"]);
});

Deno.test("pin layer: a wheel the card kept keeps the rest of its gesture, until a pause", () => {
  // A flick to the end of a long thread goes on sending wheels (a trackpad's inertia): they stay with the
  // card, as the browser's own scroll holds a gesture to the scroller it began in, until a pause.
  const { row, list, pin } = layerWithCard();
  const { layer, fire } = recordingLayer();
  listenToPinLayer(layer, { surface: () => () => {}, focused: () => {} }, scrolls);
  assertEquals(fire("wheel", { ...DOWN, target: row, timeStamp: 1_000 }), true);
  list.scrollTop = 600;
  assertEquals(
    fire("wheel", { ...DOWN, target: row, timeStamp: 1_020 }),
    true,
    "the end, 20 ms on",
  );
  assertEquals(
    fire("wheel", { ...DOWN, target: row, timeStamp: 1_140 }),
    true,
    "the latch is kept alive",
  );
  assertEquals(
    fire("wheel", { ...DOWN, target: pin, timeStamp: 1_150 }),
    false,
    "over a bare pin never",
  );
  assertEquals(
    fire("wheel", { ...DOWN, target: row, timeStamp: 1_500 }),
    false,
    "after a pause the board",
  );
  // Ctrl in the middle of a gesture is a zoom, and the board takes it.
  list.scrollTop = 100;
  assertEquals(fire("wheel", { ...DOWN, target: row, timeStamp: 2_000 }), true);
  assertEquals(fire("wheel", { ...DOWN, target: row, ctrlKey: true, timeStamp: 2_010 }), false);
  assertEquals(WHEEL_LATCH_MS, 150);
});
