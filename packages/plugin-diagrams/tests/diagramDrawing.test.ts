/**
 * @module
 * How the canvas draws a Mermaid diagram (#1263, ADR-0334): a card close up and a tile far out,
 * never edited by a click; until its drawing is made, the type of diagram its source opens with,
 * or "can't be drawn", said from the catalog; its header names it by the title its source gives
 * (#1904), else its type as the placeholder; once drawn, the drawing fitted whole and centered inside the
 * card, never stretched; and in a picture of the board, the drawing the source hands for it, at
 * its own resolution. Hostile: sizes that are no sizes, prototype words and script-shaped source,
 * and a context that cannot draw images. The page composed with the plugin draws a diagram by this
 * drawing (ADR-0364 addendum, ADR-0391).
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  FALLBACK_THEME,
  type ImageContext,
  paintBlock,
  rulesOf,
  type SceneBlock,
  type ShapePen,
} from "@notorious/canvas/plugin";
import { composePage } from "@notorious/app/page";
import { DIAGRAMS_PAGE } from "../module.ts";
import {
  DIAGRAM_INSET,
  DIAGRAM_RADIUS,
  diagramCaption,
  diagramPicture,
  drawsSkeleton,
  fittedInside,
  MERMAID_DRAWING,
} from "../src/diagramDrawing.ts";
import { MERMAID_VIEW } from "../src/diagramView.ts";
import { MERMAID } from "../model.ts";
import { SKELETON_NODES } from "../src/diagramDefinition.ts";
import { BoundsPen } from "./boundsPen.ts";

/**
 * A pen that notes each shape and fill it is asked for, as text, in `calls`.
 */
function recordingPen(calls: string[]): ShapePen {
  const pen: ShapePen = {
    rect: (...args) => (calls.push(`rect ${args.join(" ")}`), pen),
    roundRect: (...args) => (calls.push(`roundRect ${args.join(" ")}`), pen),
    circle: () => (calls.push("circle"), pen),
    ellipse: () => (calls.push("ellipse"), pen),
    poly: () => (calls.push("poly"), pen),
    moveTo: () => (calls.push("moveTo"), pen),
    lineTo: () => (calls.push("lineTo"), pen),
    fill: (style) => (calls.push(`fill ${style.color}`), pen),
    stroke: () => (calls.push("stroke"), pen),
  };
  return pen;
}

// The image export paints a block by its kind's drawing, which the plugin hands in here.
composePage([DIAGRAMS_PAGE]);

/**
 * The context a picture of the board paints a block with: a 2D canvas's, drawing images when it can.
 */
type PaintingContext = ImageContext & {
  readonly drawImage?: OffscreenCanvasRenderingContext2D["drawImage"];
};

/**
 * A flowchart 400 by 300.
 */
function diagram(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "d1",
    kind: "mermaid",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "",
    text: "flowchart LR\n  a --> b",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    ...fields,
  };
}

/**
 * A context that records every call and every image drawn; with `images` false it cannot draw
 * images, as a test's context need not.
 */
function recordingContext(images: boolean): PaintingContext & { readonly calls: string[] } {
  const calls: string[] = [];
  // Each call is kept as its name and its arguments, so a test reads what was painted.
  const call = (name: string) => (...values: unknown[]) =>
    void calls.push(`${name}(${values.map((value) => String(value)).join(",")})`);
  // The fields a painter sets, then every call of a 2D canvas the painter makes.
  const context: ImageContext = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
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
    fillRect: call("fillRect"),
    fillText: call("fillText"),
    save: call("save"),
    restore: call("restore"),
    translate: call("translate"),
    rotate: call("rotate"),
    scale: call("scale"),
    clip: call("clip"),
    measureText: (text: string) => ({ width: text.length * 7 }),
  };
  // A context with no images is a test's own; one with images records each picture drawn.
  if (!images) return { ...context, calls };
  const drawImage: OffscreenCanvasRenderingContext2D["drawImage"] = (
    image: CanvasImageSource,
    ...place: number[]
  ) => void calls.push(`drawImage(${image === null ? "none" : "image"},${place.join(",")})`);
  return { ...context, drawImage, calls };
}

