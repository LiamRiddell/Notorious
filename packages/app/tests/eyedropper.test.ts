/**
 * @module
 * The eyedropper's rules (#220, ADR-0181), with no drawing: the part under the pointer (the
 * border within its width or three pixels, the text over a line of it, the fill elsewhere); the
 * color a part shows as the block stores it, a palette name kept a name and Auto read as the
 * theme draws it; which selected blocks take a color (a sticky never a custom fill); what is said
 * when blocks are locked, held, gone or take nothing; the loupe's name and values; and hostile
 * styles (prototype names, unknown kinds, colors no kind takes) reading as nothing, never a crash.
 */
import "#sticky-page";
import { colorToHex } from "@notorious/common";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type Camera, FALLBACK_THEME, type Point, type SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  BORDER_REACH,
  type DrawnColors,
  sampledColor,
  samplePart,
  takers,
} from "../src/colorSample.ts";
import { colorName, type DropperScene, pickTargets, sampleAt } from "../src/eyedropper.tsx";
import { lockedSkipped } from "../src/lockSelection.ts";

/**
 * Auto as a light theme draws it.
 */
const DRAWN: DrawnColors = {
  inkOf: (name) => name === "pink" ? "#5c1a33" : undefined,
  text: "#1a1a1a",
};

/**
 * No card in the page, as in a test.
 */
const NO_CARD = () => null;

/**
 * A block of `kind` with `style`.
 */
function block(id: string, kind: string, style: Readonly<Record<string, unknown>> = NO_STYLE) {
  const made: SceneBlock = {
    id,
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 160,
    title: "",
    text: "Plan",
    parent: null,
    collapsed: false,
    style,
    z: "",
    locked: false,
    lockedBy: null,
  };
  return made;
}

Deno.test("eyedropper: the border within its width, the text over a line, the fill elsewhere", () => {
  const spot = { borderWidth: 4, zoom: 1, drawsBorder: true, overText: false };
  assertEquals(samplePart({ ...spot, edge: 3 }), "border");
  assertEquals(samplePart({ ...spot, edge: 5 }), "fill");
  // A thin border far out is still reached within three pixels.
  assertEquals(samplePart({ ...spot, borderWidth: 1, zoom: 0.25, edge: BORDER_REACH }), "border");
  assertEquals(samplePart({ ...spot, edge: 40, overText: true }), "text");
  assertEquals(samplePart({ ...spot, drawsBorder: false, edge: 1, overText: true }), "text");
  assertEquals(samplePart({ ...spot, edge: undefined }), "fill");
  assertEquals(
    samplePart({ ...spot, zoom: Number.NaN, borderWidth: Number.NaN, edge: 2 }),
    "border",
  );
});

Deno.test("eyedropper: a named color stays named, a custom one its hex, Auto as the theme draws it", () => {
  assertEquals(sampledColor(block("s", "sticky", { fill: "pink" }), "fill", DRAWN), "pink");
  assertEquals(sampledColor(block("n", "note", { fill: "#1a2b3c" }), "fill", DRAWN), "#1a2b3c");
  // A note's border is Auto by default: the theme's text color.
  assertEquals(sampledColor(block("n", "note"), "border", DRAWN), "#1a1a1a");
  // Auto text on a palette fill is its ink; on a custom fill, black or white.
  assertEquals(sampledColor(block("s", "sticky", { fill: "pink" }), "text", DRAWN), "#5c1a33");
  assertEquals(sampledColor(block("n", "note", { fill: "#000000" }), "text", DRAWN), "#ffffff");
  assertEquals(sampledColor(block("n", "note", { textColor: "blue" }), "text", DRAWN), "blue");
  // A sticky with no fill set shows its default.
  assertEquals(sampledColor(block("s", "sticky"), "fill", DRAWN), "light_yellow");
});

Deno.test("hostile: unknown kinds and odd styles sample nothing or the default", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(sampledColor(block("x", "wormhole"), "fill", DRAWN), undefined);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(sampledColor(block("x", word), "fill", DRAWN), undefined, word);
      const odd = block("n", "note", { fill: word, textColor: word });
      assertEquals(typeof sampledColor(odd, "fill", DRAWN), "string", word);
    }
  });
  assertEquals(colorToHex(Number.NaN), "#000000");
  assertEquals(colorToHex(0x1000000), "#ffffff");
  assertEquals(colorToHex(0xff5a36), "#ff5a36");
});

