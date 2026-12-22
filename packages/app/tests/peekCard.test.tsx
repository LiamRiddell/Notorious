/**
 * @module
 * The peek of a collapsed card (#771): the scale it is drawn at, the peek drawn open at the card's
 * place and out of the way of the pointer, nothing drawn while none is open, and the layer's peek
 * store telling only those who listen. Boundary: zooms at and past the limits. Hostile: zoom that
 * is not a number, a kind no view draws, ids and text shaped like markup, a listener removed
 * mid-way.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { DrawnPeek, SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { KitCardLayer } from "../src/kitCards/kitCardLayer.tsx";
import {
  PEEK_MAX_HEIGHT,
  PEEK_MAX_SCALE,
  PEEK_MIN_SCALE,
  PeekCard,
  peekScale,
} from "../src/peekCard.tsx";

/**
 * A peek of a note called `title`, with its box at 40, 60 on screen.
 */
function peekOf(title: string, zoom = 1, id = "n1", kind = "note"): DrawnPeek {
  const block: SceneBlock = {
    id,
    kind,
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title,
    text: "flights = 2 * 640",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
  return {
    card: { block, rect: { x: 0, y: 0, w: 320, h: 200 }, results: [], selected: false },
    screen: { x: 40, y: 60, w: 320 * zoom, h: 200 * zoom },
    zoom,
  };
}

Deno.test("peek card: the scale follows the zoom between its limits", () => {
  assertEquals([peekScale(1), peekScale(1.2)], [1, 1.2]);
  assertEquals([peekScale(0.01), peekScale(0.74)], [PEEK_MIN_SCALE, PEEK_MIN_SCALE]);
  assertEquals([peekScale(4), peekScale(1.51)], [PEEK_MAX_SCALE, PEEK_MAX_SCALE]);
  assertEquals([PEEK_MIN_SCALE, PEEK_MAX_SCALE], [peekScale(0.75), peekScale(1.5)]);
});

Deno.test("peek card: a zoom that is not a number draws at full size", () => {
  for (const zoom of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(peekScale(zoom), 1);
  }
  assertEquals(peekScale(-3), PEEK_MIN_SCALE);
  assertEquals(peekScale(0), PEEK_MIN_SCALE);
});

Deno.test("peek card: draws nothing while no peek is open", () => {
  assertEquals(renderToStaticMarkup(<PeekCard peek={null} />), "");
});

Deno.test("peek card: an open peek is placed at the card, takes no pointer and is hidden from readers", () => {
  const html = renderToStaticMarkup(<PeekCard peek={peekOf("Trip", 2)} />);
  assertStringIncludes(html, 'data-peek="n1"');
  assertStringIncludes(html, 'aria-hidden="true"');
  assertStringIncludes(html, "pointer-events-none");
  assertStringIncludes(html, "translate(40px, 60px) scale(1.5)");
  assertStringIncludes(html, `max-height:${PEEK_MAX_HEIGHT}px`);
  assertStringIncludes(html, "Trip");
});

Deno.test("peek card: markup-shaped text is read as text", () => {
  const html = renderToStaticMarkup(
    <PeekCard peek={peekOf('<img src=x onerror="alert(1)">', 1, '"><script>1</script>')} />,
  );
  assertFalse(html.includes("<img src=x"));
  assertFalse(html.includes("<script>"));
});

Deno.test("peek card: a kind no view draws, and ids named like inherited properties, still draw", () => {
  const unknown = renderToStaticMarkup(<PeekCard peek={peekOf("x", 1, "u1", "no-such-kind")} />);
  assertStringIncludes(unknown, 'data-peek="u1"');
  for (const word of PROTOTYPE_WORDS) {
    const html = renderToStaticMarkup(<PeekCard peek={peekOf("x", 1, "n1", word)} />);
    assertStringIncludes(html, 'data-peek="n1"');
  }
});

Deno.test("card layer: the peek store tells listeners once per change and not after they leave", () => {
  const layer = new KitCardLayer();
  let told = 0;
  const leave = layer.subscribePeek(() => void told++);
  assertEquals(layer.currentPeek(), null);
  layer.peek(null);
  assertEquals(told, 0, "closing a peek that is not open tells no one");
  const peek = peekOf("Trip");
  layer.peek(peek);
  layer.peek(peek);
  assertEquals([told, layer.currentPeek()], [1, peek]);
  layer.peek(null);
  assertEquals([told, layer.currentPeek()], [2, null]);
  leave();
  layer.peek(peek);
  assertEquals(told, 2);
  assert(layer.currentPeek() === peek);
});
