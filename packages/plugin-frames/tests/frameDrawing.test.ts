/**
 * @module
 * How the canvas draws a frame (#58, #128, #174, #215, #216), as the frames plugin hands it in: its
 * rules from the core's definition and this drawing (under every card, a marquee taking it only
 * whole, any handle resizing it, joined by no frame, its name band and border taking a press, a
 * click never editing it); its region filled in the kit Frame's color under its hairline, near and
 * far; its own fill at its opacity, No color leaving its border; a frame hiding its contents an
 * opaque cover with its mark; each fill filling the region once; its name a label above it at one
 * size on screen, and no text inside; its outline on the minimap; no original size. The page
 * composed with the plugin draws a frame by this drawing. Hostile: opacities that are no opacity,
 * sizes that are no size, a mark too small to draw.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { FRAME, NO_STYLE, UNNAMED_FRAME } from "@notorious/model/blocks";
import { translate } from "../src/framesWords.ts";
import {
  FALLBACK_THEME,
  type PenPaint,
  type PenStroke,
  rulesOf,
  type SceneBlock,
  type ShapePen,
} from "@notorious/canvas/plugin";
import {
  drawHiddenMark,
  FRAME_BORDER_WIDTH,
  FRAME_DRAWING,
  FRAME_NAME_BAND,
  FRAME_NAME_LABEL,
  FRAME_RADIUS,
} from "../src/frameDrawing.ts";

/**
 * A frame at the origin, 720 by 460, with `fields` over it.
 */
