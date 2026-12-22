/**
 * @module
 * A drawing's bar, opacity, flips and export (#1899). Ordinary: the Tool menu switches the pen and
 * the highlighter and Opacity sets 10% to 100%, each one `board.block.style` over the whole
 * selection (one change, one undo step); a drawing with no opacity of its own draws as its tool
 * does, and flips mirror its points in its box. Boundary: 0.1 and 1 are taken, 0.09 and 1.01 are
 * not. Hostile: `board.block.style` refuses an opacity out of range, not a number or text by name,
 * and a hand-written board reads such a value as none; prototype names and look-alike ids are
 * no drawing. Export: no `#1e1e1e` is left, the SVG writes the theme's ink and the opacity, and
 * the paint the PNG export draws with reads the same opacity.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  checkStyle,
  HIGHLIGHTER_OPACITY,
  MINIMUM_STROKE_OPACITY,
  readStyle,
  strokeInk,
  strokePointsInBox,
  type StyleRefusal,
} from "@notorious/model/blocks";
import { FALLBACK_THEME, type SceneBlock, strokePaint } from "@notorious/canvas/plugin";
import { COLOR_TOKENS, hasIcon, OPACITY_TOKENS } from "@notorious/ui";
import { PEN_CHOICES } from "../src/penChoices.ts";
import { EXPORT_INK, STROKE, strokeSvg } from "../model.ts";
import { strokeOutline } from "../src/strokeDrawing.ts";
import {
  OPACITY_CHOICES,
  OPACITY_SECTION,
  OPACITY_STOPS,
  opacityState,
  TOOL_CHOICES,
  TOOL_SECTION,
  toolState,
} from "../src/strokeToolbar.ts";
import { boardPoints, turnIntoShapeRows } from "../src/strokeView.ts";

/**
 * A drawing 104 by 12 with a level line, as the scene holds it.
 */
function drawing(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "d1",
    kind: "stroke",
    x: 0,
    y: 0,
    w: 104,
    h: 12,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: { pen: "pen", borderWidth: 4 },
    points: [2, 4, 0.5, 102, 10, 0.5],
    ...fields,
  };
}

/**
 * What the stroke kind refuses of a patch, handed in as plain JavaScript hands it: any value.
 */
function refusalOf(patch: unknown): StyleRefusal | null {
  return Reflect.apply(checkStyle, undefined, [STROKE, patch]);
}

Deno.test("opacity: a drawing with none draws as its tool does, the highlighter at the token's 35%", () => {
  assertEquals(strokeInk({ style: {} }).opacity, 1);
  assertEquals(strokeInk({ style: { pen: "pen" } }).opacity, 1);
  assertEquals(strokeInk({ style: { pen: "highlighter" } }).opacity, HIGHLIGHTER_OPACITY);
  // The model's number is the design token's number.
  assertEquals(HIGHLIGHTER_OPACITY, OPACITY_TOKENS["highlighter-opacity"]);
  // Its own opacity wins over its tool's, for either tool.
  assertEquals(strokeInk({ style: { pen: "pen", strokeOpacity: 0.4 } }).opacity, 0.4);
  assertEquals(strokeInk({ style: { pen: "highlighter", strokeOpacity: 1 } }).opacity, 1);
  assertEquals(strokeInk({ style: { strokeOpacity: MINIMUM_STROKE_OPACITY } }).opacity, 0.1);
});

Deno.test("opacity: a value out of range, not a number or not finite is read as none", () => {
  const hostile: unknown[] = [0, 0.09, 1.01, -1, NaN, Infinity, -Infinity, "0.5", null, {}, []];
  for (const value of hostile) {
    // Written by hand into a board's style, as a file or a bad agent could.
    const style = Object.fromEntries([["pen", "highlighter"], ["strokeOpacity", value]]);
    const read = readStyle(STROKE, style);
    assertEquals(read.strokeOpacity, undefined, String(value));
    assertEquals(
      strokeInk({ style: { pen: "highlighter", ...read } }).opacity,
      HIGHLIGHTER_OPACITY,
      String(value),
    );
    // Even a style that skipped the read draws in range.
    const raw = strokeInk({ style: { pen: "pen", strokeOpacity: Number(value) } }).opacity;
    assert(raw >= MINIMUM_STROKE_OPACITY && raw <= 1, String(value));
  }
});

Deno.test("board.block.style: opacity from 0.1 to 1 is taken, outside it is refused by name", () => {
  for (const value of [0.1, 0.35, 0.5, 1, null]) {
    assertEquals(refusalOf({ strokeOpacity: value }), null, String(value));
  }
  for (const value of [0, 0.09, 1.01, -0.5, 2, NaN, Infinity, "0.5", true, {}, []]) {
    const refused = refusalOf({ strokeOpacity: value });
    assertEquals(refused?.field, "strokeOpacity", String(value));
    assert(refused?.message.includes("0.1 to 1"), refused?.message);
  }
});

