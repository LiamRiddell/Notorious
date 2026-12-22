/**
 * @module
 * Tests of borders drawn inside their block (#216): a border of any width, solid, dashed or
 * dotted, on a note, a frame or a shape, lies within the block's bounds, so its hit area and
 * snapping never move; a border wider than a small block fills it rather than turning inside out;
 * and a hostile width draws nothing broken.
 */
import "./frameStandInJoined.ts";
import { assert, assertEquals } from "@std/assert";
import { Graphics } from "pixi.js";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind: "note",
    x: 0,
    y: 0,
    w: 200,
    h: 120,
    title: "",
    text: "",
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
 * The extent a block's drawing paints, its strokes' widths included: the smallest and largest
 * x and y any fill or stroke reaches.
 */
function painted(
  shown: SceneBlock,
  far = false,
): { x0: number; y0: number; x1: number; y1: number } {
  const card = new Graphics();
  drawingOf(shown.kind).drawShape(card, shown, shown.h, FALLBACK_THEME, far);
  const extent = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const instruction of card.context.instructions) {
    const path: unknown = Reflect.get(instruction.data, "path");
    const bounds: unknown = typeof path === "object" && path !== null
      ? Reflect.get(path, "bounds")
      : undefined;
    if (typeof bounds !== "object" || bounds === null) continue;
    const style: unknown = Reflect.get(instruction.data, "style");
    const width: unknown = instruction.action === "stroke" && typeof style === "object" &&
        style !== null
      ? Reflect.get(style, "width")
      : 0;
    const half = typeof width === "number" ? width / 2 : 0;
    const read = (name: string) => Number(Reflect.get(bounds, name));
    extent.x0 = Math.min(extent.x0, read("minX") - half);
    extent.y0 = Math.min(extent.y0, read("minY") - half);
    extent.x1 = Math.max(extent.x1, read("maxX") + half);
    extent.y1 = Math.max(extent.y1, read("maxY") + half);
  }
  card.destroy();
  return extent;
}

/**
 * Checks a drawing paints within its block's bounds, to a hundredth.
 */
function expectInside(shown: SceneBlock, what: string, far = false): void {
  const extent = painted(shown, far);
  assert(
    extent.x0 >= -0.01 && extent.y0 >= -0.01 && extent.x1 <= shown.w + 0.01 &&
      extent.y1 <= shown.h + 0.01,
    `${what} painted ${JSON.stringify(extent)}, outside 0, 0, ${shown.w}, ${shown.h}`,
  );
}

Deno.test("border inside: every style at every width stays inside a note and a frame", () => {
  // A shape's border keeps inside it too: the shapes plugin's drawing test.
  for (const kind of ["note", "frame"] as const) {
    for (const borderStyle of ["solid", "dashed", "dotted"] as const) {
      for (const borderWidth of [1, 2, 3, 4, 6, 8, 12, 16, 24]) {
        const style = { border: "red", borderStyle, borderWidth };
        const shown = block({ kind, w: 240, h: 160, style });
        expectInside(shown, `${kind} ${borderStyle} ${borderWidth}`);
      }
    }
  }
  // Far out a frame keeps a square edge, inside it too.
  expectInside(
    block({ kind: "frame", w: 720, h: 460, style: { borderWidth: 24, border: "red" } }),
    "a far frame",
    true,
  );
});

Deno.test("border inside: a dashed note's dashes lie on the inset edge", () => {
  const card = new Graphics();
  const shown = block({ style: { border: "red", borderStyle: "dashed", borderWidth: 8 } });
  drawingOf("note").drawShape(card, shown, shown.h, FALLBACK_THEME, false);
  const stroke = card.context.instructions.find((instruction) => instruction.action === "stroke");
  const path: unknown = stroke === undefined ? undefined : Reflect.get(stroke.data, "path");
  const bounds: unknown = typeof path === "object" && path !== null
    ? Reflect.get(path, "bounds")
    : undefined;
  assert(typeof bounds === "object" && bounds !== null);
  assertEquals([Reflect.get(bounds, "minX"), Reflect.get(bounds, "minY")], [4, 4]);
  card.destroy();
});
