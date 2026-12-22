/**
 * @module
 * Tests for a sticky's paper on the canvas (ADR-0442, ../src/paperLift.ts and the paper in
 * ../src/sceneTheme.ts): the lift read from its token into layers, refusing hostile shadows; its
 * reach and the side of its shared picture; the picture painted as shadows only, the paper's own
 * box cleared; the sprite that shows it, hidden far out and where no canvas can paint it; the paper
 * read from its tokens with light fallbacks that match the kit's `tokens.css`; and the hover
 * outline a kind can turn off, kept for a block someone else holds.
 */
import { assert, assertEquals } from "@std/assert";
import { Container } from "pixi.js";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  liftInner,
  liftReach,
  liftSide,
  liftSlice,
  LiftSprite,
  liftTexture,
  MAX_SHADOW_LAYERS,
  MAX_SHADOW_LENGTH,
  paintLift,
  paintLiftShadows,
  type PaperLift,
  readShadow,
} from "../src/paperLift.ts";
import { readStickyPaper } from "../src/sceneTheme.ts";
import {
  FALLBACK_STICKY_PAPER,
  STICKY_RADIUS,
  STICKY_SHADOW_LIGHT,
} from "../src/sceneThemeFallback.ts";
import { hoverShape } from "../src/overlay/overlayShapes.ts";

const TOKENS_CSS = await Deno.readTextFile(new URL("../../ui/tokens/tokens.css", import.meta.url));

/**
 * A token's first (light theme) value in the kit's sheet.
 */
function lightToken(name: string): string {
  return new RegExp(`--${name}:\\s*([^;]+);`).exec(TOKENS_CSS)?.[1]?.trim() ?? "";
}

Deno.test("paper lift: a shadow token reads into its layers", () => {
  assertEquals(readShadow("0 4px 11px rgba(30, 28, 20, 0.16)"), [
    { x: 0, y: 4, blur: 11, spread: 0, color: 0x1e1c14, alpha: 0.16 },
  ]);
  assertEquals(readShadow("0 1px 2px rgba(0, 0, 0, 0.5), 0 4px 12px -4px #102030"), [
    { x: 0, y: 1, blur: 2, spread: 0, color: 0, alpha: 0.5 },
    { x: 0, y: 4, blur: 12, spread: -4, color: 0x102030, alpha: 1 },
  ]);
  // Boundary: two lengths, no blur.
  assertEquals(readShadow("1px 2px rgb(1, 2, 3)")[0]?.blur, 0);
  // The light fallback is the kit's token.
  assertEquals(STICKY_SHADOW_LIGHT, lightToken("shadow-sticky"));
  assertEquals(`${STICKY_RADIUS}px`, lightToken("radius-sticky"));
});

Deno.test("paper lift: hostile shadows read as no layers or leave the bad layer out", () => {
  for (const value of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "none", "", "0 4px 11px"]) {
    assertEquals(readShadow(value), [], value.slice(0, 40));
  }
  for (const value of VALUE_EDGES) {
    if (typeof value !== "string") assertEquals(readShadow(String(typeof value)), []);
  }
  // An inset layer, a negative blur and a length past the limit are left out.
  assertEquals(readShadow("inset 0 0 0 1px rgba(0, 0, 0, 0.1)"), []);
  assertEquals(readShadow("0 1px -3px rgba(0, 0, 0, 0.1)"), []);
  assertEquals(readShadow(`0 ${MAX_SHADOW_LENGTH + 1}px 2px rgba(0, 0, 0, 0.1)`), []);
  // Script-shaped text and an oversized token read as nothing.
  assertEquals(readShadow("0 1px 2px url(javascript:alert(1))"), []);
  assertEquals(readShadow("0 1px 2px rgba(0, 0, 0, 0.1), ".repeat(500)), []);
  // At most MAX_SHADOW_LAYERS layers.
  const many = Array.from({ length: 9 }, () => "0 1px 2px rgba(0, 0, 0, 0.1)").join(", ");
  assertEquals(readShadow(many).length, MAX_SHADOW_LAYERS);
  // An alpha past 1 is clamped.
  assertEquals(readShadow("0 1px 2px rgba(0, 0, 0, 7)")[0]?.alpha, 1);
});

