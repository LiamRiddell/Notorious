/**
 * @module
 * Tests for the styles written every frame (../src/liveStyle.ts) and the middle form's text as
 * bars (../src/blockSprite/blockSprite.ts, #159).
 */
import "#sticky-drawing";
import { assert, assertEquals } from "@std/assert";
import { Graphics } from "pixi.js";
import { TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { liveStyle } from "../src/liveStyle.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

Deno.test("live style: with no stylesheets to adopt it writes the element's own style", () => {
  const properties = new Map<string, string>();
  const style = {
    transform: "",
    backgroundSize: "",
    setProperty: (name: string, value: string) => void properties.set(name, value),
  };
  const attributes = new Map<string, string>();
  const live = liveStyle({
    style,
    setAttribute: (name, value) => void attributes.set(name, value),
    ownerDocument: {},
  });
  live.style.setProperty("transform", "scale(2)");
  live.style.setProperty("background-size", "24px 24px");
  live.style.setProperty("--board-zoom", "2");
  assertEquals(style.transform, "scale(2)");
  assertEquals(style.backgroundSize, "24px 24px");
  assertEquals(properties.get("--board-zoom"), "2");
  // No rule was made, so the element is not marked for one.
  assertEquals(attributes.size, 0);
  live.release();
});

Deno.test("live style: hostile property names and values are written as given, never run", () => {
  const style: Record<string, unknown> & { setProperty(name: string, value: string): void } = {
    setProperty: () => {},
  };
  const live = liveStyle({ style, setAttribute: () => {}, ownerDocument: null });
  for (const text of TEXT_EDGES) live.style.setProperty("transform", text);
  assertEquals(style["transform"], TEXT_EDGES.at(-1));
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "transform"), false);
});

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind: "note",
    x: 0,
    y: 0,
    w: 300,
    h: 260,
    title: "Budget",
    text: "Flights: 2 * 420\nHotel: 5 * 135\n\nTotal: Flights + Hotel",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The rectangles a sprite's shape Graphics filled, after its card.
 */
function filledRects(sprite: BlockSprite): number {
  const shape = sprite.container.children[0];
  if (!(shape instanceof Graphics)) throw new Error("no shape");
  return shape.context.instructions.filter((instruction) => instruction.action === "fill")
    .reduce((count, instruction) => {
      const path: unknown = Reflect.get(Reflect.get(instruction, "data") ?? {}, "path");
      const shapes: unknown = path === undefined ? [] : Reflect.get(path ?? {}, "shapePath");
      const primitives: unknown = shapes === undefined
        ? []
        : Reflect.get(shapes ?? {}, "shapePrimitives");
      return count + (Array.isArray(primitives) ? primitives.length : 0);
    }, 0);
}

Deno.test("bars: text too small to read is drawn as a bar a line, with no Text made", () => {
  const shown = block();
  const glyphs = new BlockSprite(shown, drawingOf("note"), FALLBACK_THEME);
  glyphs.draw(shown, [], FALLBACK_THEME, true);
  const bars = new BlockSprite(shown, drawingOf("note"), FALLBACK_THEME);
  bars.draw(shown, [], FALLBACK_THEME, false, false, true);
  // The three lines with text (the empty line has no bar), over the card's own fill. A note's
  // title is drawn by the header layer above the card, so the card has no title bar (#1701).
  assertEquals(filledRects(bars) - filledRects(glyphs), 3);
  assertEquals(bars.container.children.length, 2, "no title Text");
  assertEquals(bars.container.children.at(-1)?.children.length, 0, "no line Text");
  // Far out there are neither bars nor text.
  const far = new BlockSprite(shown, drawingOf("note"), FALLBACK_THEME);
  far.draw(shown, [], FALLBACK_THEME, false, true, true);
  assert(filledRects(far) < filledRects(bars));
  for (const sprite of [glyphs, bars, far]) sprite.destroy();
});

Deno.test("bars: a change between bars and glyphs draws the block again", () => {
  const shown = block();
  const results: readonly [] = [];
  const sprite = new BlockSprite(shown, drawingOf("note"), FALLBACK_THEME);
  sprite.draw(shown, results, FALLBACK_THEME, false, false, true);
  assert(!sprite.changes(shown, results, FALLBACK_THEME, false, false, true));
  assert(sprite.changes(shown, results, FALLBACK_THEME, true, false, false));
  assert(sprite.changes(shown, results, FALLBACK_THEME, false, true, false));
  sprite.destroy();
});

Deno.test("bars: the text size the scene reads is the fitted, then the body's, then the title's", () => {
  const note = new BlockSprite(block(), drawingOf("note"), FALLBACK_THEME);
  assertEquals(note.bodySize(block(), FALLBACK_THEME), 15, "a note's prose size (#1875)");
  const sticky = block({ kind: "sticky", w: 200, h: 200, text: "Hi" });
  const fitted = new BlockSprite(sticky, drawingOf("sticky"), FALLBACK_THEME);
  // A short sticky text is fitted large.
  assert(fitted.bodySize(sticky, FALLBACK_THEME) > 14);
  const frame = block({ kind: "frame", text: "" });
  const named = new BlockSprite(frame, drawingOf("frame"), FALLBACK_THEME);
  assert(Number.isFinite(named.bodySize(frame, FALLBACK_THEME)));
  // Hostile text sizes nothing out of range.
  for (const text of TEXT_EDGES) {
    const odd = block({ title: text, text });
    assert(Number.isFinite(note.bodySize(odd, FALLBACK_THEME)));
    note.draw(odd, [], FALLBACK_THEME, false, false, true);
  }
  for (const sprite of [note, fitted, named]) sprite.destroy();
});