function frame(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "f1",
    kind: "frame",
    x: 0,
    y: 0,
    w: 720,
    h: 460,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * One call a pen was given: its name and what it painted with.
 */
type PenCall = readonly [string, ...unknown[]];

/**
 * A pen that records what it is asked to draw, as the GPU's would take it.
 */
function recordingPen(): { readonly pen: ShapePen; readonly calls: PenCall[] } {
  const calls: PenCall[] = [];
  const pen: ShapePen = {
    rect: (...values) => (calls.push(["rect", ...values]), pen),
    roundRect: (...values) => (calls.push(["roundRect", ...values]), pen),
    circle: (...values) => (calls.push(["circle", ...values]), pen),
    ellipse: (...values) => (calls.push(["ellipse", ...values]), pen),
    poly: (...values) => (calls.push(["poly", ...values]), pen),
    moveTo: (...values) => (calls.push(["moveTo", ...values]), pen),
    lineTo: (...values) => (calls.push(["lineTo", ...values]), pen),
    fill: (style: PenPaint) => (calls.push(["fill", style]), pen),
    stroke: (style: PenStroke) => (calls.push(["stroke", style]), pen),
  };
  return { pen, calls };
}

/**
 * The paints a frame's drawing makes, one a fill or a stroke: its action, color, opacity and width.
 */
function paints(block: SceneBlock, far = false): string[] {
  const { pen, calls } = recordingPen();
  FRAME_DRAWING.drawShape(pen, block, block.h, FALLBACK_THEME, far);
  return calls.flatMap(([action, style]) => {
    if (action !== "fill" && action !== "stroke") return [];
    const read = (name: string) =>
      typeof style === "object" && style !== null ? Reflect.get(style, name) : undefined;
    const color = Number(read("color")).toString(16);
    const alpha = read("alpha") ?? 1;
    return [action === "fill" ? `fill ${color} ${alpha}` : `stroke ${color} ${read("width")}`];
  });
}

/**
 * How many shapes each fill fills, counted since the paint before it: a region traced twice before
 * one fill is filled twice, so a fill at half opacity draws at three quarters (#215).
 */
function tracesPerFill(block: SceneBlock, far = false): number[] {
  const { pen, calls } = recordingPen();
  FRAME_DRAWING.drawShape(pen, block, block.h, FALLBACK_THEME, far);
  const counts: number[] = [];
  let traced = 0;
  for (const [action] of calls) {
    if (action === "rect" || action === "roundRect" || action === "circle") traced++;
    if (action === "fill") counts.push(traced);
    if (action === "fill" || action === "stroke") traced = 0;
  }
  return counts;
}

const FILL = FALLBACK_THEME.frameFill.toString(16);
const BORDER = `stroke ${FALLBACK_THEME.frameBorder.toString(16)} 1`;

Deno.test("frame drawing: its rules come from the core's definition and this drawing", () => {
  const rules = rulesOf(FRAME, FRAME_DRAWING);
  assertEquals(
    [rules.layer, rules.marquee, rules.minimumSize, rules.resize, rules.joinsFrames],
    [0, "contain", { w: 80, h: 80 }, "free", false],
  );
  assert(rules.canContain);
  assertEquals(rules.grip, FRAME_NAME_BAND);
  assertFalse(rules.clickEdits);
  assertEquals(FRAME_DRAWING.kind, "frame");
  assertEquals(FRAME_DRAWING.addTool, { cursor: "crosshair" });
  assertEquals(rules.addDrag, "box", "its interaction row draws a box");
  assertEquals(
    FRAME_DRAWING.originalSize(frame()),
    null,
    "The reference whiteboard does not scale frames",
  );
  // The header's 40 pixel band above it, and 6 pixels either side of its border.
  assertEquals(FRAME_NAME_BAND, {
    above: 40,
    below: 0,
    left: 0,
    right: 0,
    edge: 6,
    unit: "screen",
    minimumWidth: 32,
  });
});

Deno.test("frame drawing: its region in the kit Frame's color under its hairline, near and far", () => {
  // The scene draws a frame while its name is edited, so its inside must match the kit Frame's.
  for (const far of [false, true]) {
    assertEquals(paints(frame(), far), [`fill ${FILL} 1`, BORDER], `far ${far}`);
  }
  assertEquals(FRAME_DRAWING.mapLook(frame(), FALLBACK_THEME), {
    color: FALLBACK_THEME.frameBorder,
    outline: true,
  });
});

Deno.test("frame drawing: its name is its block header above it, and nothing is written inside", () => {
  assertEquals(FRAME_DRAWING.textLook(frame(), FALLBACK_THEME), { title: null, body: null });
  assert(FRAME_DRAWING.nameLabel === FRAME_NAME_LABEL);
  // Its name is the block header: the 40 pixel band, the frame icon, shown from 32 pixels wide.
  assertEquals(
    [
      FRAME_NAME_LABEL.band,
      FRAME_NAME_LABEL.inset,
      FRAME_NAME_LABEL.minimumWidth,
      FRAME_NAME_LABEL.icon,
    ],
    [40, 0, 32, "frame"],
  );
  assertEquals(FRAME_NAME_LABEL.text(frame()), { text: "Untitled frame", placeholder: true });
  assertEquals(FRAME_NAME_LABEL.text(frame({ title: "Week one" })), {
    text: "Week one",
    placeholder: false,
  });
});

Deno.test("frame drawing: its fill at its opacity, No color leaving its border", () => {
  const blue = (FALLBACK_THEME.palette.get("light_blue")?.fill ?? -1).toString(16);
  const tinted = frame({ style: { fill: "light_blue", fillOpacity: 0.5 } });
  assertEquals(paints(tinted), [`fill ${blue} 0.5`, BORDER]);
  // No color is transparent and keeps the border, at every zoom.
  assertEquals(paints(frame({ style: { fill: "none", fillOpacity: 0.5 } })), [BORDER]);
  assertEquals(paints(frame({ style: { fill: "none" } }), true), [BORDER]);
  // Far out the fill is drawn at its opacity too.
  const far = paints(frame({ style: { fill: "light_blue", fillOpacity: 0.3 } }), true);
  assertEquals(far[0], `fill ${blue} 0.3`);
  // Each fill fills the region once, close up and far out.
  assertEquals(tracesPerFill(tinted), [1]);
  assertEquals(tracesPerFill(tinted, true), [1]);
});

Deno.test("frame drawing: a frame hiding its contents is an opaque cover with its mark", () => {
  for (const far of [false, true]) {
    const covered = paints(frame({ contentHidden: true, style: { fill: "none" } }), far);
    // Its region color first, so it is opaque, then the border, then the eye and its strokes.
    assertEquals(covered[0], `fill ${FILL} 1`);
    assertEquals(covered[1], BORDER);
    assert(covered.length > paints(frame(), far).length, "the mark is drawn");
  }
  // A cover: its region color, the tint, then the mark's pupil, each over one trace.
  const half = frame({ contentHidden: true, style: { fill: "light_blue", fillOpacity: 0.5 } });
  assertEquals(tracesPerFill(half), [1, 1, 1]);
});

Deno.test("hostile: opacities that are no opacity read as unset, and the mark fits any size", () => {
  const blue = (FALLBACK_THEME.palette.get("light_blue")?.fill ?? -1).toString(16);
  for (const fillOpacity of [-1, 2, Number.NaN, "0.5"]) {
    const style: Record<string, unknown> = { fill: "light_blue", fillOpacity };
    assertEquals(paints(frame({ style }))[0], `fill ${blue} 1`, String(fillOpacity));
  }
  for (const [w, h] of [[10, 10], [5000, 3000], [0, 100], [Number.NaN, 100], [-50, 20]]) {
    const { pen, calls } = recordingPen();
    drawHiddenMark(pen, w ?? 0, h ?? 0, FALLBACK_THEME);
    const sized = (w ?? 0) > 0 && (h ?? 0) > 0;
    assertEquals(calls.length > 0, sized, `${w} by ${h}`);
  }
});

/**
 * The calls a frame's drawing makes to trace its region and its border, by shape.
 */
function traced(block: SceneBlock, far: boolean): PenCall[] {
  const { pen, calls } = recordingPen();
  FRAME_DRAWING.drawShape(pen, block, block.h, FALLBACK_THEME, far);
  return calls.filter(([action]) => action === "rect" || action === "roundRect");
}

Deno.test("frame drawing: its corners are 8 at every level, near and far, so they never jump (#1791)", () => {
  assertEquals(FRAME_RADIUS, 8);
  assertEquals(FRAME_DRAWING.selectionRadius, FRAME_RADIUS);
  for (const far of [false, true]) {
    const shapes = traced(frame(), far);
    assert(shapes.length >= 2, "the region and its border are traced");
    for (const [action, , , , , radius] of shapes) {
      assertEquals(action, "roundRect", `far ${far}`);
      assert(
        radius === FRAME_RADIUS || radius === FRAME_RADIUS - FRAME_BORDER_WIDTH / 2,
        `radius ${radius}`,
      );
    }
  }
});

Deno.test("frame drawing: a dashed or dotted border stays a plain stroke far out, a solid one is round (#1791)", () => {
  const dashed = frame({ style: { borderStyle: "dashed" } });
  const far = traced(dashed, true).map(([action]) => action);
  assertEquals(far.at(-1), "rect", "the border far out is the cheap stroke");
  assertEquals(far.at(0), "roundRect", "the region stays round");
});

Deno.test("frame drawing: its border is the 1 its definition declares, on a styled frame too (#1791)", () => {
  assertEquals(FRAME_BORDER_WIDTH, 1);
  assertEquals(FRAME.style.borderWidth?.default, FRAME_BORDER_WIDTH);
  assertEquals(paints(frame({ style: { fill: "none" } })).at(-1), BORDER);
  assertEquals(FRAME_DRAWING.mapLook(frame(), FALLBACK_THEME).outline, true);
});

Deno.test("frame drawing: one untitled word on the canvas, the card, the name field and the export (#1791)", () => {
  // The canvas says the catalog's word, the one the card and the name field say.
  const drawn = FRAME_NAME_LABEL.text(frame()).text;
  assertEquals(drawn, translate("frame.untitled"));
  assertEquals(drawn, translate("frameCard.untitled"));
  assertEquals(drawn, `Untitled ${FRAME.noun.bare}`);
  // JSON Canvas and the Frames list's export write the same word.
  assertEquals(drawn, UNNAMED_FRAME);
});
