/**
 * @module
 * Tests for the canvas's block modules (../src/blocks/): one drawing per kind, the gesture rules
 * derived from the model's definitions, the handles each resize rule offers, grips as data, and
 * the drawing itself through `BlockSprite`: sizes that are not sizes draw nothing, an unknown
 * kind is drawn by the fallback, and every shape keeps to solid fills and strokes so 10,000 tiles
 * stay in a few GPU batches.
 */
import "#sticky-drawing";
import { definitionOf, KNOWN_KINDS } from "./knownKinds.ts";
import { ArgumentError } from "@notorious/validation/errors";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { Graphics, Texture } from "pixi.js";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { BLOCK_DEFINITIONS, blockDefinition, indexByKind, NO_STYLE } from "@notorious/model/blocks";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { drawable, type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FOLDED_STRIP_HEIGHT } from "../src/renderedRect.ts";
import { type BlockDrawing, FALLBACK_DRAWING } from "../src/blocks/drawing.ts";
import { BLOCK_DRAWINGS, drawingOf } from "../src/blocks/registry.ts";
import { FRAME_NAME_BAND } from "./frameStandIn.ts";
import {
  addDragOf,
  cornerRadius,
  gripHolds,
  gripScale,
  GROUP_MINIMUM,
  type HandleRule,
  HANDLES_FOR,
  handlesFor,
  headerBandOnScreen,
  lockLook,
  offeredHandle,
  rulesOf,
  showsDots,
} from "../src/blocks/rules.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { type Handle, handleAt, HANDLES } from "../src/selectionGeometry.ts";

/**
 * Names that must find no drawing: inherited property names, look-alikes and text shaped like
 * markup, among values of every type.
 */
const NOT_KINDS: readonly unknown[] = [
  ...PROTOTYPE_WORDS,
  ...TEXT_EDGES,
  ...VALUE_EDGES,
  "nоte",
  "Note",
  "hologram",
  "text",
  "TextBlock",
];

/**
 * Every drawing the canvas has, the fallback included.
 */
const EVERY_DRAWING: readonly BlockDrawing[] = [...Object.values(BLOCK_DRAWINGS), FALLBACK_DRAWING];

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind: "note",
    x: 0,
    y: 0,
    w: 200,
    h: 120,
    title: "Title",
    text: "a = 1\nb = 2",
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
 * The Graphics a sprite draws its shape into: the first child of its container.
 */
function shapeOf(sprite: BlockSprite): Graphics {
  const shape = sprite.container.children[0];
  if (!(shape instanceof Graphics)) throw new Error("the sprite has no shape");
  return shape;
}

/**
 * The kinds the canvas draws itself; the rest a plugin package hands in when the page is composed
 * (ADR-0364 addendum), and until then they draw the fallback.
 */
const SHARED_KINDS = KNOWN_KINDS.filter((kind) => Object.hasOwn(BLOCK_DRAWINGS, kind));

/**
 * The kinds drawn in this process: the shared ones and the sticky, whose drawing the stickies plugin
 * hands in, joined first here (`#sticky-drawing`) as the page's composition joins it.
 */
const DRAWN_KINDS = KNOWN_KINDS.filter((kind) => drawingOf(kind).kind === kind);

Deno.test("block drawings: every shared kind has one drawing, filed under its name", () => {
  assertEquals(Object.keys(BLOCK_DRAWINGS), SHARED_KINDS);
  const drawings = new Map(Object.entries(BLOCK_DRAWINGS));
  for (const kind of KNOWN_KINDS) {
    if (!SHARED_KINDS.includes(kind)) {
      // The sticky's drawing joined first here; any other plugin's kind waits for its drawing.
      if (kind === "sticky") assertEquals(drawingOf(kind).kind, "sticky");
      else {assertEquals(
          drawingOf(kind),
          FALLBACK_DRAWING,
          `${kind} waits for its plugin's drawing`,
        );}
      continue;
    }
    assertEquals(drawingOf(kind), drawings.get(kind));
    assertEquals(drawingOf(kind).kind, kind);
    assert(Object.isFrozen(drawingOf(kind)), kind);
  }
  assertEquals(FALLBACK_DRAWING.kind, null);
});

