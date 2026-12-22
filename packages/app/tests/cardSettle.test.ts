/**
 * @module
 * Tests for the card layer's settle step (#2478): an element that mounts late, holding the opacity
 * of the frame it was asked for, is given exactly its own opacity back once its card is whole, so
 * no ordering of the fade, the draw and the mount can leave a block nearly invisible.
 */
import "#sticky-page";
import { NO_STYLE } from "@notorious/model/blocks";
import { assertEquals } from "@std/assert";
import type { DrawnCard, SceneBlock } from "@notorious/canvas";
import { KitCardLayer } from "../src/kitCards/kitCardLayer.tsx";

/**
 * A sticky block.
 */
function sticky(id: string): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Pack",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A card of `id`, entering at `alpha` when given, dimmed when asked.
 */
function card(id: string, alpha?: number, dimmed = false): DrawnCard {
  const one = sticky(id);
  return {
    block: one,
    rect: { x: 0, y: 0, w: one.w, h: one.h },
    results: [],
    selected: false,
    ...(alpha === undefined ? {} : { enter: { alpha, scale: 1 } }),
    ...(dimmed ? { dimmed: true } : {}),
  };
}

/**
 * An element whose style holds what was written, as a page element's does.
 */
function element(opacity: string) {
  const properties = new Map<string, string>([["opacity", opacity]]);
  return {
    properties,
    style: {
      transform: "",
      setProperty: (name: string, value: string) => void properties.set(name, value),
    },
  };
}

const camera = { x: 0, y: 0, zoom: 1 };

Deno.test("card settle: an element that mounts before the card is whole is made whole by the next draw", () => {
  const layer = new KitCardLayer();
  layer.update({ camera, cards: [card("a", 0.03)] });
  // React drew the element from the card it was asked for, at the first frame of the fade.
  const mounted = element("0.03");
  layer.element("a", mounted);
  layer.update({ camera, cards: [card("a", 0.5)] });
  assertEquals(mounted.properties.get("opacity"), "0.5");
  layer.update({ camera, cards: [card("a")] });
  assertEquals(mounted.properties.get("opacity"), "");
});

Deno.test("card settle: an element that mounts after the card went whole is made whole as it mounts", () => {
  const layer = new KitCardLayer();
  layer.update({ camera, cards: [card("a", 0.03)] });
  layer.update({ camera, cards: [card("a", 0.9)] });
  layer.update({ camera, cards: [card("a")] });
  // The element comes last, holding the opacity of the frame it was asked for.
  const late = element("0.03");
  layer.element("a", late);
  assertEquals(late.properties.get("opacity"), "");
});

Deno.test("card settle: a whole card that is dimmed keeps its dim and never a fade's opacity", () => {
  const layer = new KitCardLayer();
  layer.update({ camera, cards: [card("a", 0.03)] });
  layer.update({ camera, cards: [card("a", undefined, true)] });
  const late = element("0.03");
  layer.element("a", late);
  assertEquals(late.properties.get("opacity"), "var(--dim-unmatched)");
});

Deno.test("card settle: a card still fading is left to its fade, and one that left is forgotten", () => {
  const layer = new KitCardLayer();
  layer.update({ camera, cards: [card("a", 0.03), card("__proto__", 0.2)] });
  const fading = element("0.03");
  layer.element("a", fading);
  assertEquals(fading.properties.get("opacity"), "0.03");
  // The card goes with its fade unfinished; a mount for it later changes nothing it does not own.
  layer.update({ camera, cards: [] });
  const stale = element("0.2");
  layer.element("__proto__", stale);
  assertEquals(stale.properties.get("opacity"), "0.2");
});