Deno.test("eyedropper: a sticky and a note take a custom fill as well as the palette (#2018)", () => {
  const blocks = [block("s", "sticky"), block("n", "note"), block("f", "frame")];
  assertEquals(takers(blocks, "fill", "#1a2b3c"), ["s", "n", "f"]);
  assertEquals(takers(blocks, "fill", "pink"), ["s", "n", "f"]);
  assertEquals(takers(blocks, "textColor", "__proto__"), []);
  assertEquals(takers([block("x", "wormhole")], "fill", "pink"), []);
});

/**
 * A scene of `blocks`, those named in `locked` locked in place and in `held` held by Ada, with a
 * block under every point but the left edge of the screen.
 */
function sceneOf(
  blocks: readonly SceneBlock[],
  locked: readonly string[] = [],
  held: readonly string[] = [],
): DropperScene & { previews: unknown[] } {
  const previews: unknown[] = [];
  const camera: Camera = { x: 0, y: 0, zoom: 1 };
  return {
    previews,
    camera,
    theme: FALLBACK_THEME,
    blockAt: (screen: Point) => screen.x < 10 ? undefined : blocks[0]?.id,
    edgeDistance: (_id, screen) => screen.y,
    block: (id) => blocks.find((each) => each.id === id),
    locked: (id) => locked.includes(id),
    lockedBy: (id) => held.includes(id) ? "Ada" : undefined,
    previewStyle: (ids, patch) => void previews.push([ids, patch]),
  };
}

Deno.test("eyedropper: the empty board samples its own color; a block the color its part stores", () => {
  const sticky = block("s", "sticky", { fill: "pink" });
  const scene = sceneOf([sticky]);
  const board = sampleAt(scene, { x: 2, y: 50 }, { x: 2, y: 50 }, NO_CARD);
  assertEquals([board.id, board.part, board.color], [
    null,
    "board",
    colorToHex(FALLBACK_THEME.canvas),
  ]);
  // Far from the edge, with no card in the page to hold text: the fill.
  assertEquals(sampleAt(scene, { x: 80, y: 60 }, { x: 80, y: 60 }, NO_CARD), {
    id: "s",
    part: "fill",
    color: "pink",
  });
  // A note with no fill shows the board behind it.
  const clear = sceneOf([block("n", "note", { fill: "none" })]);
  assertEquals(sampleAt(clear, { x: 80, y: 60 }, { x: 80, y: 60 }, NO_CARD).part, "board");
});

Deno.test("eyedropper: the color goes to the blocks that take it; the rest are named", () => {
  const blocks = [block("s", "sticky"), block("n", "note"), block("m", "note")];
  const picking = { ids: ["s", "n", "m", "gone"], field: "fill" as const };
  // A palette color and a custom one go to all three, since stickies take custom colors (#2018).
  assertEquals(pickTargets(sceneOf(blocks), picking, "pink"), {
    ids: ["s", "n", "m"],
    message: null,
  });
  assertEquals(pickTargets(sceneOf(blocks), picking, "#1a2b3c"), {
    ids: ["s", "n", "m"],
    message: null,
  });
  // A block of a kind with no fill is left out and named.
  const odd = [...blocks, block("w", "wormhole")];
  assertEquals(pickTargets(sceneOf(odd), { ids: ["s", "n", "m", "w"], field: "fill" }, "#1a2b3c"), {
    ids: ["s", "n", "m"],
    message: "Blocks that do not take it were skipped",
  });
  // Locked or held blocks are left out and named.
  assertEquals(pickTargets(sceneOf(blocks, ["n"]), picking, "pink"), {
    ids: ["s", "m"],
    message: lockedSkipped(),
  });
  assertEquals(pickTargets(sceneOf(blocks, [], ["s", "n", "m"]), picking, "pink"), {
    ids: [],
    message: "Held by Ada",
  });
  // A selection of only a kind with no fill takes nothing, and says so.
  assertEquals(
    pickTargets(sceneOf([block("w", "wormhole")]), {
      ids: ["w"],
      field: "fill",
    }, "#123456"),
    { ids: [], message: "No selected block takes #123456" },
  );
  assertEquals(
    pickTargets(sceneOf([]), picking, "pink").message,
    "The selected blocks are no longer on the board",
  );
  assertEquals([colorName("light_yellow"), colorName("#a1b2c3")], ["Light yellow", "#A1B2C3"]);
});
