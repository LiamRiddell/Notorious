/**
 * @module
 * How the canvas draws an image (#176, ADR-0117): its placeholder of its size, a faint card with a
 * hairline close up and a tile far out; its alt text, or "Image", as the line it shows; its original
 * size from its picture; never a click to edit; and nothing it is handed (no picture, alt text that
 * is markup, a size that is no size) breaks it.
 */
import { inLanguage } from "#plugin-words";
import {
  imageFailedText,
  imagePlaceholderText as imageWord,
  imageWaitingText,
} from "@notorious/app/plugin";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  FALLBACK_THEME,
  type PenPaint,
  type PenStroke,
  rulesOf,
  type SceneBlock,
  type ShapePen,
} from "@notorious/canvas/plugin";
import {
  IMAGE_DRAWING,
  imagePicture,
  imagePlaceholderText,
  pictureFrame,
} from "../src/imageDrawing.ts";
import { IMAGE_VIEW } from "../src/imageView.ts";
import { IMAGE } from "../model.ts";

/**
 * A pen that keeps the bounds of what it fills and strokes, a stroke reaching half its width past
 * its path each way, as the canvas's renderer measures a shape.
 */
class BoundsPen implements ShapePen {
  #traced: [number, number, number, number][] = [];
  #left = Infinity;
  #top = Infinity;
  #right = -Infinity;
  #bottom = -Infinity;

  /**
   * The width and height of everything drawn, 0 for nothing.
   */
  getLocalBounds(): { readonly width: number; readonly height: number } {
    const width = this.#right - this.#left;
    const height = this.#bottom - this.#top;
    return { width: width > 0 ? width : 0, height: height > 0 ? height : 0 };
  }

  rect(x: number, y: number, w: number, h: number): this {
    this.#traced.push([x, y, x + w, y + h]);
    return this;
  }

  roundRect(x: number, y: number, w: number, h: number): this {
    return this.rect(x, y, w, h);
  }

  circle(x: number, y: number, radius: number): this {
    return this.rect(x - radius, y - radius, radius * 2, radius * 2);
  }

  ellipse(x: number, y: number, across: number, down: number): this {
    return this.rect(x - across, y - down, across * 2, down * 2);
  }

  poly(points: number[]): this {
    for (let index = 0; index + 1 < points.length; index += 2) {
      this.moveTo(points[index] ?? 0, points[index + 1] ?? 0);
    }
    return this;
  }

  moveTo(x: number, y: number): this {
    return this.rect(x, y, 0, 0);
  }

  lineTo(x: number, y: number): this {
    return this.rect(x, y, 0, 0);
  }

  fill(_style: PenPaint): this {
    return this.#paint(0);
  }

  stroke(style: PenStroke): this {
    return this.#paint((style.width ?? 1) / 2);
  }

  #paint(reach: number): this {
    for (const [left, top, right, bottom] of this.#traced) {
      this.#left = Math.min(this.#left, left - reach);
      this.#top = Math.min(this.#top, top - reach);
      this.#right = Math.max(this.#right, right + reach);
      this.#bottom = Math.max(this.#bottom, bottom + reach);
    }
    this.#traced = [];
    return this;
  }
}

/**
 * An image 400 by 300 showing a 4,000 by 3,000 picture.
 */
function image(fields: Partial<SceneBlock> = {}): SceneBlock {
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
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    image: { asset: `${"e".repeat(64)}.png`, width: 4000, height: 3000 },
    ...fields,
  };
}

Deno.test("image drawing: a placeholder card close up and a tile far out, never edited by a click", () => {
  const card = new BoundsPen();
  IMAGE_DRAWING.drawShape(card, image(), 300, FALLBACK_THEME, false);
  const bounds = card.getLocalBounds();
  assertEquals([Math.round(bounds.width), Math.round(bounds.height)], [400, 300]);
  const tile = new BoundsPen();
  IMAGE_DRAWING.drawShape(tile, image(), 300, FALLBACK_THEME, true);
  assertEquals(Math.round(tile.getLocalBounds().width), 400);
  assertEquals([IMAGE_DRAWING.kind, IMAGE_DRAWING.clickEdits, IMAGE_DRAWING.grip], [
    "image",
    false,
    null,
  ]);
  assertEquals(IMAGE_DRAWING.mapLook(image(), FALLBACK_THEME).outline, false);
  // Pictures come in by a drop, a paste, the file dialog or an agent, never a click on the board.
  assertEquals(IMAGE_VIEW.tool, null);
});