Deno.test("block drawings: a name that is no kind finds the fallback, never a property", () => {
  for (const name of NOT_KINDS) {
    const label = typeof name === "string" ? JSON.stringify(name) : typeof name;
    assertEquals(drawingOf(name), FALLBACK_DRAWING, label);
  }
});

Deno.test("block rules: each kind's gesture rules come from its definition", () => {
  const rows = DRAWN_KINDS.map((kind) => {
    const rules = rulesOf(definitionOf(kind), drawingOf(kind));
    return [kind, rules.layer, rules.marquee, rules.minimumSize, rules.resize, rules.joinsFrames];
  });
  assertEquals(rows, [
    ["note", 1, "touch", { w: 160, h: 40 }, "grows-with-content", true],
    ["sticky", 1, "touch", { w: 80, h: 40 }, "keep-ratio", true],
    ["boardLink", 1, "touch", { w: 200, h: 140 }, "free", true],
    ["textBlock", 1, "touch", { w: 4, h: 4 }, "width-or-scale", true],
    ["linkCard", 1, "touch", { w: 160, h: 64 }, "free", true],
  ]);
  assert(rulesOf(BLOCK_DEFINITIONS.note, BLOCK_DRAWINGS.note).clickEdits);
  assert(rulesOf(definitionOf("sticky"), drawingOf("sticky")).clickEdits);
  // A sticky draws no hover outline and shows its dots only when selected (ADR-0442).
  assertFalse(rulesOf(definitionOf("sticky"), drawingOf("sticky")).hoverOutline);
  assertEquals(rulesOf(definitionOf("sticky"), drawingOf("sticky")).dots, "selected");
  assert(rulesOf(BLOCK_DEFINITIONS.note, BLOCK_DRAWINGS.note).hoverOutline);
  // A board link opens its board from its Open arrow or a double click (#417), never a click.
  assertFalse(rulesOf(BLOCK_DEFINITIONS.boardLink, BLOCK_DRAWINGS.boardLink).clickEdits);
});

Deno.test("block rules: a kind with no definition is a card selected by touch, never resized", () => {
  const rules = rulesOf(blockDefinition("hologram"), drawingOf("hologram"));
  assertEquals(rules, {
    layer: 1,
    marquee: "touch",
    minimumSize: GROUP_MINIMUM,
    resize: "none",
    joinsFrames: true,
    canContain: false,
    clickEdits: false,
    grip: null,
    addDrag: null,
    dots: "hover",
    hoverOutline: true,
    cornersOnly: false,
    addCursor: "crosshair",
    rotatable: false,
    gathers: false,
    selectionOffset: "inset",
    selectionRadius: 0,
  });
  assert(Object.isFrozen(rules));
});

Deno.test("block rules: each resize rule offers its own handles", () => {
  assertEquals([...HANDLES_FOR.free].sort(), [...HANDLES].sort());
  assertEquals([...HANDLES_FOR["keep-ratio"]].sort(), ["ne", "nw", "se", "sw"]);
  assertEquals([...HANDLES_FOR["width-reflow"]].sort(), ["e", "w"]);
  // A note's height is a minimum, set by any of its eight handles (ADR-0087).
  assertEquals([...HANDLES_FOR["grows-with-content"]].sort(), [...HANDLES].sort());
  assertEquals([...HANDLES_FOR.none], []);
  const offered = (rule: HandleRule) => HANDLES.map((handle) => offeredHandle(rule, handle));
  assertEquals(offered("free"), [...HANDLES]);
  // A width only block takes a corner as the side it is on, and its top and bottom as nothing.
  const reflow = new Map(HANDLES.map((handle) => [handle, offeredHandle("width-reflow", handle)]));
  assertEquals(reflow.get("ne"), "e");
  assertEquals(reflow.get("se"), "e");
  assertEquals(reflow.get("nw"), "w");
  assertEquals(reflow.get("sw"), "w");
  assertEquals(reflow.get("n"), undefined);
  assertEquals(reflow.get("s"), undefined);
  assertEquals(offered("keep-ratio").filter((handle) => handle !== undefined).sort(), [
    "ne",
    "nw",
    "se",
    "sw",
  ]);
  assertEquals(offered("none").filter((handle) => handle !== undefined), []);
  const rules: readonly HandleRule[] = [
    "free",
    "keep-ratio",
    "width-reflow",
    "width-or-scale",
    "grows-with-content",
    "none",
  ];
  for (const rule of rules) {
    assertEquals(offeredHandle(rule, undefined), undefined);
  }
});