/**
 * The light lift at square corners.
 */
const LIFT: PaperLift = { layers: readShadow(STICKY_SHADOW_LIGHT), radius: 0 };

Deno.test("paper lift: its reach covers the offset and blur, and its picture the corners", () => {
  assertEquals(liftReach(LIFT), 15);
  // The corner slice holds the reach and the fade inside the box: 1.5 times the 11 blur, and the
  // 4 offset, rounded up, is 21 (the picture's box is 2 * 21 + 2, never 2 pixels, #1838).
  assertEquals(liftInner(LIFT), 21);
  assertEquals(liftSlice(LIFT), 36);
  assertEquals(liftSide(LIFT), 74);
  // A radius more than the fade sets the slice instead.
  assertEquals(liftSide({ ...LIFT, radius: 6 }), 74);
  assertEquals(liftSide({ ...LIFT, radius: 40 }), (15 + 40) * 2 + 2);
  assertEquals(liftReach({ layers: [], radius: 0 }), 0);
  // A spread grows the reach; a negative one never shrinks it below the offset and blur.
  assertEquals(liftReach({ layers: readShadow("0 0 4px 3px #000000"), radius: 0 }), 7);
  assertEquals(liftReach({ layers: readShadow("0 2px 4px -3px #000000"), radius: 0 }), 6);
});

Deno.test("paper lift: the inner fade is never negative and stays bounded on hostile layers", () => {
  assertEquals(liftInner({ layers: [], radius: 0 }), 0);
  assertEquals(liftInner({ layers: [], radius: -5 }), 0);
  assertEquals(liftInner({ layers: [], radius: Number.NaN }), 0);
  // A negative spread moves the shadow box's edge inward and is counted; a positive one is not.
  assertEquals(liftInner({ layers: readShadow("0 0 4px -3px #000000"), radius: 0 }), 9);
  assertEquals(liftInner({ layers: readShadow("0 0 4px 3px #000000"), radius: 0 }), 6);
  // The longest lengths a shadow may have give a picture no wider than 834 pixels.
  const longest = `${MAX_SHADOW_LENGTH}px`;
  const wide = {
    layers: readShadow(`${longest} ${longest} ${longest} -${longest} #000000`),
    radius: 0,
  };
  assert(liftSide(wide) <= 1_000);
  // The first layer to need more sets the width, whichever order they come in.
  const two = readShadow("0 1px 2px #000000, 0 4px 20px #000000");
  assertEquals(
    liftInner({ layers: two, radius: 0 }),
    liftInner({ layers: [...two].reverse(), radius: 0 }),
  );
});

/**
 * A 2D context that records what is painted.
 */
function recording() {
  const calls: string[] = [];
  return {
    calls,
    context: {
      fillStyle: "",
      shadowColor: "",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      globalCompositeOperation: "source-over",
      beginPath() {
        calls.push("begin");
      },
      roundRect(x: number, y: number, w: number, h: number, radius: number) {
        calls.push(`round ${x} ${y} ${w} ${h} ${radius}`);
      },
      fill() {
        calls.push(`fill ${this.shadowColor} ${this.shadowBlur} ${this.globalCompositeOperation}`);
      },
    },
  };
}

Deno.test("paper lift: its picture is the shadow alone, the paper's box cleared", () => {
  const { calls, context } = recording();
  paintLift(context, LIFT);
  // The box is painted far away and only its shadow thrown back, then the box cleared.
  assertEquals(calls[1], "round -16443 15 44 44 0");
  assertEquals(calls[2], "fill rgba(30, 28, 20, 0.16) 11 source-over");
  assertEquals(calls.at(-2), "round 15 15 44 44 0");
  assertEquals(calls.at(-1), "fill rgba(0, 0, 0, 0) 0 destination-out");
  assertEquals(context.globalCompositeOperation, "source-over");
  assertEquals(context.shadowOffsetX, 0);
});