Deno.test("image drawing: its line is its alt text on one line, or Image; its size its picture's", () => {
  assertEquals(imagePlaceholderText(image()), imageWord());
  assertEquals(imagePlaceholderText(image({ text: "  A gate\n at dusk " })), "A gate at dusk");
  const look = IMAGE_DRAWING.textLook(image({ text: "<b>bold</b>" }), FALLBACK_THEME);
  assertEquals(look.title?.text, "<b>bold</b>", "markup stays text");
  assertEquals(look.body, null);
  assertEquals(IMAGE_DRAWING.originalSize(image()), { w: 1000, h: 750 });
  const { image: _picture, ...bare } = image();
  assertEquals(IMAGE_DRAWING.originalSize(bare), null);
});

Deno.test("hostile: no picture, odd sizes or prototype words never break the drawing", () => {
  for (const side of [0, -1, Number.NaN, Infinity, 1e9]) {
    const card = new BoundsPen();
    IMAGE_DRAWING.drawShape(card, image({ w: side }), side, FALLBACK_THEME, false);
    // A box that is no box has no room for words (#3025); one a billion wide shows them whole.
    const title = IMAGE_DRAWING.textLook(image({ w: side }), FALLBACK_THEME).title;
    assertEquals(title !== null, side === 1e9, `a box ${side} wide`);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(imagePlaceholderText(image({ text: word })), word.trim() || "Image");
  }
});

Deno.test("image drawing: a picture read and decoded fills the box; far out, a tile in its color", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const ready = image({
    picture: { state: "ready", bitmap, url: "blob:x", color: 0x336699 },
  });
  assertEquals(imagePicture(ready, 300), { x: 0, y: 0, w: 400, h: 300, alpha: 1, bitmap });
  assertEquals(IMAGE_DRAWING.textLook(ready, FALLBACK_THEME), { title: null, body: null });
  const card = new BoundsPen();
  IMAGE_DRAWING.drawShape(card, ready, 300, FALLBACK_THEME, false);
  assertEquals(card.getLocalBounds().width, 0, "close in, nothing under the picture");
  const tile = new BoundsPen();
  IMAGE_DRAWING.drawShape(tile, ready, 300, FALLBACK_THEME, true);
  assertEquals(Math.round(tile.getLocalBounds().width), 400);
  // Being read, not in this vault, or no picture: the placeholder says which.
  for (
    const [state, text] of [
      ["loading", imageWord()],
      ["missing", imageWaitingText()],
      ["failed", imageFailedText()],
    ] as const
  ) {
    const waiting = image({ picture: { state, bitmap: null, url: null, color: null } });
    assertEquals(imagePicture(waiting, 300), null, state);
    assertEquals(IMAGE_DRAWING.textLook(waiting, FALLBACK_THEME).title?.text, text, state);
  }
  // A box with no size shows no picture.
  assertEquals(imagePicture({ ...ready, w: 0 }, 300), null);
  bitmap.close();
});

Deno.test("image drawing: a cropped image shows only the part of its picture it keeps", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const crop = { x: 0.25, y: 0, w: 0.5, h: 1 };
  const cropped = image({
    image: { asset: `${"e".repeat(64)}.png`, width: 4000, height: 3000, crop },
    picture: { state: "ready", bitmap, url: "blob:x", color: 0x336699 },
  });
  const place = imagePicture(cropped, 300);
  assert(place !== null && place.bitmap !== undefined);
  assertEquals(place.part, crop);
  assertEquals(IMAGE_DRAWING.originalSize(cropped), { w: 667, h: 1000 });
  bitmap.close();
});

