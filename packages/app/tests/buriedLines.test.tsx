/**
 * @module
 * Tests for buried connectors in the kit's card layer (#187, ADR-0125): each line is drawn right
 * after the card it draws above, in one flat list with the cards, so it sits between the cards
 * that cover it and those it covers; a line above a card not admitted yet drops to the nearest
 * admitted card under it; and a layer cleared or given no lines draws none.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { CONNECTOR_WIDTH, connectorPath, NO_STYLE } from "@notorious/model/blocks";
import { type DrawnCard, type DrawnLine, lineMarks, type SceneBlock } from "@notorious/canvas";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { KitCardLayer, lineSlots, sameSlots } from "../src/kitCards/kitCardLayer.tsx";
import { KitCards } from "../src/kitCards/kitCards.tsx";

/**
 * A note card `id` at `x`.
 */
function card(id: string, x = 0): DrawnCard {
  const block: SceneBlock = {
    id,
    kind: "note",
    x,
    y: 0,
    w: 100,
    h: 100,
    title: id,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
  return { block, rect: { x, y: 0, w: 100, h: 100 }, results: [], selected: false };
}

/**
 * A buried connector `id` drawn above card `above`.
 */
function line(id: string, above: string | null): DrawnLine {
  const path = present(
    connectorPath({ point: { x: 0, y: 50 } }, { point: { x: 300, y: 50 } }, CONNECTOR_WIDTH),
    "a path",
  );
  return {
    id,
    above,
    marks: lineMarks({ paths: [path], width: 2, color: "#1e1e1e", opacity: 1 }, "#ffffff"),
  };
}

const CAMERA = { x: 0, y: 0, zoom: 1 };

/**
 * The cards and lines in the order the markup lays them out, the last drawn over the rest.
 */
function drawnOrder(html: string): string[] {
  return [...html.matchAll(/data-(block|line)="([^"]+)"/g)].map((match) =>
    `${match[1]}:${match[2]}`
  );
}

/**
 * Runs `run` with animation frames that never run, and puts the page's globals back afterwards.
 */
function withFrames(run: () => void): void {
  const names = ["requestAnimationFrame", "cancelAnimationFrame"];
  const saved = names.map((name) =>
    [name, Object.hasOwn(globalThis, name), Reflect.get(globalThis, name)] as const
  );
  Reflect.set(globalThis, "requestAnimationFrame", () => 1);
  Reflect.set(globalThis, "cancelAnimationFrame", () => {});
  try {
    run();
  } finally {
    for (const [name, had, value] of saved) {
      if (had) Reflect.set(globalThis, name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

Deno.test("buried lines: each line is placed after the card it draws above", () => {
  const cards = [card("a"), card("b"), card("c")];
  const lines = [line("under", null), line("middle", "a"), line("top", "c"), line("also", "a")];
  const slots = lineSlots(lines, cards, new Set(["a", "b", "c"]));
  assertEquals([...slots.keys()], ["", "a", "c"]);
  assertEquals(slots.get("a")?.map((each) => each.id), ["middle", "also"]);
  assertStrictEquals(
    lineSlots([], cards, new Set()),
    lineSlots([], [], new Set()),
    "none: one map",
  );
});

Deno.test("buried lines: above a card not admitted yet, a line drops to the admitted card under it", () => {
  const cards = [card("a"), card("b"), card("c")];
  const slots = lineSlots([line("l", "c"), line("m", "b")], cards, new Set(["a"]));
  assertEquals(slots.get("a")?.map((each) => each.id), ["l", "m"]);
  const none = lineSlots([line("l", "c")], cards, new Set());
  assertEquals(none.get("")?.map((each) => each.id), ["l"], "under every card when none is in");
  const unknown = lineSlots([line("l", "gone")], cards, new Set(["a"]));
  assertEquals(unknown.get("")?.map((each) => each.id), ["l"], "a card not handed over at all");
});

Deno.test("buried lines: two placements are the same only with the same lines in each slot", () => {
  const first = line("l", "a");
  const one = new Map([["a", [first]]]);
  assert(sameSlots(one, new Map([["a", [first]]])));
  assert(!sameSlots(one, new Map([["b", [first]]])));
  assert(!sameSlots(one, new Map([["a", [line("l", "a")]]])), "a new line object draws again");
  assert(!sameSlots(one, new Map([["a", [first, first]]])));
  assert(!sameSlots(one, new Map()));
});

Deno.test("buried lines: the layer draws each line between the cards, in one flat list", () => {
  const layer = new KitCardLayer();
  layer.update({ camera: CAMERA, cards: [card("a"), card("b"), card("c")] });
  let told = 0;
  layer.subscribe(() => told++);
  layer.lines([line("l1", "a"), line("l0", null)]);
  assertEquals(told, 1);
  const html = renderToStaticMarkup(<KitCards layer={layer} />);
  assertEquals(drawnOrder(html), ["line:l0", "block:a", "line:l1", "block:b", "block:c"]);
  assert(html.includes("<path"), "the line is drawn as svg paths");
  // The same lines again tell nothing.
  const slots = layer.lineSlots();
  layer.lines([...layer.lineSlots().get("a") ?? [], ...layer.lineSlots().get("") ?? []]);
  assertStrictEquals(layer.lineSlots(), slots);
  assertEquals(told, 1);
  // No lines, none drawn; a cleared layer draws none either.
  layer.lines([]);
  assertEquals(layer.lineSlots().size, 0);
  layer.lines([line("l1", "b")]);
  layer.clear();
  assertEquals(layer.lineSlots().size, 0);
  assertEquals(drawnOrder(renderToStaticMarkup(<KitCards layer={layer} />)), []);
});

Deno.test("buried lines: a card admitted later takes the line drawn above it", () => {
  withFrames(() => {
    const layer = new KitCardLayer();
    const cards = Array.from({ length: 8 }, (_, at) => card(`card${at}`, at * 120));
    layer.update({ camera: CAMERA, cards });
    layer.lines([line("l", "card7")]);
    const admitted = layer.cards().map((held) => held.block.id);
    const lowest = present(admitted.at(-1), "the highest admitted card");
    assertEquals(layer.lineSlots().get(lowest)?.map((each) => each.id), ["l"]);
  });
});

Deno.test("buried lines: prototype words as ids and markup-shaped ids stay text", () => {
  withFrames(() => {
    const layer = new KitCardLayer();
    const ids = [...PROTOTYPE_WORDS];
    layer.update({ camera: CAMERA, cards: ids.map((id, at) => card(id, at * 120)) });
    layer.lines(ids.map((id) => line(id, id)));
    const drawn = drawnOrder(renderToStaticMarkup(<KitCards layer={layer} />));
    assertEquals(drawn.filter((entry) => entry.startsWith("line:")).length, ids.length);
    const hostile = lineSlots([line('"><script>', null)], [], new Set());
    const markup = renderToStaticMarkup(<KitCards layer={withLines(hostile)} />);
    assert(!markup.includes("<script>"), "an id is an attribute's text");
  });
});

/**
 * A layer whose lines are `slots`, with no cards.
 */
function withLines(slots: ReturnType<typeof lineSlots>): KitCardLayer {
  const layer = new KitCardLayer();
  layer.update({ camera: CAMERA, cards: [] });
  layer.lines([...slots.values()].flat());
  return layer;
}
