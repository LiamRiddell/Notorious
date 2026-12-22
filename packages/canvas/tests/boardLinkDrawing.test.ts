/**
 * @module
 * Tests for how the canvas draws a board link card (ADR-0072, sub-board-links.md, Rendering):
 * the far tile, the middle level's name and preview, each state's line, the names a vault may
 * hold drawn as plain text, the preview laid out once and cropped without stretching, and the
 * preview textures painted lazily, at most one a frame, shared by every card showing one board.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { Graphics, Sprite, Text, Texture } from "pixi.js";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, reportsOf, TEXT_EDGES } from "#test-kit";
import {
  BOARD_LINK,
  DELETED_BOARD_TEXT,
  HIDDEN_BOARD_TEXT,
  type LinkState,
  MISSING_BOARD_TEXT,
  NO_STYLE,
  SELF_LINK_TEXT,
  UNNAMED_BOARD_TEXT,
} from "@notorious/model/blocks";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import {
  type PictureSource,
  sameDrawing,
  type SceneBlock,
} from "../src/blockSprite/spriteTypes.ts";
import {
  BOARD_LINK_DRAWING,
  LINK_PREVIEW_TOP,
  linkCaption,
  linkPicture,
} from "../src/blocks/boardLink.ts";
import { FALLBACK_LINK_TOKENS } from "../src/linkTokens.ts";
import {
  cropToFit,
  layoutPreview,
  type LinkPreview,
  MAX_PREVIEW_TILES,
  MAX_SHOWN_NAME,
  plainName,
  PREVIEW_FRAME,
  type SceneLink,
} from "../src/linkLook.ts";
import { CARD_PADDING } from "../src/blocks/drawing.ts";
import { PreviewTextures } from "../src/previewTextures.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A preview of two tiles, a note and a sticky.
 */
const PREVIEW = layoutPreview("01JB8Q00000000000000000BGT", [
  { x: 0, y: 0, w: 50, h: 60, tone: "neutral" },
  { x: 60, y: 10, w: 40, h: 40, tone: "amber" },
]);

/**
 * A look in a state, named Budget, with the preview.
 */
function look(state: LinkState, name = "Budget"): SceneLink {
  return Object.freeze({ state, name, project: null, preview: PREVIEW });
}

/**
 * A board link card, 320 by 220, with a look.
 */
function card(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "l1",
    kind: "boardLink",
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    target: "01JB8Q00000000000000000BGT",
    link: look("ok"),
    ...fields,
  };
}

/**
 * A picture source that has every preview painted, as one white texture, and counts its asks.
 */
function paintedSource(): PictureSource & { asked: number } {
  const source = {
    asked: 0,
    texture: (): Texture => {
      source.asked++;
      return Texture.WHITE;
    },
    bitmap: (): Texture | null => null,
  };
  return source;
}

/**
 * The sprite's children by type: its shape, its title, and its picture when it has one.
 */
function partsOf(sprite: BlockSprite): { title: Text; picture: Sprite | undefined } {
  const children = sprite.container.children;
  const title = children.find((child) => child instanceof Text);
  if (!(title instanceof Text)) throw new Error("the sprite has no title");
  const picture = children.find((child) => child instanceof Sprite && !(child instanceof Text));
  return { title, picture: picture instanceof Sprite ? picture : undefined };
}

Deno.test("board link drawing: far out a tile in its fill, close up a card with a hairline", () => {
  for (const far of [true, false]) {
    const shape = new Graphics();
    BOARD_LINK_DRAWING.drawShape(shape, card(), 220, FALLBACK_THEME, far);
    const actions = shape.context.instructions.map((instruction) => instruction.action);
    assertEquals(actions, far ? ["fill"] : ["fill", "stroke"], far ? "far" : "near");
    shape.destroy();
  }
  assertFalse(BOARD_LINK_DRAWING.clickEdits, "a click selects; the Open arrow opens");
  assertEquals(BOARD_LINK_DRAWING.originalSize(card()), null);
});

