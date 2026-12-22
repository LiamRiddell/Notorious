/**
 * @module
 * An image in an image of the board (#1896, ADR-0098), painted from the images plugin's drawing by
 * the canvas's image export (`paintBlock`): the part its crop keeps fills its box, a circle crop
 * cuts the picture to its circle, a border insets it, a flip mirrors it, and an image whose picture
 * is not ready paints its placeholder, never a picture it has not got.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import { composePage } from "@notorious/app/page";
import {
  FALLBACK_THEME,
  type ImageContext,
  paintBlock,
  type SceneBlock,
} from "@notorious/canvas/plugin";
import { IMAGES_PAGE } from "../module.ts";

// The image export paints a block by its kind's drawing, which joins when the page is composed.
composePage([IMAGES_PAGE]);

/**
 * A 2D context that records each call that places a picture: its clips, mirrors and draws.
 */
function recordingContext(): ImageContext & {
  readonly calls: string[];
  readonly drawImage: (...values: unknown[]) => void;
} {
  const calls: string[] = [];
  const call = (name: string) => (...values: unknown[]) =>
    void calls.push(
      `${name}(${
        values.map((value) => typeof value === "object" ? "bitmap" : String(value)).join(",")
      })`,
    );
  return {
    calls,
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "top",
    beginPath: call("beginPath"),
    closePath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    quadraticCurveTo: () => undefined,
    bezierCurveTo: () => undefined,
    rect: () => undefined,
    roundRect: call("roundRect"),
    arc: () => undefined,
    ellipse: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    fillRect: () => undefined,
    fillText: () => undefined,
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: call("save"),
    restore: call("restore"),
    translate: call("translate"),
    rotate: () => undefined,
    scale: call("scale"),
    clip: call("clip"),
    drawImage: call("drawImage"),
  };
}

/**
 * The picture an export hands the painter for `block`: its decoded copy, or null for none.
 */
function shownImagePicture(block: SceneBlock) {
  const bitmap = block.picture?.bitmap ?? null;
  return bitmap === null ? null : { image: bitmap, width: bitmap.width, height: bitmap.height };
}

/**
 * An image of a 4,000 by 3,000 picture decoded to a 4 by 3 copy, as `fields` say.
 */
async function ready(fields: Partial<SceneBlock> = {}): Promise<SceneBlock> {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  return {
    id: "i1",
    kind: "image",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    image: { asset: `${"e".repeat(64)}.png`, width: 4_000, height: 3_000 },
    picture: { state: "ready", bitmap, url: "blob:x", color: 0x336699 },
    ...fields,
  };
}

Deno.test("image painted: the whole picture fills the box, unclipped, unmirrored", async () => {
  const block = await ready();
  const context = recordingContext();
  paintBlock(context, block, FALLBACK_THEME, null, shownImagePicture(block));
  assert(
    context.calls.includes("drawImage(bitmap,0,0,400,300)"),
    context.calls.join(),
  );
  assertEquals(context.calls.some((call) => call.startsWith("roundRect")), false);
  assertEquals(context.calls.some((call) => call.startsWith("scale")), false);
});

Deno.test("image painted: a crop draws only the part it keeps, into the whole box", async () => {
  const block = await ready({
    image: {
      asset: `${"e".repeat(64)}.png`,
      width: 4_000,
      height: 3_000,
      crop: { x: 0.25, y: 0, w: 0.5, h: 1 },
    },
  });
  const context = recordingContext();
  paintBlock(context, block, FALLBACK_THEME, null, shownImagePicture(block));
  // Of the 4 by 3 copy: its middle half across, all of it down, into the 400 by 300 box.
  assert(
    context.calls.includes("drawImage(bitmap,1,0,2,3,0,0,400,300)"),
    context.calls.join(),
  );
});

Deno.test("image painted: a circle crop clips to a circle, a border insets it, a flip mirrors it (#1896)", async () => {
  const asset = `${"e".repeat(64)}.png`;
  const block = await ready({
    w: 300,
    h: 300,
    style: { border: "blue", borderWidth: 10 },
    flipX: true,
    image: {
      asset,
      width: 4_000,
      height: 3_000,
      crop: { x: 0.125, y: 0, w: 0.75, h: 1, shape: "circle" },
    },
  });
  const context = recordingContext();
  paintBlock(context, block, FALLBACK_THEME, null, shownImagePicture(block));
  // The picture sits inside the 10 unit border and is cut to the circle less the border: 140.
  const clip = context.calls.indexOf("roundRect(10,10,280,280,140)");
  assert(clip >= 0, context.calls.join());
  assertEquals(context.calls[clip + 1], "clip()");
  // Mirrored about the picture's middle, then drawn: after the clip.
  const mirror = context.calls.indexOf("scale(-1,1)");
  assert(mirror > clip, context.calls.join());
  assert(
    context.calls.some((call) => call.startsWith("drawImage(bitmap,0.5,0,3,3,10,10,280,280)")),
  );
});

Deno.test("image painted: a picture not ready is painted as its placeholder, never a picture it has not got", async () => {
  const waiting = await ready({
    picture: { state: "loading", bitmap: null, url: null, color: null },
  });
  assertEquals(shownImagePicture(waiting), null);
  const context = recordingContext();
  paintBlock(context, waiting, FALLBACK_THEME, null, shownImagePicture(waiting));
  assertEquals(context.calls.some((call) => call.startsWith("drawImage")), false);
});