Deno.test("block rules: a block too small on screen offers its one corner, mapped by its rule", () => {
  // At 30% a 100 by 60 block is 30 by 18 pixels: only its bottom right corner is offered.
  const bounds = { x: 0, y: 0, w: 100, h: 60 };
  const corner = handleAt(bounds, { x: 100, y: 60 }, 0.3);
  assertEquals(corner, "se");
  assertEquals(handleAt(bounds, { x: 0, y: 0 }, 0.3), undefined, "the other corners are not");
  // At 10% it is 10 by 6 pixels, under 16: no handle at all, only a move.
  assertEquals(handleAt(bounds, { x: 100, y: 60 }, 0.1), undefined);
  const taken: Record<HandleRule, Handle | undefined> = {
    "free": offeredHandle("free", corner),
    "keep-ratio": offeredHandle("keep-ratio", corner),
    "width-reflow": offeredHandle("width-reflow", corner),
    "width-or-scale": offeredHandle("width-or-scale", corner),
    "grows-with-content": offeredHandle("grows-with-content", corner),
    "none": offeredHandle("none", corner),
  };
  assertEquals(taken, {
    "free": "se",
    "keep-ratio": "se",
    "width-reflow": "e",
    "width-or-scale": "se",
    "grows-with-content": "se",
    "none": undefined,
  });
});

Deno.test("block rules: a grip takes the band outside the block and never its inside", () => {
  const rect = { x: 100, y: 100, w: 200, h: 100 };
  // A frame's name band at 100%: the 28 pixels above it, across its width.
  assert(gripHolds(FRAME_NAME_BAND, rect, { x: 150, y: 72 }, 1));
  assert(gripHolds(FRAME_NAME_BAND, rect, { x: 100, y: 99.9 }, 1));
  assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: 150, y: 71.9 }, 1), "above the band");
  assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: 150, y: 150 }, 1), "the frame's inside");
  assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: 99, y: 90 }, 1), "left of the band");
  assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: 150, y: 207 }, 1), "below the frame");
  const around = {
    above: 5,
    below: 5,
    left: 5,
    right: 5,
    edge: 0,
    unit: "board",
    minimumWidth: 0,
  } as const;
  assertFalse(gripHolds(around, rect, { x: 150, y: 100 }, 1), "no edge band, no edge");
  assert(gripHolds(around, rect, { x: 96, y: 150 }, 1));
  assert(
    gripHolds(around, rect, { x: 304, y: 204 }, 0.25),
    "a band in board units ignores the zoom",
  );
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: value, y: 80 }, 1), String(value));
    assertFalse(gripHolds(FRAME_NAME_BAND, { ...rect, w: value }, { x: 150, y: 80 }, 1));
    assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: 150, y: 80 }, value), `zoom ${value}`);
  }
});

Deno.test("block rules: a frame's border band is 6 pixels either side of its edge", () => {
  const rect = { x: 0, y: 0, w: 1_000, h: 600 };
  for (const zoom of [0.25, 1, 4]) {
    const px = (pixels: number) => pixels / zoom;
    // Outside and inside the left edge, halfway down; inside the bottom edge.
    assert(gripHolds(FRAME_NAME_BAND, rect, { x: px(-5.9), y: 300 }, zoom), `${zoom} outside`);
    assert(gripHolds(FRAME_NAME_BAND, rect, { x: px(5.9), y: 300 }, zoom), `${zoom} inside`);
    assert(gripHolds(FRAME_NAME_BAND, rect, { x: 500, y: 600 - px(5.9) }, zoom), `${zoom} bottom`);
    assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: px(6.1), y: 300 }, zoom), `${zoom} body`);
    assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: px(-6.1), y: 300 }, zoom), `${zoom} board`);
    assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: 500, y: 300 }, zoom), `${zoom} middle`);
  }
  assertEquals(FRAME_NAME_BAND.edge, 6);
});