Deno.test("board link drawing: the middle level draws the name and the preview under it", () => {
  const pictures = paintedSource();
  const sprite = new BlockSprite(card(), BOARD_LINK_DRAWING, FALLBACK_THEME, pictures);
  sprite.draw(card(), [], FALLBACK_THEME, true, false);
  const { title, picture } = partsOf(sprite);
  assertEquals(title.text, "Budget");
  assert(title.visible);
  assert(picture?.visible === true, "the preview is drawn");
  assertEquals([picture.x, picture.y], [CARD_PADDING, LINK_PREVIEW_TOP]);
  assertEquals([picture.width, picture.height], [
    320 - CARD_PADDING * 2,
    220 - LINK_PREVIEW_TOP - CARD_PADDING,
  ]);
  // Far out the tile alone: no picture, and the preview is not even asked for.
  const asked = pictures.asked;
  sprite.draw(card(), [], FALLBACK_THEME, false, true);
  assertFalse(partsOf(sprite).picture?.visible === true);
  assertEquals(pictures.asked, asked);
  sprite.destroy();
});

Deno.test("board link drawing: each state says what it is, and only a board shows its preview", () => {
  const rows = (["ok", "deleted", "missing", "self", "hidden"] as const).map((state) => {
    const block = card({ link: look(state) });
    const place = linkPicture(block, 220);
    return [state, linkCaption(block)?.text, place?.alpha ?? null];
  });
  assertEquals(rows, [
    ["ok", "Budget", 1],
    ["deleted", DELETED_BOARD_TEXT, FALLBACK_LINK_TOKENS.dimmed],
    ["missing", MISSING_BOARD_TEXT, null],
    ["self", SELF_LINK_TEXT, null],
    ["hidden", HIDDEN_BOARD_TEXT, null],
  ]);
  // A card the page has not resolved yet draws no line and no picture.
  const { link: _link, ...unknown } = card();
  assertEquals(linkCaption(unknown), null);
  assertEquals(linkPicture(unknown, 220), null);
  assertEquals(BOARD_LINK_DRAWING.textLook(unknown, FALLBACK_THEME), { title: null, body: null });
  // A state's line is drawn lighter than a name.
  const name = BOARD_LINK_DRAWING.textLook(card(), FALLBACK_THEME).title?.alpha ?? 0;
  const state = BOARD_LINK_DRAWING.textLook(card({ link: look("missing") }), FALLBACK_THEME).title
    ?.alpha ?? 1;
  assert(state < name);
});

Deno.test("board link drawing: a card too small or with no tiles shows its name alone", () => {
  assertEquals(linkPicture(card({ w: 40 }), 220), null);
  assertEquals(linkPicture(card(), 60), null);
  assertEquals(linkPicture(card({ link: { ...look("ok"), preview: null } }), 220), null);
  for (const side of NUMERIC_EDGES) {
    // Whatever the size, a place is a size or nothing, and nothing throws.
    const place = linkPicture(card({ w: side, h: side }), side);
    if (place !== null) assert(place.w > 0 && place.h > 0, String(side));
  }
});

