/**
 * @module
 * An image's crop on the board (parity_09, ADR-0124): the picture sprite shows exactly the part of
 * the picture the crop keeps, in the picture's pixels, stretched over the block's box at the
 * picture's own scale; a crop moved over the picture with the box the same size shows the new
 * part, never the part drawn before; and a crop that is no crop at all is drawn as the whole
 * picture, never a broken frame.
 */
import { assert, assertEquals } from "@std/assert";
import { Sprite, Texture, TextureSource } from "pixi.js";
import { NO_STYLE } from "@notorious/model/blocks";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { type PictureSource, type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { type BlockDrawing, FALLBACK_DRAWING, type PicturePlace } from "../src/blocks/drawing.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A crop as shares of the picture.
 */
interface Part {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * A block `w` by `h` that the stand-in drawing shows `part` of its picture in.
 */
function blockOf(w: number, h: number): SceneBlock {
  return {
    id: "image",
    kind: "note",
    x: 0,
    y: 0,
    w,
    h,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
}

/**
 * A sprite whose drawing shows `crop.part` of a 400 by 300 picture over the whole block, and a
 * reader of the picture sprite it draws.
 */
async function croppedSprite(crop: { part: Part | undefined }) {
  // A one pixel bitmap stands for the picture; the texture the sprite reads is 400 by 300.
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const texture = new Texture({ source: new TextureSource({ width: 400, height: 300 }) });
  const picture = (block: SceneBlock, height: number): PicturePlace => ({
    x: 0,
    y: 0,
    w: block.w,
    h: height,
    alpha: 1,
    bitmap,
    ...(crop.part === undefined ? {} : { part: crop.part }),
  });
  // The drawing shows the crop asked for now, read again on every draw.
  const drawing: BlockDrawing = { ...FALLBACK_DRAWING, picture };
  const decoded: PictureSource = { texture: () => null, bitmap: () => texture };
  const sprite = new BlockSprite(blockOf(400, 300), drawing, FALLBACK_THEME, decoded);
  // The visible sprite that shows the picture's texture, whichever it is.
  const shown = (): Sprite => {
    const found = sprite.container.children.find((child) =>
      child instanceof Sprite && child.visible && child.texture.source === texture.source
    );
    assert(found instanceof Sprite, "the picture is shown");
    return found;
  };
  const close = () => {
    sprite.destroy();
    bitmap.close();
  };
  return { sprite, shown, close };
}

/**
 * The frame a sprite's texture shows, as plain numbers.
 */
function frameOf(sprite: Sprite): Part {
  const frame = sprite.texture.frame;
  return { x: frame.x, y: frame.y, w: frame.width, h: frame.height };
}

Deno.test("picture crop: each edge and corner shows the kept part in pixels at the picture's scale", async () => {
  const cases: readonly { readonly name: string; readonly part: Part }[] = [
    { name: "start edge", part: { x: 0.25, y: 0, w: 0.75, h: 1 } },
    { name: "end edge", part: { x: 0, y: 0, w: 0.5, h: 1 } },
    { name: "top edge", part: { x: 0, y: 0.2, w: 1, h: 0.8 } },
    { name: "bottom edge", part: { x: 0, y: 0, w: 1, h: 0.6 } },
    { name: "top start corner", part: { x: 0.1, y: 0.1, w: 0.9, h: 0.9 } },
    { name: "top end corner", part: { x: 0, y: 0.3, w: 0.4, h: 0.7 } },
    { name: "bottom end corner", part: { x: 0, y: 0, w: 0.5, h: 0.5 } },
    { name: "bottom start corner", part: { x: 0.5, y: 0, w: 0.5, h: 0.25 } },
  ];
  for (const { name, part } of cases) {
    const crop: { part: Part | undefined } = { part: undefined };
    const { sprite, shown, close } = await croppedSprite(crop);
    sprite.draw(blockOf(400, 300), [], FALLBACK_THEME, false);
    assertEquals(frameOf(shown()), { x: 0, y: 0, w: 400, h: 300 }, `${name}: whole first`);
    // The crop keeps the picture's scale: the box is the kept part's pixels, one unit each.
    crop.part = part;
    const w = part.w * 400;
    const h = part.h * 300;
    sprite.draw(blockOf(w, h), [], FALLBACK_THEME, false);
    const picture = shown();
    assertEquals(frameOf(picture), { x: part.x * 400, y: part.y * 300, w, h }, name);
    assertEquals(picture.width, w, `${name}: drawn the box's width`);
    assertEquals(picture.height, h, `${name}: drawn the box's height`);
    assertEquals(picture.scale.x, 1, `${name}: at the picture's own scale across`);
    assertEquals(picture.scale.y, 1, `${name}: at the picture's own scale down`);
    close();
  }
});

Deno.test("picture crop: a crop moved with the box the same size shows the new part", async () => {
  const crop: { part: Part | undefined } = { part: { x: 0, y: 0, w: 0.5, h: 0.5 } };
  const { sprite, shown, close } = await croppedSprite(crop);
  sprite.draw(blockOf(200, 150), [], FALLBACK_THEME, false);
  assertEquals(frameOf(shown()), { x: 0, y: 0, w: 200, h: 150 });
  crop.part = { x: 0.5, y: 0.5, w: 0.5, h: 0.5 };
  sprite.draw(blockOf(200, 150), [], FALLBACK_THEME, false);
  assertEquals(frameOf(shown()), { x: 200, y: 150, w: 200, h: 150 }, "the new part, not the old");
  // Taking the crop away with the box the same size shows the whole picture again.
  crop.part = undefined;
  sprite.draw(blockOf(200, 150), [], FALLBACK_THEME, false);
  assertEquals(frameOf(shown()), cutToShape(400, 300, 200, 150), "the whole picture, fitted");
  close();
});

Deno.test("picture crop: a crop that names no part of the picture is drawn whole, never broken", async () => {
  const hostile: readonly Part[] = [
    { x: Number.NaN, y: 0, w: 0.5, h: 0.5 },
    { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 1 },
    { x: -1, y: -1, w: 0.5, h: 0.5 },
    { x: 0.9, y: 0.9, w: 0.5, h: 0.5 },
    { x: 0, y: 0, w: 0, h: 0 },
  ];
  for (const part of hostile) {
    const crop: { part: Part | undefined } = { part };
    const { sprite, shown, close } = await croppedSprite(crop);
    sprite.draw(blockOf(400, 300), [], FALLBACK_THEME, false);
    const frame = frameOf(shown());
    assert(
      frame.x >= 0 && frame.y >= 0 && frame.x + frame.w <= 400 && frame.y + frame.h <= 300 &&
        frame.w >= 1 && frame.h >= 1,
      `${JSON.stringify(part)}: the frame stays inside the picture, got ${JSON.stringify(frame)}`,
    );
    close();
  }
});

/**
 * The part of a picture cut to a box's shape, centered, as the sprite fits a picture with no crop.
 */
function cutToShape(width: number, height: number, w: number, h: number): Part {
  const scale = Math.max(w / width, h / height);
  const cutW = w / scale;
  const cutH = h / scale;
  return { x: (width - cutW) / 2, y: (height - cutH) / 2, w: cutW, h: cutH };
}