Deno.test("opacity: prototype names and a look-alike field are refused, never read", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const refused = refusalOf(Object.fromEntries([[word, 0.5]]));
      assert(refused !== null || word === "constructor", word);
    }
    // A look-alike name (Cyrillic o) is no field.
    assert(refusalOf(Object.fromEntries([["strоkeOpacity", 0.5]])) !== null);
  });
});

Deno.test("the Tool menu: the pen and the highlighter, one board.block.style over the selection", () => {
  assertEquals(TOOL_CHOICES.map((choice) => choice.id), ["pen", "highlighter"]);
  const selection = { blocks: [drawing({ id: "a" }), drawing({ id: "b" })] };
  const inputs = TOOL_CHOICES.map((choice) => choice.inputs(selection));
  assertEquals(inputs, [
    [{ ids: ["a", "b"], patch: { pen: "pen" } }],
    [{ ids: ["a", "b"], patch: { pen: "highlighter" } }],
  ]);
  assertEquals(TOOL_CHOICES.map((choice) => choice.command), [
    "board.block.style",
    "board.block.style",
  ]);
  // Nothing selected runs nothing.
  assertEquals(TOOL_CHOICES[0]?.inputs({ blocks: [] }), []);
  // The state is the one tool, or mixed.
  assertEquals(toolState(selection), "pen");
  const mixed = {
    blocks: [drawing({ id: "a" }), drawing({ id: "b", style: { pen: "highlighter" } })],
  };
  assertEquals(toolState(mixed), "mixed");
  assertEquals(toolState({ blocks: [] }), undefined);
  // The bar's first slot of a drawing's own controls, before the ink.
  assertEquals(TOOL_SECTION.controls[0]?.id, "tool");
});

Deno.test("the Opacity menu: 10% to 100%, a drawing with none shown at its tool's", () => {
  assertEquals(OPACITY_STOPS[0], 10);
  assertEquals(OPACITY_STOPS.at(-1), 100);
  assert(OPACITY_STOPS.every((percent) => percent >= 10 && percent <= 100));
  const selection = { blocks: [drawing({ id: "a" })] };
  const sets = OPACITY_CHOICES.map((choice) => choice.inputs(selection));
  assertEquals(sets[0], [{ ids: ["a"], patch: { strokeOpacity: 0.1 } }]);
  assertEquals(sets.at(-1), [{ ids: ["a"], patch: { strokeOpacity: 1 } }]);
  // Every stop is a value the field takes.
  for (const set of sets) {
    const [input] = set;
    assertEquals(refusalOf(Reflect.get(Object(input), "patch")), null);
  }
  assertEquals(opacityState(selection), "100");
  assertEquals(
    opacityState({ blocks: [drawing({ style: { pen: "highlighter" } })] }),
    "35",
  );
  assertEquals(opacityState({ blocks: [drawing({ style: { strokeOpacity: 0.5 } })] }), "50");
  assertEquals(
    opacityState({
      blocks: [drawing({ id: "a" }), drawing({ id: "b", style: { strokeOpacity: 0.5 } })],
    }),
    "mixed",
  );
  assertEquals(OPACITY_SECTION.controls[0]?.id, "opacity");
  assert(OPACITY_SECTION.order > TOOL_SECTION.order);
});

Deno.test("flips: a drawing's points are mirrored in its box, and the outline follows", () => {
  const block = {
    w: 104,
    h: 12,
    style: { pen: "pen" as const, borderWidth: 4 },
    points: [2, 4, 0.5, 102, 10, 0.5],
  };
  const plain = strokePointsInBox(block);
  const across = strokePointsInBox({ ...block, flipX: true });
  const down = strokePointsInBox({ ...block, flipY: true });
  assertEquals(across.map((point) => point.x), plain.map((point) => 104 - point.x));
  assertEquals(across.map((point) => point.y), plain.map((point) => point.y));
  assertEquals(down.map((point) => point.y), plain.map((point) => 12 - point.y));
  // Flipped twice is the same line.
  const both = strokePointsInBox({ ...block, flipX: true, flipY: true });
  assertEquals(both.map((point) => point.x), plain.map((point) => 104 - point.x));
  // The outline is worked out again for a flip, and again back.
  const drawn = drawing();
  const first = strokeOutline(drawn);
  const flipped = strokeOutline({ ...drawn, flipX: true });
  assert(first !== flipped);
  assertEquals(strokeOutline({ ...drawn, flipX: false }), first);
  // Mirrored is not the same polygon.
  assert(first.join() !== flipped.join());
});

