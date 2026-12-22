/**
 * @module
 * Tests for buried connectors on the Pixi layer (#187, ADR-0125): each drawn once among the cards'
 * sprites at its place, drawn again only when its path, style or the theme changed, shown while on
 * screen, and let go of when it is no longer buried.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { connectorPath, resolveConnectorStyle } from "@notorious/model/blocks";
import { Container, type Graphics } from "pixi.js";
import { type BuriedStroke, BuriedStrokes } from "../src/buriedStrokes.ts";
import type { StyledPath } from "../src/lineLooks.ts";

/**
 * A path along y from x to x + 300.
 */
function along(x: number, y = 0) {
  return present(connectorPath({ point: { x, y } }, { point: { x: x + 300, y } }, 2), "a path");
}

const STYLE = resolveConnectorStyle(undefined);

/**
 * A painter that counts what it drew.
 */
function countingPainter() {
  const drawn: number[] = [];
  const paint = (_graphics: Graphics, paths: readonly StyledPath[]) => {
    drawn.push(paths.length);
  };
  return { drawn, paint };
}

Deno.test("buried strokes: one Graphics a connector, placed by its stack, drawn once", () => {
  const container = new Container();
  const strokes = new BuriedStrokes(container);
  const { drawn, paint } = countingPainter();
  const path = along(0);
  const theme = {};
  const lines = new Map<string, BuriedStroke>([["c", { path, style: STYLE, stack: 10.5 }]]);
  strokes.show(lines, { x: 0, y: -10, w: 500, h: 20 }, paint, theme);
  assertEquals(container.children.length, 1);
  assertEquals(present(container.children[0], "the graphics").zIndex, 10.5);
  assert(present(container.children[0], "the graphics").visible);
  assertEquals(drawn, [1]);
  assert(strokes.has("c"));
  // The same path, style and theme draw nothing again; a new place only moves it.
  strokes.show(new Map([["c", { path, style: STYLE, stack: 20.5 }]]), null, paint, theme);
  assertEquals(drawn, [1]);
  assertEquals(strokes.painted, 1);
  assertEquals(present(container.children[0], "the graphics").zIndex, 20.5);
  assertEquals(present(container.children[0], "the graphics").visible, false, "no view: hidden");
});

Deno.test("buried strokes: a new path, style or theme draws it again; one gone is let go of", () => {
  const container = new Container();
  const strokes = new BuriedStrokes(container);
  const { drawn, paint } = countingPainter();
  const theme = {};
  const view = { x: -1_000, y: -1_000, w: 5_000, h: 5_000 };
  strokes.show(new Map([["c", { path: along(0), style: STYLE, stack: 1 }]]), view, paint, theme);
  strokes.show(new Map([["c", { path: along(5), style: STYLE, stack: 1 }]]), view, paint, theme);
  const restyled = resolveConnectorStyle({ width: 4 });
  const path = along(5);
  strokes.show(new Map([["c", { path, style: restyled, stack: 1 }]]), view, paint, theme);
  strokes.show(new Map([["c", { path, style: restyled, stack: 1 }]]), view, paint, {});
  assertEquals(drawn.length, 4);
  strokes.show(new Map(), view, paint, theme);
  assertEquals(strokes.size, 0);
  assertEquals(container.children.length, 0);
});

Deno.test("buried strokes: off screen it is hidden, and prototype words are ordinary ids", () => {
  const container = new Container();
  const strokes = new BuriedStrokes(container);
  const { paint } = countingPainter();
  const lines = new Map<string, BuriedStroke>(
    PROTOTYPE_WORDS.map((word, at) => [word, { path: along(at * 1_000), style: STYLE, stack: at }]),
  );
  strokes.show(lines, { x: 0, y: -10, w: 500, h: 20 }, paint, {});
  // Only the one that meets the view is made; the rest wait until they come on screen (#1103).
  assertEquals(strokes.size, 1);
  assertEquals(container.children.length, 1);
  assertEquals(container.children.filter((child) => child.visible).length, 1);
  const wider = { x: -10, y: -10, w: PROTOTYPE_WORDS.length * 1_000 + 500, h: 30 };
  strokes.show(lines, wider, paint, {});
  assertEquals(strokes.size, PROTOTYPE_WORDS.length);
  strokes.show(lines, { x: 0, y: -10, w: 500, h: 20 }, paint, {});
  assertEquals(container.children.filter((child) => child.visible).length, 1, "only the first");
  strokes.clear();
  assertEquals(container.children.length, 0);
});

Deno.test("buried strokes: a stroke changed off screen is drawn when it comes on screen, not before", () => {
  const container = new Container();
  const strokes = new BuriedStrokes(container);
  const { drawn, paint } = countingPainter();
  const theme = {};
  const near = { x: 0, y: -10, w: 500, h: 20 };
  const far = { x: 5_000, y: -10, w: 500, h: 20 };
  strokes.show(new Map([["c", { path: along(0), style: STYLE, stack: 1 }]]), near, paint, theme);
  assertEquals(drawn.length, 1);
  // It changes while the view is elsewhere: hidden, not drawn again.
  const moved = new Map([["c", { path: along(100), style: STYLE, stack: 2 }]]);
  strokes.show(moved, far, paint, theme);
  assertEquals(drawn.length, 1);
  assertEquals(present(container.children[0], "the graphics").visible, false);
  // Back in view it is drawn once with its new path.
  strokes.show(moved, near, paint, theme);
  strokes.show(moved, near, paint, theme);
  assertEquals(drawn.length, 2);
  // With no view nothing new is made.
  strokes.show(new Map([["d", { path: along(0), style: STYLE, stack: 3 }]]), null, paint, theme);
  assertEquals(strokes.has("d"), false);
});
