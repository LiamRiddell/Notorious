/**
 * @module
 * A sprite's other pictures (#1411): a kind whose drawing hands `pictures` (the tables plugin's
 * row covers) gets a picture sprite for each place, none far out, the same sprites when drawn
 * again, and one hidden for each place taken away. The tables plugin's own test proves its
 * drawing hands a place for each cover; this one proves the sprite shows what it is handed,
 * whichever plugin's drawing hands it, so the canvas needs no plugin to test it.
 */
import { assertEquals } from "@std/assert";
import { Sprite, Texture } from "pixi.js";
import { NO_STYLE } from "@notorious/model/blocks";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { type PictureSource, type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { type BlockDrawing, FALLBACK_DRAWING, type PicturePlace } from "../src/blocks/drawing.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A card `count` hundred units wide, so the stand-in drawing hands it `count` pictures.
 */
function cardOf(count: number): SceneBlock {
  return {
    id: "c",
    kind: "note",
    x: 0,
    y: 0,
    w: count * 100,
    h: 4_000,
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

Deno.test("a sprite shows a picture per place its drawing hands, hides them far out, and keeps its sprites", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const places = (block: SceneBlock): readonly PicturePlace[] =>
    Array.from({ length: Math.round(block.w / 100) }, (_, at) => ({
      x: at * 100,
      y: 0,
      w: 90,
      h: 60,
      alpha: 1,
      bitmap,
    }));
  const drawing: BlockDrawing = { ...FALLBACK_DRAWING, pictures: places };
  const decoded: PictureSource = { texture: () => null, bitmap: () => Texture.WHITE };
  const sprite = new BlockSprite(cardOf(3), drawing, FALLBACK_THEME, decoded);
  const shown = () =>
    sprite.container.children.filter((child) => child instanceof Sprite && child.visible);
  sprite.draw(cardOf(3), [], FALLBACK_THEME, false);
  assertEquals(shown().length, 3);
  const first = shown()[0];
  sprite.draw(cardOf(3), [], FALLBACK_THEME, false);
  assertEquals(shown()[0], first, "drawn again, the same sprites");
  // Far out the drawing's tile alone is drawn.
  sprite.draw(cardOf(3), [], FALLBACK_THEME, false, true);
  assertEquals(shown().length, 0);
  // A place taken away hides its sprite.
  sprite.draw(cardOf(1), [], FALLBACK_THEME, false);
  assertEquals(shown().length, 1);
  sprite.destroy();
  bitmap.close();
});
