/**
 * @module
 * Turned blocks on the canvas (ADR-0104): the sprite turns about its middle without drawing again
 * and goes back upright, a clip mask stays upright on a turned block, the card's clip-path turns
 * back into its frame, the image export bounds it by the upright box, the marquee takes a turned block
 * by its outline, and a connector end snaps to a turned outline.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NO_STYLE, turnPoint } from "@notorious/model/blocks";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { clipPathOf } from "../src/frameClip.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { blocksBounds, imageClips } from "../src/selectionImage.ts";
import { marqueeHits } from "../src/selectionGeometry.ts";
import { snapEnd } from "../src/connectorSnap.ts";

/**
 * A 200 by 200 shape at the origin, turned `rotation` degrees.
 */
function shape(rotation?: number, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(rotation === undefined ? {} : { rotation }),
    ...fields,
  };
}

Deno.test("rotation drawing: a sprite turns about its middle, moves without drawing, and comes back upright", () => {
  const turned = shape(90);
  const sprite = new BlockSprite(turned, drawingOf("shape"), FALLBACK_THEME);
  sprite.draw(turned, [], FALLBACK_THEME, false);
  const { container } = sprite;
  assertAlmostEquals(container.rotation, Math.PI / 2, 1e-12);
  assertEquals([container.pivot.x, container.pivot.y], [100, 100]);
  assertEquals([container.position.x, container.position.y], [100, 100]);
  // Its middle stays where it is drawn: the pivot lands on the position.
  const moved = { ...turned, x: 50, rotation: 30 };
  sprite.draw(moved, [], FALLBACK_THEME, false);
  assertEquals([container.position.x, container.position.y], [150, 100]);
  assertAlmostEquals(container.rotation, Math.PI / 6, 1e-12);
  const upright = shape(undefined, { x: 10, y: 20 });
  sprite.draw(upright, [], FALLBACK_THEME, false);
  assertEquals(container.rotation, 0);
  assertEquals([container.pivot.x, container.pivot.y], [0, 0]);
  assertEquals([container.position.x, container.position.y], [10, 20]);
  // A turn that is no number, or a whole turn, draws upright.
  for (const rotation of [NaN, Infinity, 360]) {
    sprite.draw(shape(rotation), [], FALLBACK_THEME, false);
    assertEquals(container.rotation, 0, String(rotation));
  }
  sprite.destroy();
});

Deno.test("rotation drawing: a clip mask on a turned block turns back, so it stays upright", () => {
  const turned = shape(45);
  const sprite = new BlockSprite(turned, drawingOf("shape"), FALLBACK_THEME);
  sprite.draw(turned, [], FALLBACK_THEME, false);
  sprite.clipTo({ x: 0, y: 0, w: 100, h: 300 }, turned, 45);
  const mask = sprite.container.mask;
  assert(mask !== null && typeof mask === "object" && "rotation" in mask);
  assertAlmostEquals(Number(mask.rotation), -Math.PI / 4, 1e-12);
  sprite.clipTo({ x: 0, y: 0, w: 100, h: 300 }, turned, 0);
  assertEquals(Number(mask.rotation), 0);
  sprite.clipTo(null, turned);
  assertEquals(sprite.container.mask ?? null, null);
  sprite.destroy();
});

Deno.test("rotation drawing: a turned card's clip-path is its clip turned back, as a polygon", () => {
  const box = { x: 0, y: 0, w: 200, h: 200 };
  assertEquals(clipPathOf(box, { x: 0, y: 0, w: 100, h: 200 }), "inset(0px 100px 0px 0px)");
  const turned = clipPathOf(box, { x: 0, y: 0, w: 100, h: 200 }, 90);
  assert(turned?.startsWith("polygon("), turned);
  // A quarter turn back: the left half of the screen is the card's bottom half.
  const points = (turned ?? "").slice(8, -1).split(", ").map((pair) =>
    pair.split(" ").map((value) => Math.round(parseFloat(value)))
  );
  assertEquals(points, [[0, 200], [0, 100], [200, 100], [200, 200]]);
  assertEquals(clipPathOf(box, undefined, 90), undefined);
  assertEquals(clipPathOf(box, { x: NaN, y: 0, w: 10, h: 10 }, 30), "inset(50%)");
});

Deno.test("rotation drawing: the image bounds a turned block by the upright box around it and paints it turned", () => {
  const bounds = blocksBounds([shape(45)]);
  assert(bounds !== null);
  assertAlmostEquals(bounds.x, 100 - 100 * Math.SQRT2, 1e-9);
  assertAlmostEquals(bounds.w, 200 * Math.SQRT2, 1e-9);
  // Inside a clipping frame, a turned block is cut by the box around it.
  const frame = { ...shape(undefined, { id: "f", kind: "frame", w: 150, h: 400 }), clip: true };
  const clips = imageClips([frame, shape(45, { parent: "f" })]);
  const cut = clips.get("s1");
  assert(cut !== undefined && cut !== null);
  assertAlmostEquals(cut.x, 0, 1e-9);
  assertEquals(cut.w, 150);
});

Deno.test("rotation drawing: the marquee takes a turned block only where its outline is", () => {
  const corner = { x: -40, y: -40, w: 45, h: 45 };
  const candidate = {
    id: "s1",
    rect: { x: 0, y: 0, w: 200, h: 200, rotation: 45 },
    rule: "touch" as const,
  };
  assertEquals(marqueeHits(corner, [candidate]), []);
  assertEquals(marqueeHits({ x: 90, y: -50, w: 20, h: 20 }, [candidate]), ["s1"]);
  assertEquals(marqueeHits(corner, [{ ...candidate, rect: { x: 0, y: 0, w: 200, h: 200 } }]), [
    "s1",
  ]);
});

Deno.test("rotation drawing: a connector end snaps to a turned outline and its turned sides", () => {
  const block = { kind: "shape", x: 0, y: 0, w: 200, h: 200, rotation: 90, style: NO_STYLE };
  // The block's right side, a quarter turn on, is at the bottom middle.
  const side = snapEnd("s1", block, { x: 100, y: 205 }, 1, false);
  assert(side !== null);
  assertEquals(side.anchor, "right");
  // An exact point keeps its fractions in the block's own frame.
  const exact = snapEnd("s1", block, { x: 30, y: 203 }, 1, true);
  assert(exact !== null && typeof exact.anchor === "object");
  const point = turnPoint(
    { x: exact.anchor.x * 200, y: exact.anchor.y * 200 },
    { x: 100, y: 100 },
    90,
  );
  assertAlmostEquals(point.x, exact.point.x, 1e-2);
  assertAlmostEquals(point.y, exact.point.y, 1e-2);
});