Deno.test("board link drawing: names of zero-width, direction marks and markup are plain text", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["​‌‍﻿", UNNAMED_BOARD_TEXT],
    ["", UNNAMED_BOARD_TEXT],
    ["   ", UNNAMED_BOARD_TEXT],
    ["‮Budget‬", "Budget"],
    ["⁦Trip⁩ plan", "Trip plan"],
    ["<script>alert(1)</script>", "<script>alert(1)</script>"],
    ["<img src=x onerror=alert(1)>", "<img src=x onerror=alert(1)>"],
    ["Line\nbreak\u0007", "Linebreak"],
    [
      "\u{1F469}\u200d\u{1F469}\u200d\u{1F467} family",
      "\u{1F469}\u200d\u{1F469}\u200d\u{1F467} family",
    ],
  ];
  for (const [name, shown] of cases) {
    const caption = linkCaption(card({ link: look("ok", name) }));
    assertEquals(caption?.text, shown, JSON.stringify(name));
    const sprite = new BlockSprite(card(), BOARD_LINK_DRAWING, FALLBACK_THEME, paintedSource());
    sprite.draw(card({ link: look("ok", name) }), [], FALLBACK_THEME, true, false);
    assertEquals(partsOf(sprite).title.text, shown, "drawn as the text itself");
    sprite.destroy();
  }
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    // Every name is drawn as some text, never throwing, never longer than a card shows.
    assert([...plainName(word)].length <= MAX_SHOWN_NAME);
  }
  assertEquals([...plainName("x".repeat(10_000))].length, MAX_SHOWN_NAME);
  assertEquals(
    plainName("\u{1F600}".repeat(300)),
    "\u{1F600}".repeat(MAX_SHOWN_NAME),
    "never a half pair",
  );
  for (const value of [null, undefined, 3, {}, []]) assertEquals(plainName(value), "");
});

Deno.test("board link drawing: a renamed board draws its card again; an unchanged look does not", () => {
  const before = card();
  const drawn = { results: [], theme: FALLBACK_THEME, showText: true };
  assert(sameDrawing({ ...drawn, block: before }, { ...drawn, block: { ...before } }));
  const renamed = { ...before, link: look("ok", "Budget 2026") };
  assertFalse(sameDrawing({ ...drawn, block: before }, { ...drawn, block: renamed }));
  const sprite = new BlockSprite(before, BOARD_LINK_DRAWING, FALLBACK_THEME, paintedSource());
  sprite.draw(before, [], FALLBACK_THEME, true, false);
  sprite.draw(renamed, [], FALLBACK_THEME, true, false);
  assertEquals(partsOf(sprite).title.text, "Budget 2026");
  sprite.draw({ ...before, link: look("deleted") }, [], FALLBACK_THEME, true, false);
  assertEquals(partsOf(sprite).title.text, DELETED_BOARD_TEXT);
  assertEquals(partsOf(sprite).picture?.alpha, FALLBACK_LINK_TOKENS.dimmed, "the preview grayed");
  sprite.draw({ ...before, link: look("missing") }, [], FALLBACK_THEME, true, false);
  assertFalse(partsOf(sprite).picture?.visible === true, "no preview for a board not found");
  sprite.draw(before, [], FALLBACK_THEME, true, false);
  assertEquals(partsOf(sprite).title.text, "Budget", "restored");
  assert(partsOf(sprite).picture?.visible === true);
  sprite.destroy();
});

Deno.test("board link drawing: a preview waits for its texture and shows once painted", () => {
  const textures = new PreviewTextures(FALLBACK_THEME, () => Texture.WHITE);
  const sprite = new BlockSprite(card(), BOARD_LINK_DRAWING, FALLBACK_THEME, textures);
  sprite.draw(card(), [], FALLBACK_THEME, true, false);
  assertFalse(partsOf(sprite).picture?.visible === true, "nothing until painted");
  assert(textures.pending);
  assertEquals(textures.paintNext(), ["l1"], "the card waiting is told");
  assertFalse(textures.pending);
  sprite.draw(card(), [], FALLBACK_THEME, true, false);
  assert(partsOf(sprite).picture?.visible === true, "the same drawing shows the texture now");
  sprite.destroy();
});