Deno.test("block rules: a frame's name band is 28 pixels on screen at every zoom", () => {
  const rect = { x: 0, y: 0, w: 10_000, h: 1_000 };
  for (const zoom of [0.01, 0.05, 0.25, 1, 4]) {
    // Just inside and just past the band's top edge, 28 pixels above the frame on screen.
    assert(gripHolds(FRAME_NAME_BAND, rect, { x: 10, y: -27.9 / zoom }, zoom), `${zoom} inside`);
    assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: 10, y: -28.1 / zoom }, zoom), `${zoom}`);
    assertEquals(gripScale(FRAME_NAME_BAND, zoom), 1 / zoom);
  }
  // A frame under 40 pixels wide on screen has no name band: 2,000 units at 1% is 20 pixels.
  // Ten pixels above it is past its border band, so nothing takes the press there.
  assertFalse(gripHolds(FRAME_NAME_BAND, { ...rect, w: 2_000 }, { x: 10, y: -1_000 }, 0.01));
  // Its border still takes it, so a frame too narrow for its name can be selected.
  assert(gripHolds(FRAME_NAME_BAND, { ...rect, w: 2_000 }, { x: 10, y: -100 }, 0.01));
  assertFalse(gripHolds(FRAME_NAME_BAND, { ...rect, w: 39 }, { x: 10, y: -10 }, 1));
  assert(gripHolds(FRAME_NAME_BAND, { ...rect, w: 40 }, { x: 10, y: -10 }, 1));
  for (const zoom of [0, -1, Number.NaN, Number.MIN_VALUE]) {
    assertFalse(gripHolds(FRAME_NAME_BAND, rect, { x: 10, y: -10 }, zoom), String(zoom));
  }
});

/**
 * Draws `shown` near and far with `drawing` and checks nothing was drawn.
 */
function expectNothingDrawn(drawing: BlockDrawing, shown: SceneBlock): void {
  const sprite = new BlockSprite(shown, drawing, FALLBACK_THEME);
  for (const far of [false, true]) {
    sprite.draw({ ...shown, title: `${far}` }, [], FALLBACK_THEME, true, far);
    assertEquals(shapeOf(sprite).context.instructions.length, 0, `${shown.w}x${shown.h} ${far}`);
  }
  sprite.destroy();
}

Deno.test("block sprite: sizes that are not sizes draw nothing and throw nothing", () => {
  for (const drawing of EVERY_DRAWING) {
    for (const side of [Number.NaN, 0, -1, -0, Number.POSITIVE_INFINITY, -Infinity]) {
      expectNothingDrawn(drawing, block({ kind: drawing.kind ?? "hologram", w: side }));
      expectNothingDrawn(drawing, block({ kind: drawing.kind ?? "hologram", h: side }));
    }
  }
  assertFalse(drawable(block({ w: 10 }), Number.NaN));
  assert(drawable(block({ w: 10 }), 1));
});

Deno.test("block drawings: a note goes back to a new one's width, a sticky to a new one's size", () => {
  const note = block({ kind: "note", w: 900, h: 260 });
  assertEquals(BLOCK_DRAWINGS.note.originalSize(note), {
    w: BLOCK_DEFINITIONS.note.defaultSize.w,
    h: 260,
  });
  // A sticky keeps its shape (ADR-0086), so it goes back to a new one's whole size.
  const sticky = block({ kind: "sticky", w: 1, h: 1 });
  assertEquals(drawingOf("sticky").originalSize(sticky), definitionOf("sticky").defaultSize);
  assertEquals(FALLBACK_DRAWING.originalSize(block({ kind: "hologram" })), null);
  assertEquals(drawingOf("constructor").originalSize(block({ kind: "constructor" })), null);
});