Deno.test("paper lift: an exported image paints the shadows under a block's box, never clears", () => {
  const { calls, context } = recording();
  paintLiftShadows(context, LIFT, { x: 0, y: 0, w: 200, h: 120 });
  assertEquals(calls, [
    "begin",
    "round -16614 0 200 120 0",
    "fill rgba(30, 28, 20, 0.16) 11 source-over",
  ]);
  // A context with no shadow fields, as a test may stand in for, takes them as set.
  const bare = { fillStyle: "", beginPath() {}, roundRect() {}, fill() {} };
  paintLiftShadows(bare, LIFT, { x: 0, y: 0, w: 10, h: 10 });
  assertEquals(Reflect.get(bare, "shadowBlur"), 0);
});

/**
 * A transform as a 2D context answers it, from a scale and a turn.
 */
function transformOf(scale: number, turns = 0) {
  const cos = Math.round(Math.cos(turns * Math.PI / 2)) * scale;
  const sin = Math.round(Math.sin(turns * Math.PI / 2)) * scale;
  return { a: cos, b: sin, c: -sin, d: cos };
}

/**
 * A context under `matrix` that records each layer's box and the shadow thrown from it.
 */
function transformed(matrix: { a: number; b: number; c: number; d: number }) {
  // Each fill records the box the last roundRect set and the shadow fields in force.
  const layers: {
    x: number;
    y: number;
    w: number;
    offsetX: number;
    offsetY: number;
    blur: number;
  }[] = [];
  let box = { x: 0, y: 0, w: 0 };
  const context = {
    fillStyle: "",
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    getTransform: () => matrix,
    beginPath() {},
    roundRect(x: number, y: number, w: number) {
      box = { x, y, w };
    },
    fill() {
      layers.push({
        ...box,
        offsetX: this.shadowOffsetX,
        offsetY: this.shadowOffsetY,
        blur: this.shadowBlur,
      });
    },
  };
  return { layers, context };
}

Deno.test("paper lift: a box never lands on a picture, at any scale, past 10,000 units or not", () => {
  // The picture is at most 8,192 pixels wide, and a block's origin is at most that far in.
  for (const scale of [1, 0.34, 0.2, 2, 4]) {
    for (const width of [10, 200, 9_999, 10_000, 10_001, 36_000]) {
      const { layers, context } = transformed(transformOf(scale));
      paintLiftShadows(context, LIFT, { x: 0, y: 0, w: width, h: 120 });
      assertEquals(layers.length, LIFT.layers.length);
      for (const layer of layers) {
        // Its right edge, from the block's origin at the picture's right edge, is left of the picture.
        assert(8_192 + (layer.x + layer.w) * scale < 0, `scale ${scale}, width ${width}`);
      }
    }
  }
});

Deno.test("paper lift: the shadow lands at the layer's own offset from the box, at any scale", () => {
  for (const scale of [1, 0.34, 2]) {
    const { layers, context } = transformed(transformOf(scale));
    paintLiftShadows(context, LIFT, { x: 0, y: 0, w: 200, h: 120 });
    LIFT.layers.forEach((layer, index) => {
      const thrown = layers[index];
      assert(thrown !== undefined);
      // The box's pixel position plus the shadow offset is the layer's offset, in pixels.
      assertEquals(Math.abs(thrown.x * scale + thrown.offsetX - layer.x * scale) < 1e-6, true);
      assertEquals(Math.abs(thrown.offsetY - layer.y * scale) < 1e-6, true);
      assertEquals(Math.abs(thrown.blur - layer.blur * scale) < 1e-6, true);
    });
  }
});

Deno.test("paper lift: a turned or flipped block throws its box off the picture the same way", () => {
  for (const turns of [1, 2, 3]) {
    const matrix = transformOf(0.5, turns);
    const { layers, context } = transformed(matrix);
    paintLiftShadows(context, LIFT, { x: 0, y: 0, w: 200, h: 120 });
    for (const layer of layers) {
      // The box's own corner, taken through the transform, sits left of the canvas by the offset.
      const pixelX = matrix.a * layer.x + matrix.c * layer.y;
      const pixelY = matrix.b * layer.x + matrix.d * layer.y;
      assertEquals(Math.abs(pixelX + layer.offsetX) < 1e-6, true);
      assertEquals(Math.abs(pixelY) < 1e-6, true);
    }
  }
  const flipped = transformed({ a: -1, b: 0, c: 0, d: 1 });
  paintLiftShadows(flipped.context, LIFT, { x: 0, y: 0, w: 200, h: 120 });
  assertEquals(flipped.layers.length, LIFT.layers.length);
});

