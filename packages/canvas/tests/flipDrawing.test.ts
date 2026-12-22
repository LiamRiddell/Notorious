/**
 * @module
 * Flipped blocks on the canvas (#163, ADR-0218): a flipped block's picture is mirrored in the same
 * place, and back again, and a flip is a change of drawing. A flipped shape's mirrored outline,
 * text box, hits and image export are the shapes plugin's drawing's
 * (`packages/plugin-shapes/tests/shapeFlip.test.ts`).
 */
import { assert, assertEquals } from "@std/assert";
import { Sprite, Texture } from "pixi.js";
import { NO_STYLE } from "@notorious/model/blocks";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import {
  type PictureSource,
  sameDrawing,
  type SceneBlock,
} from "../src/blockSprite/spriteTypes.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import type { BlockDrawing } from "../src/blocks/drawing.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A 200 by 100 triangle at the origin, flipped as `fields` say.
 */
function triangle(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "Up",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: { ...NO_STYLE, shape: "triangle" },
    ...fields,
  };
}

Deno.test("flip drawing: a flip is a change of drawing, a move is not", () => {
  const look = { results: [], theme: FALLBACK_THEME, showText: true };
  const upright = triangle();
  assert(sameDrawing({ ...look, block: upright }, { ...look, block: { ...upright, x: 50 } }));
  assert(!sameDrawing({ ...look, block: upright }, { ...look, block: triangle({ flipX: true }) }));
  assert(!sameDrawing({ ...look, block: upright }, { ...look, block: triangle({ flipY: true }) }));
});

/**
 * A picture source that has every picture decoded, as one white texture.
 */
const DECODED: PictureSource = {
  texture: () => null,
  bitmap: () => Texture.WHITE,
};

/**
 * The sprite's picture, which a shown image has.
 */
function pictureOf(sprite: BlockSprite): Sprite {
  const picture = sprite.container.children.find((child) => child instanceof Sprite);
  if (!(picture instanceof Sprite)) throw new Error("no picture drawn");
  return picture;
}

Deno.test("flip drawing: a flipped picture is mirrored in the same place, and back again", async () => {
  // An image showing a decoded picture, flipped as each draw says.
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const image = (fields: Partial<SceneBlock> = {}): SceneBlock => ({
    ...triangle(),
    kind: "image",
    style: NO_STYLE,
    text: "",
    image: { asset: `${"e".repeat(64)}.png`, width: 4, height: 3 },
    picture: { state: "ready", bitmap, url: "blob:x", color: 0x336699 },
    ...fields,
  });
  // The image kind is the images plugin's (ADR-0388); a drawing that shows a picture as its
  // drawing does, filling its box and mirrored as the block is flipped, stands in for it here.
  const shown: BlockDrawing = {
    ...drawingOf("image"),
    picture: (block, height) => ({
      x: 0,
      y: 0,
      w: block.w,
      h: height,
      alpha: 1,
      bitmap,
      ...(block.flipX === true ? { flipX: true } : {}),
      ...(block.flipY === true ? { flipY: true } : {}),
    }),
  };
  const sprite = new BlockSprite(image(), shown, FALLBACK_THEME, DECODED);
  sprite.draw(image(), [], FALLBACK_THEME, true);
  const picture = pictureOf(sprite);
  assert(picture.scale.x > 0 && picture.scale.y > 0);
  assertEquals([picture.x, picture.y], [0, 0]);
  sprite.draw(image({ flipX: true, flipY: true }), [], FALLBACK_THEME, true);
  assert(picture.scale.x < 0 && picture.scale.y < 0, "mirrored both ways");
  assertEquals([picture.x, picture.y], [200, 100], "drawn from its far corner");
  assertEquals([Math.abs(picture.width), Math.abs(picture.height)], [200, 100]);
  sprite.draw(image(), [], FALLBACK_THEME, true);
  assert(picture.scale.x > 0 && picture.scale.y > 0, "back the right way round");
  assertEquals([picture.x, picture.y], [0, 0]);
  sprite.destroy();
  bitmap.close();
});