Deno.test("block drawings: an original size is always a size, whatever the block's", () => {
  for (const side of [...NUMERIC_EDGES, Number.NaN, 0, -1]) {
    const sticky = drawingOf("sticky").originalSize(block({ kind: "sticky", w: side, h: side }));
    assertEquals(sticky, definitionOf("sticky").defaultSize, `sticky from ${side}`);
  }
  for (const kind of ["note"] as const) {
    const definition = definitionOf(kind);
    for (const side of [...NUMERIC_EDGES, Number.NaN, 0, -1]) {
      const size = drawingOf(kind).originalSize(block({ kind, w: side, h: side }));
      assert(size !== null, kind);
      assertEquals(size.w, definition.defaultSize.w, `${kind} width from ${side}`);
      const usable = Number.isFinite(side) && side > 0;
      assertEquals(size.h, usable ? side : definition.defaultSize.h, `${kind} height ${side}`);
    }
  }
});

Deno.test("block sprite: a kind this build does not know is drawn as an outline, no text", () => {
  const shown = block({ kind: "__proto__" });
  const sprite = new BlockSprite(shown, drawingOf(shown.kind), FALLBACK_THEME);
  sprite.draw(shown, [], FALLBACK_THEME, true);
  const instructions = shapeOf(sprite).context.instructions;
  assertEquals(instructions.map((instruction) => instruction.action), ["stroke"]);
  // No title is made for a block with none (#159): the shape and the empty lines alone.
  const children = sprite.container.children;
  assertEquals(children.length, 2);
  assertEquals(children.at(-1)?.children.length, 0);
  sprite.destroy();
});

/**
 * A field of a value Pixi hands back, read as a property would be (a getter included), or
 * undefined when the value is not an object.
 */
function fieldOf(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
}

/**
 * Draws one shape and checks it is solid fills and strokes only, in one batch shape.
 */
function expectSolidShape(drawing: BlockDrawing, far: boolean, collapsed: boolean): void {
  const card = new Graphics();
  // A drawing is drawn from its points (ADR-0106), so it is given a line.
  const drawn = drawing.kind !== null && definitionOf(drawing.kind).fields.points === true
    ? { points: [10, 10, 0.5, 60, 40, 0.7, 110, 20, 0.5] }
    : {};
  drawing.drawShape(
    card,
    block({ collapsed, ...drawn }),
    collapsed ? FOLDED_STRIP_HEIGHT : 120,
    FALLBACK_THEME,
    far,
  );
  const instructions = card.context.instructions;
  // A text block close up is only its text, so its shape draws nothing; a group never draws
  // (ADR-0126), its members do.
  const gathers = drawing.kind !== null && definitionOf(drawing.kind).fields.members === true;
  const bare = (drawing.kind === "textBlock" && !far) || gathers;
  assert(bare ? instructions.length === 0 : instructions.length > 0, `${drawing.kind} draws`);
  for (const instruction of instructions) {
    assert(["fill", "stroke"].includes(instruction.action), instruction.action);
    const texture = fieldOf(fieldOf(instruction.data, "style"), "texture");
    assert(texture === Texture.WHITE, `${drawing.kind} ${instruction.action}`);
  }
  assertEquals(card.filters ?? null, null);
  assertEquals(card.mask ?? null, null);
  assertEquals(card.children.length, 0, "no added display object");
  card.destroy();
}

Deno.test("block sprite: every shape is solid fills and strokes, with no filter or mask", () => {
  for (const drawing of EVERY_DRAWING) {
    for (const far of [false, true]) {
      expectSolidShape(drawing, far, false);
      expectSolidShape(drawing, far, true);
    }
  }
});

