/**
 * @module
 * Tests for the kit card layer's frame rules (#159): it keeps drawing the cards down to 90% of
 * its zoom once it draws them, so a zoom hovering at 35% never swaps cards and drawings back and
 * forth; it mounts at most NEW_CARDS_PER_FRAME new cards in one frame however many times it is
 * handed cards in it (the scene's frame and its own next frame); and it moves its element with
 * the camera by its transform.
 */
import { assert, assertEquals } from "@std/assert";
import type { DrawnCard, SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { NUMERIC_EDGES } from "#test-kit";
import {
  frameTime,
  KIT_CARD_ZOOM,
  looksSame,
  NEW_CARDS_IN_MOTION,
  NEW_CARDS_PER_FRAME,
  sameButPlace,
} from "../src/kitCards/kitCardParts.ts";
import { KitCardLayer } from "../src/kitCards/kitCardLayer.tsx";

/**
 * A card at an index.
 */
function card(index: number): DrawnCard {
  const block: SceneBlock = {
    id: `card-${index}`,
    kind: "note",
    x: index * 340,
    y: 0,
    w: 320,
    h: 200,
    title: `Card ${index}`,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
  return { block, rect: { x: block.x, y: 0, w: 320, h: 200 }, results: [], selected: false };
}

const CARDS = Array.from({ length: 20 }, (_, index) => card(index));

/**
 * Runs `run` with a page whose timeline says the frame's time is `time.now`, and animation
 * frames that never run, putting the globals back afterwards.
 */
function withTimeline(run: (time: { now: number }) => void): void {
  const names = ["document", "requestAnimationFrame", "cancelAnimationFrame"];
  const saved = names.map((name) =>
    [name, Object.hasOwn(globalThis, name), Reflect.get(globalThis, name)] as const
  );
  const time = { now: 1_000 };
  Reflect.set(globalThis, "document", {
    timeline: {
      get currentTime() {
        return time.now;
      },
    },
  });
  Reflect.set(globalThis, "requestAnimationFrame", () => 1);
  Reflect.set(globalThis, "cancelAnimationFrame", () => {});
  try {
    run(time);
  } finally {
    for (const [name, had, value] of saved) {
      if (had) Reflect.set(globalThis, name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

Deno.test("kit layer: once drawing the cards it keeps on down to 90% of its zoom", () => {
  const layer = new KitCardLayer();
  const at = (zoom: number) => ({ camera: { x: 0, y: 0, zoom }, cards: [] });
  assertEquals(layer.draws(KIT_CARD_ZOOM * 0.95), false);
  assertEquals(layer.draws(KIT_CARD_ZOOM), true);
  layer.update(at(KIT_CARD_ZOOM));
  assertEquals(layer.draws(KIT_CARD_ZOOM * 0.95), true);
  layer.update(at(KIT_CARD_ZOOM * 0.95));
  assertEquals(layer.draws(KIT_CARD_ZOOM * 0.91), true);
  layer.update(at(KIT_CARD_ZOOM * 0.85));
  assertEquals(layer.draws(KIT_CARD_ZOOM * 0.95), false, "back up only at its zoom");
  // Clearing the layer, as a board closes, starts again from not drawing.
  layer.update(at(1));
  layer.clear();
  assertEquals(layer.draws(KIT_CARD_ZOOM * 0.95), false);
  for (const zoom of NUMERIC_EDGES) assertEquals(typeof layer.draws(zoom), "boolean");
});

Deno.test("kit layer: while the camera moves a frame mounts at most six new cards, however often handed them", () => {
  withTimeline((time) => {
    const layer = new KitCardLayer();
    layer.update({ camera: { x: 0, y: 0, zoom: 1 }, cards: [] });
    // The camera moves: the scene's frame and the layer's own next frame, in the same frame.
    time.now += 16;
    layer.update({ camera: { x: 5, y: 0, zoom: 1 }, cards: CARDS });
    layer.update({ camera: { x: 5, y: 0, zoom: 1 }, cards: CARDS });
    assertEquals(layer.cards().length, NEW_CARDS_IN_MOTION);
    time.now += 16;
    layer.update({ camera: { x: 10, y: 0, zoom: 1 }, cards: CARDS });
    layer.update({ camera: { x: 10, y: 0, zoom: 1 }, cards: CARDS });
    assertEquals(layer.cards().length, NEW_CARDS_IN_MOTION * 2);
  });
});

Deno.test("kit layer: a still camera mounts a frame's new cards at each hand over, as before", () => {
  withTimeline(() => {
    const layer = new KitCardLayer();
    const frame = { camera: { x: 0, y: 0, zoom: 1 }, cards: CARDS };
    layer.update(frame);
    // The camera has kept still past MOTION_MS: each hand over mounts its own few.
    const still = performance.now() + 1_000;
    const now = performance.now;
    performance.now = () => still;
    try {
      const before = layer.cards().length;
      layer.update(frame);
      layer.update(frame);
      assertEquals(layer.cards().length, before + NEW_CARDS_PER_FRAME * 2);
    } finally {
      performance.now = now;
    }
  });
});

Deno.test("kit layer: a page with no timeline counts each hand over as a frame", () => {
  assertEquals(frameTime(), null);
  withTimeline((time) => {
    assertEquals(frameTime(), 1_000);
    time.now = Number.NaN;
    assertEquals(frameTime(), null);
    const layer = new KitCardLayer();
    const frame = { camera: { x: 0, y: 0, zoom: 1 }, cards: CARDS };
    layer.update(frame);
    layer.update(frame);
    // With no timeline each hand over counts as its own frame, the camera moving or not.
    assert(layer.cards().length >= NEW_CARDS_PER_FRAME * 2);
  });
});

Deno.test("kit layer: its element is moved by its transform, the same element kept", () => {
  const layer = new KitCardLayer();
  const element = { style: { transform: "", setProperty: () => {} } };
  layer.update({ camera: { x: 10, y: 20, zoom: 2 }, cards: [] });
  layer.attach(element);
  assertEquals(element.style.transform, "translate(-20px, -40px) scale(2)");
  // React hands the element over again on every draw, with nothing in between.
  layer.attach(null);
  layer.attach(element);
  layer.update({ camera: { x: 0, y: 0, zoom: 1 }, cards: [] });
  assert(element.style.transform.includes("scale(1)"));
});

Deno.test("kit layer: a card that only moved looks the same; any other change does not", () => {
  const moved = card(1);
  const there = {
    ...moved,
    block: { ...moved.block, x: 900, y: -40 },
    rect: { ...moved.rect, x: 900 },
  };
  assert(sameButPlace(moved.block, there.block));
  assert(looksSame(moved, there));
  assert(!looksSame(moved, { ...there, block: { ...there.block, title: "Other" } }));
  // The activity dot coming or going draws the card again (ADR-0166).
  assert(!looksSame(moved, { ...there, activity: true }));
  assert(!looksSame(moved, { ...there, selected: true }));
  assert(!looksSame(moved, { ...there, rect: { ...there.rect, w: 1 } }));
  assert(!looksSame(moved, { ...there, results: [] }));
  assert(!looksSame(moved, { ...there, total: "2.30 km" }));
  assert(!sameButPlace(moved.block, { ...moved.block, style: { fill: "pink" } }));
  // A field one block has and the other lacks is a change, whatever its value.
  assert(!sameButPlace(moved.block, { ...moved.block, target: "b" }));
  for (const value of NUMERIC_EDGES) {
    assert(sameButPlace(moved.block, { ...moved.block, x: value, y: value }), String(value));
  }
});
