/**
 * @module
 * Tests for switching boards with the one kit card layer the board screen keeps (#472): the
 * board left takes its cards with it as its controller closes, before the next board's scene has
 * drawn anything, so no card of another board is ever mounted over the board shown. Quick A to
 * B to A switching, a switch while A's cards are still being admitted a few a frame, and the
 * card being edited are covered, as is a layer cleared twice or with nothing in it.
 */
import { assert, assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { DrawnCard, SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import { KitCardLayer } from "../src/kitCards/kitCardLayer.tsx";
import { KitCards } from "../src/kitCards/kitCards.tsx";
import { NEW_CARDS_PER_FRAME } from "../src/kitCards/kitCardParts.ts";
import { fakeCore } from "./fakeCore.ts";

/**
 * A card of board `board`, its block's id and title naming the board.
 */
function card(board: string, index: number): DrawnCard {
  const block: SceneBlock = {
    id: `${board}-${index}`,
    kind: "note",
    x: index * 340,
    y: 0,
    w: 320,
    h: 200,
    title: `${board} card ${index}`,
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

/**
 * The cards of board `board`, `count` of them.
 */
function cardsOf(board: string, count: number): DrawnCard[] {
  return Array.from({ length: count }, (_, index) => card(board, index));
}

const CAMERA = { x: 0, y: 0, zoom: 1 };

/**
 * The chrome a board controller tells, here telling nothing.
 */
const CHROME = {
  tool: () => {},
  camera: () => {},
  selection: () => {},
  menu: () => {},
  message: () => {},
  peers: () => {},
};

/**
 * A board controller on `layer`, as the board screen makes one per board.
 */
function controllerOn(board: string, layer: KitCardLayer): BoardController {
  const core = fakeCore();
  return new BoardController(board, new Bridge(core.bindings), CHROME, layer);
}

/**
 * The ids of the cards the layer holds now, the edited one last.
 */
function heldIds(layer: KitCardLayer): string[] {
  const edited = layer.editingCard();
  return [...layer.cards().map((held) => held.block.id), ...(edited ? [edited.block.id] : [])];
}

/**
 * Runs `run` with animation frames that wait until `frames` runs them, and puts the page's
 * globals back afterwards.
 */
function withFrames(run: (frames: () => void) => void): void {
  const names = ["requestAnimationFrame", "cancelAnimationFrame"];
  const saved = names.map((name) =>
    [name, Object.hasOwn(globalThis, name), Reflect.get(globalThis, name)] as const
  );
  const waiting = new Map<number, () => void>();
  let next = 1;
  Reflect.set(globalThis, "requestAnimationFrame", (callback: () => void) => {
    waiting.set(next, callback);
    return next++;
  });
  Reflect.set(globalThis, "cancelAnimationFrame", (frame: number) => waiting.delete(frame));
  const frames = () => {
    const due = [...waiting.values()];
    waiting.clear();
    for (const callback of due) callback();
  };
  try {
    run(frames);
  } finally {
    for (const [name, had, value] of saved) {
      if (had) Reflect.set(globalThis, name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

Deno.test("board switch: the board left takes its cards before the next scene draws (#472)", () => {
  withFrames(() => {
    const layer = new KitCardLayer();
    const first = controllerOn("01JB8Q0000000000000000000A", layer);
    layer.update({ camera: CAMERA, cards: cardsOf("A", 3) });
    assertEquals(heldIds(layer), ["A-0", "A-1", "A-2"]);
    // The board screen closes A and opens B on the same layer, as one effect runs again.
    first.close();
    const second = controllerOn("01JB8Q0000000000000000000B", layer);
    assertEquals(heldIds(layer), [], "no card of A before B's scene draws");
    const html = renderToStaticMarkup(<KitCards layer={layer} />);
    assert(!html.includes("A card"), "and none mounted");
    // B's scene's first frame brings B's cards only.
    layer.update({ camera: CAMERA, cards: cardsOf("B", 2) });
    assertEquals(heldIds(layer), ["B-0", "B-1"]);
    second.close();
  });
});

Deno.test("board switch: quick A to B to A never shows a card of the board left (#472)", () => {
  withFrames(() => {
    const layer = new KitCardLayer();
    const seen: string[][] = [];
    layer.subscribe(() => seen.push(heldIds(layer)));
    let open = controllerOn("A", layer);
    layer.update({ camera: CAMERA, cards: cardsOf("A", 2) });
    // B is left before its scene drew anything, and A opened again.
    for (const board of ["B", "A"]) {
      open.close();
      open = controllerOn(board, layer);
      assertEquals(heldIds(layer), [], `nothing held as ${board} opens`);
    }
    layer.update({ camera: CAMERA, cards: cardsOf("A", 1) });
    assertEquals(heldIds(layer), ["A-0"]);
    // Every state React was told of holds one board's cards or none.
    for (const ids of seen) {
      const boards = new Set(ids.map((id) => id.split("-")[0]));
      assert(boards.size <= 1, `a frame held ${ids.join(", ")}`);
    }
    open.close();
  });
});

Deno.test("board switch: cards still being admitted when A is left never come back (#472)", () => {
  withFrames((frames) => {
    const layer = new KitCardLayer();
    const first = controllerOn("A", layer);
    // A's scene hands more cards than a frame admits; the rest wait for the next frames.
    layer.update({ camera: CAMERA, cards: cardsOf("A", NEW_CARDS_PER_FRAME * 3) });
    assertEquals(heldIds(layer).length, NEW_CARDS_PER_FRAME);
    first.close();
    const second = controllerOn("B", layer);
    for (let frame = 0; frame < 5; frame++) frames();
    assertEquals(heldIds(layer), [], "the frames A asked for admit nothing of A");
    layer.update({ camera: CAMERA, cards: cardsOf("B", 1) });
    frames();
    assertEquals(heldIds(layer), ["B-0"]);
    second.close();
  });
});

Deno.test("board switch: the card being edited on A is not kept for B (#472)", () => {
  withFrames(() => {
    const layer = new KitCardLayer();
    const first = controllerOn("A", layer);
    const edited = card("A", 7);
    layer.update({ camera: CAMERA, cards: cardsOf("A", 1), editing: edited });
    assertEquals(layer.editingCard(), edited);
    first.close();
    controllerOn("B", layer).close();
    assertEquals(layer.editingCard(), null);
    assertEquals(heldIds(layer), []);
  });
});

Deno.test("card layer: clearing is safe empty, twice and with hostile ids held", () => {
  withFrames((frames) => {
    const layer = new KitCardLayer();
    let told = 0;
    layer.subscribe(() => told++);
    layer.clear();
    layer.clear();
    assertEquals(heldIds(layer), []);
    const hostile = PROTOTYPE_WORDS.map((word, index) => {
      const drawn = card("A", index);
      return { ...drawn, block: { ...drawn.block, id: word } };
    });
    layer.update({ camera: CAMERA, cards: hostile });
    layer.clear();
    frames();
    assertEquals(heldIds(layer), []);
    assert(told >= 2, "React is told when cards go");
    assertEquals(Object.getPrototypeOf({}), Object.prototype);
  });
});

Deno.test("board controller: a past moment before the board opens is a no-op (#453)", () => {
  const controller = controllerOn("01JB8Q00000000000000000BRD", new KitCardLayer());
  assertEquals(controller.viewingPast, false);
  // No scene yet: nothing to draw over, so the past is not entered.
  controller.showPast([], []);
  assertEquals(controller.viewingPast, false);
  // Leaving a past that was never entered reads nothing.
  controller.leavePast();
  assertEquals(controller.viewingPast, false);
});