Deno.test("image drawing: a border rings the picture inset by it, and corners round both", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const ready = { state: "ready", bitmap, url: "blob:x", color: 0x336699 } as const;
  const framed = image({
    picture: ready,
    style: { border: "blue", borderWidth: 6, cornerRadius: 20 },
  });
  assertEquals(imagePicture(framed, 300), {
    x: 6,
    y: 6,
    w: 388,
    h: 288,
    alpha: 1,
    bitmap,
    radius: 14,
  });
  const ring = new BoundsPen();
  IMAGE_DRAWING.drawShape(ring, framed, 300, FALLBACK_THEME, false);
  assertEquals(Math.round(ring.getLocalBounds().width), 400, "the border is drawn under it");
  assertEquals(pictureFrame(framed, 300, FALLBACK_THEME).fill, null, "no fill behind it");
  // Corners alone round the picture; a border width with no border chosen draws none.
  assertEquals(imagePicture(image({ picture: ready, style: { cornerRadius: 30 } }), 300), {
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    alpha: 1,
    bitmap,
    radius: 30,
  });
  const unbordered = image({ picture: ready, style: { borderWidth: 12, border: "none" } });
  assertEquals(imagePicture(unbordered, 300)?.x, 0);
  const plain = new BoundsPen();
  IMAGE_DRAWING.drawShape(plain, unbordered, 300, FALLBACK_THEME, false);
  assertEquals(plain.getLocalBounds().width, 0);
  bitmap.close();
});

Deno.test("image drawing: boundary and hostile: corners and borders never pass half the shorter side", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const ready = { state: "ready", bitmap, url: "blob:x", color: 0x336699 } as const;
  const tiny = image({ w: 20, h: 16, picture: ready, style: { border: "red", borderWidth: 24 } });
  const place = imagePicture(tiny, 16);
  assert(place !== null);
  assertEquals([place.x, place.w >= 1, place.h >= 1], [8, true, true], "inset by at most half");
  const round = imagePicture(
    image({ w: 120, h: 80, picture: ready, style: { cornerRadius: 100 } }),
    80,
  );
  assertEquals(round?.bitmap === undefined ? undefined : round.radius, 40, "half of 80");
  for (
    const style of [{ cornerRadius: -5 }, { cornerRadius: Number.NaN }, { borderWidth: Infinity }]
  ) {
    const odd = imagePicture(image({ picture: ready, style }), 300);
    assert(odd !== null && odd.w > 0 && (odd.bitmap === undefined || (odd.radius ?? 0) >= 0));
  }
  bitmap.close();
});

Deno.test("image drawing: a flipped image's picture is mirrored, its crop kept (ADR-0218)", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const ready = { state: "ready", bitmap, url: "blob:x", color: 0x336699 } as const;
  assertEquals(imagePicture(image({ picture: ready, flipX: true }), 300)?.flipX, true);
  assertEquals(imagePicture(image({ picture: ready }), 300)?.flipX, undefined);
  assertEquals(imagePicture(image({ picture: ready, flipY: true }), 300)?.flipY, true);
  // A cropped picture (ADR-0124) keeps its crop and is mirrored as displayed.
  const crop = { x: 0.25, y: 0, w: 0.5, h: 1 };
  const cropped = imagePicture(
    image({
      picture: ready,
      flipX: true,
      image: { asset: `${"e".repeat(64)}.png`, width: 4, height: 3, crop },
    }),
    300,
  );
  assertEquals(cropped?.bitmap === undefined ? undefined : cropped.part, crop);
  assertEquals(cropped?.flipX, true);
  bitmap.close();
});

Deno.test("image drawing: its gesture rules come from its definition", () => {
  const rules = rulesOf(IMAGE, IMAGE_DRAWING);
  assertEquals([rules.layer, rules.marquee, rules.minimumSize, rules.resize, rules.joinsFrames], [
    1,
    "touch",
    { w: 16, h: 16 },
    "keep-ratio",
    true,
  ]);
  assertEquals([rules.clickEdits, rules.canContain], [false, false]);
});

Deno.test("image drawing: its selection line sits outside its edge, as the reference whiteboard draws it (ADR-0418)", () => {
  assertEquals(IMAGE_DRAWING.selectionOffset, "outset");
});

Deno.test("image drawing: its header shows the caption, else the alt text, only while selected or hovered (ADR-0455)", () => {
  const label = IMAGE_DRAWING.nameLabel;
  assert(label !== null);
  assertEquals([label.icon, label.atRest, label.actions], ["image", false, ["more"]]);
  assertEquals(label.text(image({ title: "Site plan", text: "A plan" })).text, "Site plan");
  assertEquals(label.text(image({ title: "  ", text: "A plan" })).text, "A plan");
  assertEquals(
    [label.text(image()).text, label.text(image()).placeholder],
    ["Untitled image", true],
  );
});