Deno.test("mermaid drawing: a card close up and a tile far out, never edited by a click", () => {
  const card = new BoundsPen();
  MERMAID_DRAWING.drawShape(card, diagram(), 300, FALLBACK_THEME, false);
  const bounds = card.getLocalBounds();
  assertEquals([Math.round(bounds.width), Math.round(bounds.height)], [400, 300]);
  const tile = new BoundsPen();
  MERMAID_DRAWING.drawShape(tile, diagram(), 300, FALLBACK_THEME, true);
  assertEquals(Math.round(tile.getLocalBounds().width), 400);
  assertEquals([MERMAID_DRAWING.kind, MERMAID_DRAWING.clickEdits], ["mermaid", false]);
  // Its header above the card is grabbed by the band it sits in, named by the diagram's type.
  assertEquals(MERMAID_DRAWING.grip?.above, 40);
  assertEquals(MERMAID_DRAWING.nameLabel?.icon, "workflow");
  // Untitled: its type as the placeholder, drawn in the subtle color.
  assertEquals(MERMAID_DRAWING.nameLabel?.text(diagram()), {
    text: "Flowchart",
    placeholder: true,
  });
  assertEquals(MERMAID_DRAWING.selectionRadius, DIAGRAM_RADIUS);
  assertEquals(MERMAID.interaction.header, { icon: "workflow", tone: "blue" });
  assertEquals(MERMAID_DRAWING.nameLabel?.tone, "blue");
  assertEquals(MERMAID_DRAWING.originalSize(diagram()), null);
  assertEquals(MERMAID_DRAWING.mapLook(diagram(), FALLBACK_THEME).outline, false);
  assertFalse(rulesOf(MERMAID, MERMAID_DRAWING).clickEdits);
  // A person's tool places a diagram with a starting source and opens it (#1412).
  assertEquals(MERMAID_VIEW.tool?.key, "Shift+M");
});

Deno.test("mermaid drawing: its words name its type, then whether it is drawn or cannot be", () => {
  assertEquals(diagramCaption(diagram()), "Flowchart");
  assertEquals(
    diagramCaption(diagram({ text: "sequenceDiagram\n  a->>b: hi" })),
    "Sequence diagram",
  );
  const loading = diagram({ picture: { state: "loading", bitmap: null, url: null, color: null } });
  // While it is drawn its card shows the skeleton, so the canvas draws no words at all.
  assertEquals(diagramCaption(loading), "Flowchart");
  assertEquals(MERMAID_DRAWING.textLook(loading, FALLBACK_THEME), { title: null, body: null });
  assertEquals(MERMAID_DRAWING.textLook(diagram(), FALLBACK_THEME).title, null);
  const failed = diagram({ picture: { state: "failed", bitmap: null, url: null, color: null } });
  assertEquals(diagramCaption(failed), "Flowchart: can't be drawn");
  assertEquals(
    MERMAID_DRAWING.textLook(failed, FALLBACK_THEME).title?.text,
    diagramCaption(failed),
  );
  assertEquals(diagramPicture(failed, 300), null);
});

Deno.test("mermaid drawing: a drawing is fitted whole and centered inside the card", async () => {
  // A wide drawing, 4 by 1, in a box 400 by 300 less the inset round it.
  const bitmap = await createImageBitmap(new ImageData(4, 1));
  const ready = diagram({ picture: { state: "ready", bitmap, url: "blob:x", color: null } });
  const place = diagramPicture(ready, 300);
  const inner = 400 - DIAGRAM_INSET * 2;
  assertEquals(place?.w, inner);
  assertEquals(place?.h, inner / 4);
  assertEquals(place?.x, DIAGRAM_INSET);
  assertEquals(place?.y, (300 - inner / 4) / 2);
  assertEquals(MERMAID_DRAWING.textLook(ready, FALLBACK_THEME), { title: null, body: null });
  assertEquals(
    fittedInside(1, 2, { x: 0, y: 0, w: 100, h: 100 }),
    { x: 25, y: 0, w: 50, h: 100 },
  );
  bitmap.close();
});

Deno.test("mermaid drawing: a picture of the board draws the drawing it is handed", async () => {
  const bitmap = await createImageBitmap(new ImageData(2, 1));
  const ready = diagram({ picture: { state: "ready", bitmap, url: "blob:x", color: null } });
  const context = recordingContext(true);
  paintBlock(context, ready, FALLBACK_THEME, null, { image: bitmap, width: 800, height: 400 });
  const drawn = context.calls.filter((call) => call.startsWith("drawImage"));
  const inner = 400 - DIAGRAM_INSET * 2;
  assertEquals(drawn, [
    `drawImage(image,${DIAGRAM_INSET},${(300 - inner / 2) / 2},${inner},${inner / 2})`,
  ]);
  // No words are painted over a drawing.
  assertFalse(context.calls.some((call) => call.startsWith("fillText")));
  bitmap.close();
});