Deno.test("block sprite: a note's title is its header above the card, never inside it", () => {
  assertEquals(drawingOf("sticky").nameLabel, null);
  assertEquals(FALLBACK_DRAWING.nameLabel, null);
  const header = drawingOf("note").nameLabel;
  assertEquals([header?.band, header?.icon], [40, "notepad-text"]);
  assertEquals(drawingOf("note").grip?.above, 40);
  for (const title of ["", "Budget"]) {
    const look = BLOCK_DRAWINGS.note.textLook(block({ title }), FALLBACK_THEME);
    assertEquals(look.title, null, title);
  }
  const note = BLOCK_DRAWINGS.note.textLook(block({ title: "Budget" }), FALLBACK_THEME);
  assertEquals(note.body?.color, FALLBACK_THEME.cardForeground);
  // Its prose in the canvas face at 15, its sums in mono at 14 (#1875).
  assertEquals(note.body?.fontFamily, FALLBACK_THEME.fontCanvas, "a note names no face");
  assertEquals(note.body?.expressions, { fontFamily: FALLBACK_THEME.fontCanvasMono, fontSize: 14 });
  assertEquals([note.body?.fontSize, note.body?.align, note.body?.verticalAlign], [
    15,
    "left",
    "top",
  ]);
  // A sticky's title is the first line of its fitted text (#106), in its paper's ink (ADR-0442).
  const sticky = drawingOf("sticky").textLook(block({ title: "Pack" }), FALLBACK_THEME);
  assertEquals(sticky.title, null);
  assertEquals(sticky.body?.color, 0x1a1a1a);
  assertEquals(sticky.fitted?.fit.text.split("\n")[0], "Pack");
  assertEquals(FALLBACK_DRAWING.textLook(block(), FALLBACK_THEME), { title: null, body: null });
});

Deno.test("block drawings: a drawing registered twice or as another kind is refused", () => {
  const index = (table: Record<string, BlockDrawing>) =>
    indexByKind(table, (drawing: BlockDrawing) => drawing.kind, "test drawings", false);
  assertEquals([...index({ ...BLOCK_DRAWINGS }).keys()], SHARED_KINDS);
  assertThrows(
    () => index({ ...BLOCK_DRAWINGS, frame: BLOCK_DRAWINGS.note }),
    ArgumentError,
    "file note under frame",
  );
  assertThrows(
    () => index({ ...BLOCK_DRAWINGS, note: FALLBACK_DRAWING }),
    ArgumentError,
    "file null under note",
  );
});

Deno.test("block drawings: a note's header shows its title, or Untitled note in the placeholder color", () => {
  const header = drawingOf("note").nameLabel;
  assertEquals(header?.text(block({ title: "Mine" })), { text: "Mine", placeholder: false });
  assertEquals(header?.text(block({ title: "" })), { text: "Untitled note", placeholder: true });
  assertEquals(header?.text(block({ title: "   " })), { text: "Untitled note", placeholder: true });
  // Folded or open, the card draws no title of its own.
  const look = BLOCK_DRAWINGS.note.textLook(block({ collapsed: true, title: "" }), FALLBACK_THEME);
  assertEquals(look.title, null);
});

Deno.test("block rules: the add drag and the dots come from the kind's interaction row", () => {
  assertEquals(rulesOf(BLOCK_DEFINITIONS.textBlock, BLOCK_DRAWINGS.textBlock).addDrag, "width");
  assertEquals(rulesOf(BLOCK_DEFINITIONS.note, BLOCK_DRAWINGS.note).addDrag, "box");
  assertEquals(rulesOf(BLOCK_DEFINITIONS.boardLink, BLOCK_DRAWINGS.boardLink).addDrag, null);
  assertEquals(rulesOf(BLOCK_DEFINITIONS.frame, drawingOf("frame")).dots, "selected");
  assertEquals(rulesOf(BLOCK_DEFINITIONS.group, drawingOf("group")).dots, "none");
  assertEquals(
    (["box", "box-ratio", "width", "ink", "none"] as const).map(addDragOf),
    ["box", "box-ratio", "width", "ink", null],
  );
});