Deno.test("paper lift: fault: a transform that cannot be inverted paints no shadow and leaves none set", () => {
  const broken = [
    { a: 0, b: 0, c: 0, d: 0 },
    { a: Number.NaN, b: 0, c: 0, d: 1 },
    { a: Number.POSITIVE_INFINITY, b: 0, c: 0, d: 1 },
    { a: 1, b: 2, c: 2, d: 4 },
  ];
  for (const matrix of broken) {
    const { layers, context } = transformed(matrix);
    paintLiftShadows(context, LIFT, { x: 0, y: 0, w: 200, h: 120 });
    assertEquals(layers, []);
    assertEquals(context.shadowOffsetX, 0);
  }
});

Deno.test("paper lift: fault: with no canvas to paint on there is no texture and the sprite stays hidden", () => {
  // Deno's OffscreenCanvas gives no 2D context, as a lost context or a worker without one.
  assertEquals(liftTexture(LIFT), null);
  assertEquals(liftTexture({ layers: [], radius: 0 }), null);
  const container = new Container();
  const sprite = new LiftSprite();
  sprite.show(container, LIFT, 200, 200);
  sprite.show(container, null, 200, 200);
  assertEquals(container.children.length, 0, "nothing added that cannot be drawn");
  container.destroy({ children: true });
});

Deno.test("paper lift: the paper reads from its tokens, each falling back to its light value", () => {
  const dark = new Map([
    ["--board-sticky-pink", "#d783c4"],
    ["--board-sticky-pink-ink", "#1a1a1a"],
    ["--shadow-sticky", "0 4px 11px rgba(0, 0, 0, 0.5)"],
    ["--radius-sticky", "0px"],
    ["--sticky-wash", "rgba(255, 255, 255, 0.07)"],
  ]);
  const paper = readStickyPaper((token) => dark.get(token) ?? "");
  assertEquals(paper.colors.get("pink"), { fill: 0xd783c4, ink: 0x1a1a1a });
  assertEquals(paper.colors.get("light_yellow"), FALLBACK_STICKY_PAPER.colors.get("light_yellow"));
  assertEquals(paper.lift[0]?.alpha, 0.5);
  assertEquals(paper.radius, 0);
  assertEquals(paper.wash, { color: 0xffffff, alpha: 0.07 });
  // Nothing readable: every part is the light theme's.
  const empty = readStickyPaper(() => "");
  assertEquals(empty.lift, FALLBACK_STICKY_PAPER.lift);
  assertEquals(empty.radius, FALLBACK_STICKY_PAPER.radius);
  assertEquals(empty.wash, FALLBACK_STICKY_PAPER.wash);
  // A hostile token never breaks it, and a stored name such as __proto__ finds no paper.
  const hostile = readStickyPaper(() => "url(x); } body { color: red");
  assertEquals(hostile.lift, FALLBACK_STICKY_PAPER.lift);
  for (const word of PROTOTYPE_WORDS) assertEquals(hostile.colors.get(word), undefined, word);
  assert(Object.isFrozen(hostile));
});

Deno.test("paper lift: a kind can turn off its hover outline, kept for a block someone else holds", () => {
  const rect = { x: 0, y: 0, w: 10, h: 10 };
  const input = {
    rect,
    selected: false,
    edited: false,
    selectTool: true,
    container: false,
    holderColor: null,
    selection: 0x0d99ff,
  };
  const sticky = { layer: 1, hoverOutline: false };
  assertEquals(hoverShape({ ...input, rules: sticky }), null);
  assertEquals(hoverShape({ ...input, rules: { layer: 1, hoverOutline: true } })?.color, 0x0d99ff);
  assertEquals(hoverShape(input)?.color, 0x0d99ff, "left out, outlined");
  assertEquals(hoverShape({ ...input, rules: sticky, holderColor: 0xff0000 })?.color, 0xff0000);
  // A frame's rules say it holds others: two pixels.
  assertEquals(hoverShape({ ...input, rules: { layer: 0, hoverOutline: true } })?.width, 2);
});