Deno.test("the drawing's kind rules: it turns and flips, and its menu names the flips and Turn into shape", () => {
  assertEquals([STROKE.rotatable, STROKE.flips], [true, true]);
  assertEquals(STROKE.interaction.kindRows, [
    "turn-into-shape",
    "flip-horizontal",
    "flip-vertical",
  ]);
});

Deno.test("Turn into shape: one clear drawing is one board.stroke.recognize that replaces it", () => {
  const corners = [[0, 0], [100, 0], [100, 80], [0, 80], [0, 0]] as const;
  const points: number[] = [];
  for (let side = 0; side < 4; side++) {
    const [from, to] = [corners[side], corners[side + 1]];
    for (let step = 0; step < 20; step++) {
      points.push(
        (from?.[0] ?? 0) + ((to?.[0] ?? 0) - (from?.[0] ?? 0)) * step / 20 + 2,
        (from?.[1] ?? 0) + ((to?.[1] ?? 0) - (from?.[1] ?? 0)) * step / 20 + 2,
        0.5,
      );
    }
  }
  points.push(2, 2, 0.5);
  const square = drawing({ id: "sq", x: 50, y: 60, w: 108, h: 88, points });
  const [row] = turnIntoShapeRows([square]);
  assertEquals(row?.id, "turn-into-shape");
  assert(row !== undefined && "command" in row.does);
  assertEquals(row.does.command, "board.stroke.recognize");
  const input = "input" in row.does ? row.does.input : undefined;
  assertEquals(Reflect.get(Object(input), "replaces"), "sq");
  assertEquals(Reflect.get(Object(input), "points"), boardPoints(square));
  assertEquals(
    boardPoints(square)[0],
    50 + (strokePointsInBox(square)[0]?.x ?? NaN),
    "placed from the box's corner in board units",
  );
  // Two drawings, a turned drawing and a dot offer no row (rule N2).
  assertEquals(turnIntoShapeRows([square, drawing({ id: "other" })]), []);
  assertEquals(turnIntoShapeRows([{ ...square, rotation: 30 }]), []);
  assertEquals(turnIntoShapeRows([drawing({ points: [2, 2, 0.5] })]), []);
  assertEquals(turnIntoShapeRows([]), []);
});

Deno.test("the Lasso has a key: Shift+L, and no other choice takes it", () => {
  const lasso = PEN_CHOICES.find((choice) => choice.id === "lasso");
  assertEquals(lasso?.key, "Shift+L");
  assertEquals(lasso?.tool, "lasso");
  const keys = PEN_CHOICES.flatMap((choice) => choice.key === undefined ? [] : [choice.key]);
  assertEquals(new Set(keys).size, keys.length, "no key twice");
  assertEquals(keys, ["Shift+P", "E", "Shift+L"]);
});

Deno.test("the Pen flyout's choices each draw their own icon, the erasers apart, and every icon exists", () => {
  const icons = PEN_CHOICES.map((choice) => choice.icon);
  assertEquals(new Set(icons).size, icons.length, "no icon twice");
  assertEquals(PEN_CHOICES.find((choice) => choice.id === "precise-eraser")?.icon, "eraser-part");
  assertEquals(PEN_CHOICES.find((choice) => choice.id === "eraser")?.icon, "eraser");
  for (const icon of icons) assertEquals(hasIcon(icon), true, `${icon} is in the set`);
  assertEquals(hasIcon("eraser-part-unheard-of"), false);
});

Deno.test("export: no #1e1e1e is left; the SVG writes the theme's ink and the opacity", () => {
  assertEquals(EXPORT_INK, COLOR_TOKENS.foreground.light);
  assertEquals(EXPORT_INK.includes("1e1e1e"), false);
  const block = {
    w: 104,
    h: 12,
    points: [2, 4, 0.5, 102, 10, 0.5],
    style: { pen: "pen" as const, borderWidth: 4 },
  };
  const svg = strokeSvg(block);
  assert(!svg.includes("#1e1e1e"), svg);
  assert(svg.includes(`stroke="${COLOR_TOKENS.foreground.light}"`), svg);
  assert(svg.includes('stroke-opacity="1"'), svg);
  const faded = strokeSvg({ ...block, style: { ...block.style, strokeOpacity: 0.4 } });
  assert(faded.includes('stroke-opacity="0.4"'), faded);
  const marker = strokeSvg({ ...block, style: { pen: "highlighter", border: "yellow" } });
  assert(marker.includes('stroke-opacity="0.35"'), marker);
  // A flipped drawing writes the mirrored path.
  assert(strokeSvg({ ...block, flipX: true }) !== svg);
  // The PNG export paints with the same opacity the SVG writes.
  assertEquals(
    strokePaint({ style: { pen: "pen", strokeOpacity: 0.4 } }, FALLBACK_THEME).alpha,
    0.4,
  );
  assertEquals(strokePaint({ style: { pen: "highlighter" } }, FALLBACK_THEME).alpha, 0.35);
});