Deno.test("hostile: no drawing, a context with no images or odd sizes never break a picture", async () => {
  const bitmap = await createImageBitmap(new ImageData(2, 1));
  const ready = diagram({ picture: { state: "ready", bitmap, url: "blob:x", color: null } });
  const plain = recordingContext(false);
  paintBlock(plain, ready, FALLBACK_THEME, null, { image: bitmap, width: 800, height: 400 });
  assertFalse(plain.calls.some((call) => call.startsWith("drawImage")));
  // A picture handed for a diagram that shows none yet paints no picture, and no words either:
  // its skeleton is the card layer's and the canvas's, not a picture's.
  const waiting = recordingContext(true);
  paintBlock(waiting, diagram(), FALLBACK_THEME, null, { image: bitmap, width: 800, height: 400 });
  assertFalse(waiting.calls.some((call) => call.startsWith("drawImage")));
  assertFalse(waiting.calls.some((call) => call.startsWith("fillText(Flowchart")));
  const sizeless = recordingContext(true);
  paintBlock(sizeless, ready, FALLBACK_THEME, null, { image: bitmap, width: 0, height: 400 });
  assertFalse(sizeless.calls.some((call) => call.startsWith("drawImage")));
  for (const side of [0, -1, Number.NaN, Infinity]) {
    assertEquals(diagramPicture({ ...ready, w: side }, side), null);
    const card = new BoundsPen();
    MERMAID_DRAWING.drawShape(card, diagram({ w: side }), side, FALLBACK_THEME, false);
  }
  for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>"]) {
    assertEquals(diagramCaption(diagram({ text: word })), "Mermaid diagram", word);
  }
  bitmap.close();
});

Deno.test("mermaid drawing: the header names a diagram by the title its source gives (#1904)", () => {
  const label = MERMAID_DRAWING.nameLabel;
  assert(label !== undefined && label !== null);
  const titled = diagram({ text: "---\ntitle: Checkout flow\n---\nflowchart LR\n  a --> b" });
  assertEquals(label.text(titled), { text: "Checkout flow", placeholder: false });
  const commented = diagram({ text: "%% title: Login\nsequenceDiagram\n  a->>b: hi" });
  assertEquals(label.text(commented), { text: "Login", placeholder: false });
  // The same source is read once, and a longer one is read again each time.
  assert(label.text(titled) === label.text(titled), "a short source's name is kept");
  const long = diagram({ text: `%% title: Long\nflowchart LR\n${"  a --> b\n".repeat(1_000)}` });
  assertEquals(label.text(long), { text: "Long", placeholder: false });
  // A hostile title is cleaned, and prototype words are plain text.
  const hostile = diagram({ text: "%% title: <b>x</b>\npie" });
  assertEquals(label.text(hostile).text, "<b>x</b>");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(label.text(diagram({ text: `%% title: ${word}\npie` })).text, word);
  }
  assertEquals(label.text(diagram({ text: "" })), { text: "Mermaid diagram", placeholder: true });
});

Deno.test("mermaid drawing: a diagram being drawn shows the kit skeleton's pills, on the card and far out (#1904)", () => {
  const loading = diagram({ picture: { state: "loading", bitmap: null, url: null, color: null } });
  assert(drawsSkeleton(loading));
  assert(drawsSkeleton(diagram()));
  for (const far of [false, true]) {
    const calls: string[] = [];
    const pen = recordingPen(calls);
    MERMAID_DRAWING.drawShape(pen, loading, 300, FALLBACK_THEME, far);
    // The card's own outline, then the skeleton's pills, round, in one fill.
    assertEquals(
      calls.filter((call) => call.startsWith("roundRect")).length >= SKELETON_NODES,
      true,
    );
    assertEquals(calls.at(-1)?.startsWith("fill"), true);
  }
  // A failed diagram, a drawn one and a folded one draw none.
  const failed = diagram({ picture: { state: "failed", bitmap: null, url: null, color: null } });
  assertFalse(drawsSkeleton(failed));
  assertFalse(drawsSkeleton({ ...loading, collapsed: true }));
  assertFalse(
    drawsSkeleton(
      diagram({ picture: { state: "ready", bitmap: null, url: "blob:x", color: null } }),
    ),
  );
  // A box with no room for one pill draws the card alone and never throws.
  const tiny: string[] = [];
  MERMAID_DRAWING.drawShape(recordingPen(tiny), { ...loading, w: 4 }, 4, FALLBACK_THEME, false);
  const card: string[] = [];
  MERMAID_DRAWING.drawShape(recordingPen(card), { ...failed, w: 4 }, 4, FALLBACK_THEME, false);
  assertEquals(tiny, card);
});
