/**
 * @module
 * The image export draws every style as the board does (#218): each kind's colors are painted
 * through the same drawing the scene uses, so a block's fill, border and text color reach the
 * picture, and a style the kind does not take paints as its default.
 */
import "#sticky-drawing";
import "./frameStandInJoined.ts";
import { definitionOf } from "./knownKinds.ts";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  allowsValue,
  BLOCK_DEFINITIONS,
  type BlockKind,
  declarationOf,
  readStyle,
} from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { type ImageContext, paintBlock } from "../src/selectionImage.ts";

/**
 * A block of `kind` with `style`, read through the kind as the board reads it, and what the kind
 * needs to be drawn.
 */
function styled(kind: BlockKind, style: unknown): SceneBlock {
  const definition = definitionOf(kind);
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "Title",
    text: "Flights",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: readStyle(definition, style),
    ...(kind === "stroke" ? { points: [0, 10, 0.5, 20, 0, 0.8, 40, 10, 0.5] } : {}),
  };
}

/**
 * The colors a painter sets while it paints a block, in order.
 */
function paintedColors(block: SceneBlock, shadows: string[] = []): string[] {
  const colors: string[] = [];
  const noop = () => {};
  // A context that records only the colors set on it; every drawing call does nothing.
  const context: ImageContext = {
    get fillStyle() {
      return "";
    },
    set fillStyle(value: string) {
      colors.push(`fill ${value}`);
    },
    get strokeStyle() {
      return "";
    },
    set strokeStyle(value: string) {
      colors.push(`stroke ${value}`);
    },
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "top",
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    rect: noop,
    roundRect: noop,
    arc: noop,
    ellipse: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    fillText: noop,
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    clip: noop,
    get shadowColor() {
      return "";
    },
    set shadowColor(value: string) {
      shadows.push(value);
    },
  };
  paintBlock(context, block, FALLBACK_THEME);
  return colors;
}

/**
 * The color fields the image paints, as the hex code each is set to in the test.
 */
const PAINTED_FIELDS = ["fill", "border", "textColor"] as const;

Deno.test("image styles: each color a kind takes reaches the picture", () => {
  let checked = 0;
  for (const definition of Object.values(BLOCK_DEFINITIONS)) {
    for (const field of PAINTED_FIELDS) {
      const declaration = declarationOf(definition.style, field);
      if (declaration === undefined || !allowsValue(declaration, "#123456")) continue;
      const block = styled(definition.kind, { [field]: "#123456" });
      // A body in the text color, so a kind that draws text only when it has some draws it.
      const colors = paintedColors(block).join("\n");
      assert(colors.includes("#123456"), `${definition.kind} ${field}: ${colors}`);
      checked++;
    }
  }
  assert(checked >= 8, `only ${checked} colors checked`);
});

Deno.test("image styles: two fills paint two pictures; a hostile style paints as the default", () => {
  const pink = paintedColors(styled("note", { fill: "#ff00aa" }));
  const blue = paintedColors(styled("note", { fill: "#0000ff" }));
  assertNotEquals(pink, blue);
  for (const kind of ["note", "sticky", "frame"] as const) {
    const hostile = { fill: "javascript:alert(1)", border: "</style>", textColor: 7 };
    assertEquals(
      paintedColors(styled(kind, hostile)),
      paintedColors(styled(kind, {})),
      kind,
    );
  }
});

Deno.test("image styles: a sticky casts its lift in the picture, and its paper is its color's (ADR-0442)", () => {
  const shadows: string[] = [];
  const colors = paintedColors(styled("sticky", { fill: "pink" }), shadows);
  assertEquals(shadows[0], "rgba(30, 28, 20, 0.16)");
  assert(colors.includes("fill #fd9ae7"), colors.join(" "));
  // A note casts none.
  const flat: string[] = [];
  paintedColors(styled("note", {}), flat);
  assertEquals(flat, []);
});