Deno.test("block rules: dots show hovered or selected alone, as the row says (rule D1)", () => {
  const cases = [
    ["hover", true, false, true],
    ["hover", false, true, true],
    ["hover", false, false, false],
    ["selected", true, false, false],
    ["selected", false, true, true],
    ["none", true, true, false],
  ] as const;
  for (const [dots, hovered, selected, shows] of cases) {
    assertEquals(showsDots(dots, hovered, selected), shows, `${dots} ${hovered} ${selected}`);
  }
});
Deno.test("block rules: the canvas's cards sit their selection line on their edge (ADR-0418)", () => {
  // The plugins' kinds (stickies, shapes, pictures, drawings: outset) are held by the app's test,
  // which composes every plugin.
  for (
    const [kind, radius] of [["note", 14], ["text", 0], ["linkCard", 8], [
      "boardLink",
      8,
    ]] as const
  ) {
    const rules = rulesOf(blockDefinition(kind), drawingOf(kind));
    assertEquals([rules.selectionOffset, rules.selectionRadius], ["inset", radius], kind);
  }
});
Deno.test("block rules: a hostile corner radius is a square corner", () => {
  for (const radius of [Number.NaN, -14, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(cornerRadius(radius), 0, String(radius));
  }
  assertEquals(cornerRadius(undefined), 0);
  assertEquals(cornerRadius(14), 14);
});

Deno.test("block drawings: a text block's background fills its box near and far (#1794)", () => {
  const drawing = BLOCK_DRAWINGS.textBlock;
  assert(drawing !== undefined, "the text block's drawing");
  for (const far of [false, true]) {
    const card = new Graphics();
    drawing.drawShape(
      card,
      block({ kind: "textBlock", style: { fill: "yellow" } }),
      42,
      FALLBACK_THEME,
      far,
    );
    assertEquals(
      card.context.instructions.filter((each) => each.action === "fill").length,
      1,
      `${far}`,
    );
  }
  // No background, as a text block stored before it existed reads: nothing close up.
  for (const style of [NO_STYLE, { fill: "none" }, { fill: "__proto__" }, { fill: "auto" }]) {
    const card = new Graphics();
    drawing.drawShape(card, block({ kind: "textBlock", style }), 42, FALLBACK_THEME, false);
    assertEquals(card.context.instructions.length, 0, JSON.stringify(style));
  }
});

Deno.test("block rules: each kind shows the handle set of its row of the table (ADR-0417 R1)", () => {
  const shown = (kind: keyof typeof BLOCK_DEFINITIONS) => {
    const rules = rulesOf(BLOCK_DEFINITIONS[kind], drawingOf(kind));
    return [...handlesFor(rules.resize, rules.cornersOnly)].sort();
  };
  const corners = ["ne", "nw", "se", "sw"];
  // A note, a link card and a frame show four corners, as the reference whiteboard's do, and keep
  // their resize rule.
  assertEquals(shown("note"), corners);
  assertEquals(shown("linkCard"), corners);
  assertEquals(shown("frame"), corners);
  assertEquals(shown("group"), corners);
  assertEquals(shown("boardLink").length, 8);
  assertEquals(shown("textBlock"), ["e", "ne", "nw", "se", "sw", "w"]);
  // A folded note's sides keep their handles: a rule with no corners is left as it is.
  assertEquals([...handlesFor("width-reflow", true)].sort(), ["e", "w"]);
  assertEquals([...handlesFor("none", true)], []);
});

Deno.test("header band: a name chip rises by the grip's band only where the header shows", () => {
  const band = {
    above: 40,
    below: 0,
    left: 0,
    right: 0,
    edge: 0,
    unit: "screen" as const,
    minimumWidth: 32,
  };
  assertEquals(headerBandOnScreen(band, 200, 1), 40);
  // The band is in screen pixels, so the zoom never changes it.
  assertEquals(headerBandOnScreen(band, 200, 0.5), 40);
  // Too narrow on screen to show a header: nothing to clear.
  assertEquals(headerBandOnScreen(band, 20, 1), 0);
  assertEquals(headerBandOnScreen(null, 200, 1), 0);
  // A band in board units grows with the zoom.
  assertEquals(headerBandOnScreen({ ...band, unit: "board" }, 200, 2), 80);
  assertEquals(headerBandOnScreen(band, Number.NaN, 1), 0);
  assertEquals(headerBandOnScreen(band, 200, Number.NaN), 0);
});

Deno.test("lock look: a hold's radius and chip raise come from the block's rules, none for an unknown block", () => {
  const band = {
    above: 40,
    below: 0,
    left: 0,
    right: 0,
    edge: 0,
    unit: "screen" as const,
    minimumWidth: 32,
  };
  assertEquals(lockLook({ selectionRadius: 8, grip: band }, 200, 1), { radius: 8, chipRaise: 40 });
  assertEquals(lockLook({ selectionRadius: 0, grip: null }, 200, 1), { radius: 0, chipRaise: 0 });
  assertEquals(lockLook(undefined, 200, 1), { radius: 0, chipRaise: 0 });
});
