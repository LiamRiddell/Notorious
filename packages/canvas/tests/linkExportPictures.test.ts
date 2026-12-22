/**
 * @module
 * The link kinds' pictures in an image of blocks (#1881): where a link card's kept picture goes
 * and how it is cropped, its title moved under it, a board link's preview painted where the middle
 * drawing places it, grayed for a deleted board and left out for a missing one. Hostile sizes,
 * a picture with no size, a context that draws no images and other kinds paint nothing.
 */
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import { LINK_CARD_PICTURE_HEIGHT, LINK_CARD_SIZE, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FALLBACK_LINK_TOKENS } from "../src/linkTokens.ts";
import {
  LINK_CARD_PICTURE_INSET,
  linkCardPicturePlace,
  paintBoardLinkPreview,
  paintLinkCardPicture,
} from "../src/linkExportPictures.ts";
import { paintBlock, type PaintingContext } from "../src/selectionImage.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import type { SceneLink } from "../src/linkLook.ts";

/**
 * Sizes no card is drawn at.
 */
const HOSTILE_SIZES = [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

const BITMAP = await createImageBitmap(new ImageData(4, 3));

/**
 * A link card with its defaults filled in, tall enough for a picture.
 */
function card(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "c1",
    kind: "linkCard",
    x: 0,
    y: 0,
    w: LINK_CARD_SIZE.w,
    h: LINK_CARD_PICTURE_HEIGHT,
    title: "Flights to Lisbon",
    text: "",
    href: "https://example.com/flights",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A board link in `state` with a preview of two tiles.
 */
function boardLink(state: SceneLink["state"], preview = true): SceneBlock {
  // A sticky-toned tile and a plain one, in the preview frame's units.
  return card({
    id: "l1",
    kind: "boardLink",
    w: 320,
    h: 240,
    title: "",
    link: {
      state,
      name: "Trip",
      project: null,
      preview: preview
        ? {
          key: "k",
          tiles: [{ x: 8, y: 8, w: 40, h: 30, tone: "amber" }, {
            x: 60,
            y: 20,
            w: 50,
            h: 40,
            tone: "neutral",
          }],
        }
        : null,
    },
  });
}

/**
 * A 2D context that records each call, and the opacity each fill was made at.
 */
function recording(drawsImages = true): PaintingContext & {
  readonly calls: string[];
  readonly alphas: number[];
} {
  const calls: string[] = [];
  const alphas: number[] = [];
  const call = (name: string) => (...values: unknown[]) =>
    void calls.push(`${name}(${values.map((value) => String(value)).join(",")})`);
  // The fields a painter sets, kept as set; each call recorded, and each fill's opacity.
  const context = {
    calls,
    alphas,
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt" as const,
    lineJoin: "miter" as const,
    font: "",
    textAlign: "left" as const,
    textBaseline: "top" as const,
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    // Paths, recorded by name.
    beginPath: call("beginPath"),
    closePath: call("closePath"),
    moveTo: call("moveTo"),
    lineTo: call("lineTo"),
    quadraticCurveTo: call("quadraticCurveTo"),
    bezierCurveTo: call("bezierCurveTo"),
    rect: call("rect"),
    roundRect: call("roundRect"),
    arc: call("arc"),
    ellipse: call("ellipse"),
    fill: call("fill"),
    stroke: call("stroke"),
    fillRect: (...values: unknown[]) => {
      alphas.push(context.globalAlpha);
      call("fillRect")(...values);
    },
    fillText: call("fillText"),
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: call("save"),
    restore: call("restore"),
    translate: call("translate"),
    rotate: call("rotate"),
    scale: call("scale"),
    clip: call("clip"),
  };
  // The same object either way, so the opacity a fill reads is the one the painter set.
  return drawsImages ? Object.assign(context, { drawImage: call("drawImage") }) : context;
}

Deno.test("link export pictures: a tall card's picture sits at its top inside space-2, 4:3", () => {
  const place = linkCardPicturePlace(card());
  const w = LINK_CARD_SIZE.w - LINK_CARD_PICTURE_INSET * 2;
  assertEquals(place, { x: 8, y: 8, w, h: w * 0.75 });
});

Deno.test("link export pictures: no place for a short card, an embed or another kind", () => {
  assertEquals(linkCardPicturePlace(card({ h: LINK_CARD_SIZE.h })), null, "stored before pictures");
  const embed = card({
    href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    style: { linkView: "embed" },
  });
  assertEquals(linkCardPicturePlace(embed), null, "an embed keeps its own still");
  assertEquals(linkCardPicturePlace(card({ kind: "sticky" })), null);
  for (const edge of HOSTILE_SIZES) {
    assertEquals(linkCardPicturePlace(card({ w: edge })), null, `w ${String(edge)}`);
    assertEquals(linkCardPicturePlace(card({ h: edge })), null, `h ${String(edge)}`);
  }
});

Deno.test("link export pictures: the picture covers its place, cropped, never stretched", () => {
  const context = recording();
  const bottom = paintLinkCardPicture(context, card(), {
    image: BITMAP,
    width: 400,
    height: 100,
  });
  const place = linkCardPicturePlace(card());
  assertEquals(bottom, (place?.y ?? 0) + (place?.h ?? 0));
  const drawn = context.calls.find((call) => call.startsWith("drawImage("));
  assert(drawn !== undefined, "the picture is drawn");
  // A wide picture keeps its full height and a 4:3 middle part of its width.
  const values = drawn.slice("drawImage(".length, -1).split(",").slice(1).map(Number);
  const [x = 0, y = 0, w = 0, h = 0] = values;
  assertAlmostEquals(w, 100 * 4 / 3);
  assertAlmostEquals(x, (400 - w) / 2);
  assertEquals([y, h], [0, 100]);
  assert(context.calls.includes("clip()"), "clipped to its rounded place");
  assert(context.calls.some((call) => call.startsWith("roundRect(8,8,")));
});

Deno.test("link export pictures: nothing for a picture with no size or a context with no images", () => {
  for (const size of [0, -1, Number.NaN, Number.POSITIVE_INFINITY * -1]) {
    const context = recording();
    assertEquals(
      paintLinkCardPicture(context, card(), { image: BITMAP, width: size, height: 9 }),
      0,
    );
    assertEquals(context.calls, []);
  }
  const plain = recording(false);
  assertEquals(paintLinkCardPicture(plain, card(), { image: BITMAP, width: 4, height: 3 }), 0);
  assertEquals(plain.calls, []);
  const short = recording();
  const shortCard = card({ h: LINK_CARD_SIZE.h });
  assertEquals(paintLinkCardPicture(short, shortCard, { image: BITMAP, width: 4, height: 3 }), 0);
});

Deno.test("link export pictures: a painted card's title moves under its picture", () => {
  const without = recording();
  paintBlock(without, card(), FALLBACK_THEME);
  const withPicture = recording();
  paintBlock(withPicture, card(), FALLBACK_THEME, null, { image: BITMAP, width: 4, height: 3 });
  const title = (calls: readonly string[]) =>
    calls.find((call) => call.startsWith("fillText(Flights to Lisbon"));
  assert(title(without.calls) !== undefined && title(withPicture.calls) !== undefined);
  assertFalse(without.calls.some((call) => call.startsWith("drawImage(")));
  assert(withPicture.calls.some((call) => call.startsWith("drawImage(")));
  const place = linkCardPicturePlace(card());
  assert(withPicture.calls.includes(`translate(0,${(place?.y ?? 0) + (place?.h ?? 0)})`));
});

Deno.test("link export pictures: a board link's preview is painted, grayed when deleted", () => {
  const ok = recording();
  assert(paintBoardLinkPreview(ok, boardLink("ok"), FALLBACK_THEME));
  // The frame's ground and each of the two tiles.
  assertEquals(ok.calls.filter((call) => call.startsWith("fillRect(")).length, 3);
  assert(ok.alphas.every((alpha) => alpha > 0.3), "whole");
  const deleted = recording();
  assert(paintBoardLinkPreview(deleted, boardLink("deleted"), FALLBACK_THEME));
  assertEquals(deleted.alphas[0], FALLBACK_LINK_TOKENS.dimmed, "grayed as the board draws it");
});

Deno.test("link export pictures: no preview for a missing board, one linking here or none", () => {
  for (const state of ["missing", "self", "hidden"] as const) {
    const context = recording();
    assertFalse(paintBoardLinkPreview(context, boardLink(state), FALLBACK_THEME), state);
    assertEquals(context.calls, []);
  }
  const bare = recording();
  assertFalse(paintBoardLinkPreview(bare, boardLink("ok", false), FALLBACK_THEME));
  assertFalse(paintBoardLinkPreview(bare, card(), FALLBACK_THEME), "a link card has no board");
  assertEquals(bare.calls, []);
});

Deno.test("link export pictures: a whole board link block is painted with its preview", () => {
  const context = recording();
  paintBlock(context, boardLink("ok"), FALLBACK_THEME);
  assert(context.calls.some((call) => call.startsWith("fillText(Trip")), "its name");
  assert(context.calls.filter((call) => call.startsWith("fillRect(")).length >= 3, "its tiles");
});