Deno.test("preview layout: tiles land in the frame's inset, hostile values kept in range", () => {
  const { width, height, inset } = PREVIEW_FRAME;
  assertEquals(width / height, 1.6, "16 by 10, as the vault home's cards");
  const preview = layoutPreview("board", [
    { x: 0, y: 0, w: 100, h: 100, tone: "blue" },
    { x: Number.NaN, y: -5, w: 1e9, h: 50, tone: "__proto__" },
    { x: 100, y: 100, w: 10, h: 10, tone: "amber" },
    { x: 20, y: 20, w: 0, h: 10, tone: "amber" },
    { x: 10, y: 10, w: Number.POSITIVE_INFINITY, h: -3, tone: "neutral" },
  ]);
  assertEquals(preview?.tiles.length, 2, "tiles with no area left are dropped");
  assertEquals(preview?.tiles[0], {
    x: inset,
    y: inset,
    w: width - inset * 2,
    h: height - inset * 2,
    tone: "blue",
  });
  assertEquals(preview?.tiles[1]?.tone, "neutral", "an unknown tone reads as plain");
  for (const tile of preview?.tiles ?? []) {
    assert(tile.x >= inset && tile.x + tile.w <= width - inset + 1e-9);
    assert(tile.y >= inset && tile.y + tile.h <= height - inset + 1e-9);
  }
  assertEquals(layoutPreview("board", []), null);
  const many = Array.from({ length: 1_000 }, () => ({ x: 1, y: 1, w: 1, h: 1, tone: "neutral" }));
  assertEquals(layoutPreview("board", many)?.tiles.length, MAX_PREVIEW_TILES);
  // The key follows the tiles, so a board whose blocks moved is painted again.
  const moved = layoutPreview("board", [{ x: 5, y: 0, w: 100, h: 100, tone: "blue" }]);
  assert(preview !== null && moved !== null && preview.key !== moved.key);
});

Deno.test("preview crop: the part of the frame that fills a place, never stretched", () => {
  const wide = cropToFit(160, 100, 320, 100);
  assertEquals(wide, { x: 0, y: 25, w: 160, h: 50 });
  const tall = cropToFit(160, 100, 100, 200);
  assertEquals(tall, { x: 55, y: 0, w: 50, h: 100 });
  for (const crop of [wide, tall, cropToFit(160, 100, 292, 148)]) {
    assert(crop.x >= 0 && crop.y >= 0 && crop.x + crop.w <= 160 && crop.y + crop.h <= 100);
  }
  // The crop keeps the place's shape: drawn at the place's size it is not stretched.
  const place = { w: 292, h: 148 };
  const crop = cropToFit(160, 100, place.w, place.h);
  assert(Math.abs(crop.w / crop.h - place.w / place.h) < 1e-9);
  for (const side of NUMERIC_EDGES) {
    assertEquals(cropToFit(160, 100, side, 100).w > 0, true, String(side));
  }
});

Deno.test("preview textures: painted at most one a call, shared by every card of one board", () => {
  let painted = 0;
  const textures = new PreviewTextures(FALLBACK_THEME, () => {
    painted++;
    return Texture.WHITE;
  });
  const second = layoutPreview("second", [{ x: 0, y: 0, w: 50, h: 50, tone: "amber" }]);
  if (PREVIEW === null || second === null) throw new Error("the previews have tiles");
  // A thousand cards ask for two boards' previews: two paints, each card told once.
  for (let index = 0; index < 1_000; index++) {
    assertEquals(textures.texture(index % 2 === 0 ? PREVIEW : second, `card-${index}`), null);
  }
  assertEquals(painted, 0, "nothing is painted until a frame asks");
  assertEquals(textures.paintNext().length, 500);
  assertEquals(painted, 1, "one a frame");
  assertEquals(textures.paintNext().length, 500);
  assertEquals(textures.paintNext(), []);
  assertEquals(painted, 2);
  assertEquals(textures.texture(PREVIEW, "late"), Texture.WHITE, "asked again: at once");
  assertEquals(textures.painted, 2);
});