Deno.test("image drawing: a hostile caption is text the header draws, never markup (adversarial)", () => {
  const label = IMAGE_DRAWING.nameLabel;
  assert(label !== null);
  for (const word of [...PROTOTYPE_WORDS, "<img src=x onerror=alert(1)>", "‮gnp.exe"]) {
    assertEquals(label.text(image({ title: word })).text, word);
  }
  const long = "x".repeat(100_000);
  assertEquals(label.text(image({ title: long })).text.length, 100_000);
});

Deno.test("image drawing: a circle crop masks the picture to a circle, with or without a border (#1896)", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const ready = { state: "ready", bitmap, url: "blob:x", color: 0x336699 } as const;
  const asset = `${"e".repeat(64)}.png`;
  const crop = { x: 0.125, y: 0, w: 0.75, h: 1, shape: "circle" } as const;
  const circle = image({
    w: 300,
    h: 300,
    picture: ready,
    image: { asset, width: 4000, height: 3000, crop },
  });
  const place = imagePicture(circle, 300);
  assert(place !== null && place.bitmap !== undefined);
  assertEquals([place.w, place.h, place.radius], [300, 300, 150]);
  assertEquals(place.part, crop);
  // A border rings it: the ring is the full circle and the picture the circle less the border.
  const border = { border: "blue", borderWidth: 10 };
  const ringed = imagePicture({ ...circle, style: border }, 300);
  assert(ringed !== null && ringed.bitmap !== undefined);
  assertEquals([ringed.x, ringed.w, ringed.radius], [10, 280, 140]);
  assertEquals(pictureFrame({ ...circle, style: border }, 300, FALLBACK_THEME).radius, 150);
  // A box that is not square takes half its shorter side.
  const wide = imagePicture({ ...circle, w: 400 }, 300);
  assert(wide !== null && wide.bitmap !== undefined);
  assertEquals(wide.radius, 150);
  // A crop with no shape keeps the corners the style chose, and a far tile of a circle is round.
  const square = image({
    w: 300,
    h: 300,
    picture: ready,
    image: { asset, width: 4000, height: 3000, crop: { x: 0, y: 0, w: 1, h: 1 } },
  });
  const plain = imagePicture(square, 300);
  assert(plain !== null && plain.bitmap !== undefined);
  assertEquals(plain.radius, undefined);
  const far = new RoundPen();
  IMAGE_DRAWING.drawShape(far, circle, 300, FALLBACK_THEME, true);
  assertEquals(far.radii, [150]);
  const farPlain = new RoundPen();
  IMAGE_DRAWING.drawShape(farPlain, square, 300, FALLBACK_THEME, true);
  assertEquals(farPlain.radii, [0]);
  bitmap.close();
});

Deno.test("image drawing: a selected image with no alt text asks for the Alt chip, any text takes it away (#1898)", () => {
  assertEquals(IMAGE_DRAWING.statusChip?.(image({ text: "" })), "Alt");
  assertEquals(IMAGE_DRAWING.statusChip?.(image({ text: " \n\t " })), "Alt");
  assertEquals(IMAGE_DRAWING.statusChip?.(image({ text: "Gate" })), null);
  assertEquals(IMAGE_DRAWING.statusChip?.(image({ text: "<script>" })), null);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(IMAGE_DRAWING.statusChip?.(image({ text: word })), null, word);
  }
});

/**
 * A pen that keeps the radius of each rounded rectangle filled.
 */
class RoundPen extends BoundsPen {
  readonly radii: number[] = [];

  override roundRect(x: number, y: number, w: number, h: number, radius = 0): this {
    this.radii.push(radius);
    return super.roundRect(x, y, w, h);
  }
}

Deno.test("image drawing: the placeholder's words follow the language shown, from the catalog (#1826)", async () => {
  const states = ["loading", "missing", "failed"] as const;
  const waiting = (state: (typeof states)[number]) =>
    image({ picture: { state, bitmap: null, url: null, color: null } });
  const english = states.map((state) => imagePlaceholderText(waiting(state)));
  const accented = await inLanguage(
    "en-XA",
    () => states.map((state) => imagePlaceholderText(waiting(state))),
  );
  for (const [at, word] of english.entries()) {
    assert(word !== accented[at], `${states[at]} reads differently in another language`);
    assert((accented[at] ?? "").length >= word.length, "and as long");
  }
  // The person's own alt text is theirs, in every language.
  const alt = image({ text: "A gate" });
  assertEquals(await inLanguage("en-XA", () => imagePlaceholderText(alt)), "A gate");
});