Deno.test("preview textures: a preview that cannot be painted shows none and is never retried", async () => {
  let tries = 0;
  const failing = new PreviewTextures(FALLBACK_THEME, () => {
    tries++;
    throw new Error("no canvas");
  });
  const preview: LinkPreview | null = PREVIEW;
  if (preview === null) throw new Error("the preview has tiles");
  failing.texture(preview, "a");
  // The failure is handed to the page's watchdog, not dropped.
  const reports = await reportsOf(() => assertEquals(failing.paintNext(), ["a"]));
  assertEquals(reports.map((report) => report instanceof Error && report.message), ["no canvas"]);
  assertEquals(failing.texture(preview, "a"), null);
  assertFalse(failing.pending, "not queued again");
  assertEquals(tries, 1);
  // Without a page there is no canvas: the default painter answers none, never throws.
  const pageless = new PreviewTextures(FALLBACK_THEME);
  pageless.texture(preview, "b");
  pageless.paintNext();
  assertEquals(pageless.texture(preview, "b"), null);
});

Deno.test("preview textures: a new theme paints again; prototype words are ordinary keys", () => {
  let painted = 0;
  const textures = new PreviewTextures(FALLBACK_THEME, () => {
    painted++;
    return new Texture();
  });
  for (const word of PROTOTYPE_WORDS) {
    const preview = layoutPreview(word, [{ x: 0, y: 0, w: 10, h: 10, tone: word }]);
    if (preview === null) continue;
    textures.texture(preview, word);
  }
  while (textures.pending) textures.paintNext();
  const before = painted;
  assert(before > 0);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
  textures.setTheme({ ...FALLBACK_THEME, canvas: 0x111111 });
  assertEquals(textures.painted, 0, "every texture goes");
  if (PREVIEW === null) throw new Error("the preview has tiles");
  assertEquals(textures.texture(PREVIEW, "l1"), null, "asked again, painted again");
  textures.paintNext();
  assertEquals(painted, before + 1);
  textures.clear();
});

Deno.test("board link drawing: the page's words for a state replace the English, as plain text", () => {
  const said = (state: "deleted" | "missing" | "self" | "ok", caption: string, name = "") =>
    linkCaption(card({ link: { ...look(state), name, caption } }))?.text;
  assertEquals(said("missing", "Tableau introuvable"), "Tableau introuvable");
  assertEquals(said("ok", "Sans titre"), "Sans titre");
  // A board with a name shows its name, whatever caption came with it.
  assertEquals(said("ok", "Sans titre", "Budget"), "Budget");
  // Nothing drawable in the caption falls back to the English, never to a blank line.
  assertEquals(said("deleted", ""), DELETED_BOARD_TEXT);
  assertEquals(said("self", "\u0000‮​"), SELF_LINK_TEXT);
  // Direction marks are stripped like a name's, and the length is capped.
  assertFalse(said("missing", "a‮b")?.includes("‮") ?? true);
  assert((said("missing", "x".repeat(100_000))?.length ?? 0) < 1_000);
});

Deno.test("board link header: on the shared header, its name and Open board while it can open (#1745)", () => {
  const label = BOARD_LINK_DRAWING.nameLabel;
  assert(label !== null);
  assertEquals(BOARD_LINK.interaction.header, { icon: "board" });
  assertEquals(label.text(card()), { text: "Budget", placeholder: false });
  assertEquals(label.buttons?.(card()).map((button) => [button.id, button.command, button.input]), [
    ["open", "app.board.open_link", { block: "l1" }],
    ["focus", "app.view.fit_selection", {}],
  ]);
  // A board that cannot be opened offers no Open; its state names the header.
  for (const state of ["deleted", "missing", "self", "hidden"] as const) {
    const block = card({ link: look(state) });
    assertEquals(label.buttons?.(block).map((button) => button.id), ["focus"], state);
    assertEquals(label.text(block).text, linkCaption(block)?.text, state);
  }
  // A hostile name is plain text in the header too.
  assertEquals(
    label.text(card({ link: look("ok", "<script>x</script>") })).text,
    "<script>x</script>",
  );
});
