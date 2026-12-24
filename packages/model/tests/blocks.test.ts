import { STICKY } from "#sticky-kind";
import { definitionOf, KNOWN_KINDS } from "./knownKinds.ts";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  BLOCK_DEFINITIONS,
  BLOCK_KINDS,
  type BlockDefinition,
  blockDefinition,
  type BlockFields,
  cardFromMarkdown,
  defineBlock,
  FRAME,
  indexByKind,
  isBlockKind,
  kindNouns,
  nextFrameName,
  NOTE,
} from "../blocks.ts";
import { type Block, boardToJsonCanvas, boardToMarkdown, type ExportBoard } from "../module.ts";

/**
 * "note" spelled with a Cyrillic o, which looks the same on screen.
 */
const LOOK_ALIKE_NOTE = "nоte";

/**
 * Names that must find no kind: inherited property names, look-alikes, near misses and text
 * shaped like markup.
 */
const NOT_KINDS: readonly unknown[] = [
  ...PROTOTYPE_WORDS,
  ...TEXT_EDGES,
  ...VALUE_EDGES,
  LOOK_ALIKE_NOTE,
  "Note",
  " note",
  "note ",
  "note​",
  "notes",
  "hologram",
  "text",
  "TextBlock",
  "textblock",
];

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<Block> & Pick<Block, "id" | "kind">): Block {
  return {
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "",
    text: "",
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
 * `defineBlock` given a copy of the note's definition with some fields changed. The changes may
 * be of any type, as a package written in JavaScript could pass, so the call is made unchecked.
 */
function defineNoteWith(changes: Record<string, unknown>): BlockDefinition<"note"> {
  return Reflect.apply(defineBlock, undefined, [{ ...NOTE, ...changes }]);
}

Deno.test("blocks: every shared kind has one definition, filed under its name, and no plugin's kind", () => {
  // The drawing, the shape, the stamp, the table, the image and the Mermaid diagram are their
  // plugins' (ADR-0368, ADR-0385, ADR-0388, ADR-0390, ADR-0391): no definition until a model
  // part joins. The sticky is the stickies plugin's (ADR-0384), joined first here.
  const owned = new Set(["stroke", "shape", "stamp", "table", "image", "mermaid"]);
  assertEquals(
    Object.keys(BLOCK_DEFINITIONS),
    BLOCK_KINDS.filter((kind) => !owned.has(kind) && kind !== "sticky"),
  );
  assertEquals(KNOWN_KINDS, BLOCK_KINDS.filter((kind) => !owned.has(kind)));
  assert(blockDefinition("sticky") === STICKY);
  for (const kind of owned) {
    assertEquals(blockDefinition(kind), undefined, kind);
    assertFalse(isBlockKind(kind), kind);
  }
  for (const kind of KNOWN_KINDS) {
    const definition = blockDefinition(kind);
    assertEquals(definition, definitionOf(kind), kind);
    assertEquals(definition?.kind, kind);
    assert(isBlockKind(kind), kind);
  }
  assertEquals(
    kindNouns(),
    "a note, a sticky, a frame, a board link, a text block, a group or a link card",
  );
});

/**
 * The kinds whose definitions moved in step 1; a drawing, an image, a link card, a stamp, a table
 * and a Mermaid diagram came after, and their rows are checked in stroke.test.ts, image.test.ts,
 * linkCard.test.ts, apps/desktop/plugins/tests/stampModel.test.ts, apps/desktop/plugins/tests/tableModel.test.ts
 * and apps/desktop/plugins/tests/diagramModel.test.ts.
 */
const MOVED_KINDS = KNOWN_KINDS.filter((kind) =>
  definitionOf(kind).fields.points !== true && definitionOf(kind).fields.image !== true &&
  definitionOf(kind).fields.members !== true &&
  definitionOf(kind).fields.linkCard !== true &&
  definitionOf(kind).fields.stamp !== true && definitionOf(kind).fields.table !== true &&
  definitionOf(kind).fields.diagram !== true
);

/**
 * The style fields a frame takes: its fill (#215) and its border (#216).
 */
const FRAME_STYLE_FIELDS = [
  "fill",
  "fillOpacity",
  "border",
  "borderOpacity",
  "borderStyle",
  "borderWidth",
];

/**
 * A kind's fields less what it takes of rich text, which the definitions gained later and the
 * test after this one checks on its own (ADR-0121).
 */
function withoutRichText(fields: BlockFields): Omit<BlockFields, "richText" | "votes"> {
  const { richText: _richText, votes: _votes, ...rest } = fields;
  return rest;
}

Deno.test("blocks: each kind takes its own rich text, and a note none (ADR-0121)", () => {
  const rules = Object.fromEntries(
    KNOWN_KINDS.map((kind) => [kind, definitionOf(kind).fields.richText ?? null]),
  );
  assertEquals(rules, {
    note: null,
    sticky: { marks: ["bold", "italic", "underline", "strike", "link"], lists: false },
    frame: null,
    boardLink: null,
    textBlock: {
      marks: ["bold", "italic", "underline", "strike", "link", "color", "highlight"],
      lists: true,
    },
    group: null,
    linkCard: null,
  });
});

/**
 * What a sticky's definition says of its fields: a title only when set, tags (ADR-0123) and an
 * author (ADR-0185), and no fold: a sticky stays open (ADR-0189, #1507).
 */
const STICKY_FIELDS = {
  title: "optional-line" as const,
  body: true,
  collapsible: false,
  target: false,
  tags: true,
  author: true,
};

Deno.test("blocks: the definitions hold the values the code held before they moved", () => {
  const facts = MOVED_KINDS.map((kind) => {
    const definition = definitionOf(kind);
    return [
      kind,
      definition.defaultSize,
      definition.minimumSize,
      definition.resize,
      definition.layer,
      definition.marquee,
      withoutRichText(definition.fields),
      definition.canContain,
      definition.solve,
      definition.defaultTitle([]),
    ];
  });
  assertEquals(facts, [
    [
      "note",
      { w: 320, h: 180 },
      { w: 160, h: 40 },
      // Its height is a minimum its content can pass (ADR-0087).
      "grows-with-content",
      "card",
      "touch",
      { title: "heading", body: true, collapsible: true, target: false },
      false,
      true,
      "",
    ],
    [
      "sticky",
      { w: 200, h: 200 },
      { w: 80, h: 40 },
      // Its corners keep its shape (ADR-0086).
      "keep-ratio",
      "card",
      "touch",
      STICKY_FIELDS,
      false,
      true,
      "",
    ],
    [
      "frame",
      { w: 720, h: 460 },
      { w: 80, h: 80 },
      "free",
      "container",
      "contain",
      // It takes a preset, hidden content and clipping (ADR-0090).
      { title: "name", body: false, collapsible: true, target: false, framing: true },
      true,
      false,
      "Frame 1",
    ],
    [
      "boardLink",
      { w: 320, h: 220 },
      { w: 200, h: 140 },
      "free",
      "card",
      "touch",
      { title: "none", body: false, collapsible: false, target: true },
      false,
      false,
      "",
    ],
    [
      "textBlock",
      { w: 180, h: 42 },
      { w: 4, h: 4 },
      "width-or-scale",
      "card",
      "touch",
      { title: "none", body: true, collapsible: false, target: false },
      false,
      false,
      "",
    ],
  ]);
  // The style fields each kind takes, in the protocol's order (ADR-0056).
  assertEquals(Object.keys(NOTE.style), [
    "fill",
    "fillOpacity",
    "border",
    "borderOpacity",
    "borderStyle",
    "borderWidth",
    "textColor",
    "textOpacity",
    "fontFamily",
    "fontSize",
    "textAlign",
    "verticalAlign",
  ]);
  assertEquals(Object.keys(STICKY.style), [
    "fill",
    "fontFamily",
    "fontSize",
    "textAlign",
    "verticalAlign",
    "stickyShape",
    "showAuthor",
  ]);
  assertEquals(Object.keys(FRAME.style), FRAME_STYLE_FIELDS);
  assertEquals(Object.keys(BLOCK_DEFINITIONS.boardLink.style), ["fill"]);
});

Deno.test("blocks: a definition and everything in it are frozen", () => {
  for (const definition of Object.values(BLOCK_DEFINITIONS)) {
    for (const part of [definition, definition.defaultSize, definition.fields, definition.noun]) {
      assert(Object.isFrozen(part), definition.kind);
    }
    assert(Object.isFrozen(definition.formats.jsonCanvas), definition.kind);
    assertEquals(Reflect.set(definition.minimumSize, "w", 1), false, definition.kind);
  }
  assert(Object.isFrozen(BLOCK_DEFINITIONS));
});

Deno.test("blocks: a name from outside finds a kind only when it is one, by value", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of NOT_KINDS) {
      const label = typeof name === "string" ? JSON.stringify(name) : typeof name;
      assertEquals(blockDefinition(name), undefined, label);
      assertFalse(isBlockKind(name), label);
    }
  });
});

Deno.test("blocks: defineBlock refuses sizes that are not sizes", () => {
  for (const side of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, "320", null]) {
    assertThrows(
      () => defineNoteWith({ defaultSize: { w: side, h: 180 } }),
      ArgumentError,
      "not a size",
      String(side),
    );
    assertThrows(
      () => defineNoteWith({ minimumSize: { w: 160, h: side } }),
      ArgumentError,
      "not a size",
      String(side),
    );
  }
  assertThrows(() => defineNoteWith({ defaultSize: undefined }), ArgumentError, "not a size");
});

Deno.test("blocks: defineBlock refuses a smallest size above the default", () => {
  assertThrows(
    () => defineNoteWith({ minimumSize: { w: 321, h: 40 } }),
    ArgumentError,
    "smallest size above its default",
  );
  assertThrows(
    () => defineNoteWith({ minimumSize: { w: 160, h: 181 } }),
    ArgumentError,
    "smallest size above its default",
  );
  // The smallest may equal the default.
  assertEquals(defineNoteWith({ minimumSize: { w: 320, h: 180 } }).minimumSize, {
    w: 320,
    h: 180,
  });
});

Deno.test("blocks: defineBlock refuses a kind the protocol does not list, and no nouns", () => {
  for (const kind of [LOOK_ALIKE_NOTE, "__proto__", "constructor", "hologram", ""]) {
    assertThrows(() => defineNoteWith({ kind }), ArgumentError, "names no kind", kind);
  }
  assertThrows(
    () => defineNoteWith({ noun: { bare: "", indefinite: "a", plural: "as" } }),
    ArgumentError,
    "no noun",
  );
  assertThrows(
    () => defineNoteWith({ noun: { bare: "note", indefinite: "a note", plural: "" } }),
    ArgumentError,
    "no noun",
  );
});

Deno.test("blocks: only a container contains blocks", () => {
  assertThrows(() => defineNoteWith({ canContain: true }), ArgumentError, "container");
  assertThrows(
    () => defineBlock({ ...FRAME, canContain: false }),
    ArgumentError,
    "container",
  );
});

Deno.test("blocks: style declarations name protocol fields, defaults stay inside", () => {
  // A good declaration passes; then every name that is no style field, then every default
  // outside its own values, then ranges outside the protocol's limits.
  const fill = { ...NOTE.style.fill, default: "pink" };
  assertEquals(Object.keys(defineNoteWith({ style: { fill } }).style), ["fill"]);
  for (const name of [...PROTOTYPE_WORDS, "Fill", "has space", "", "x".repeat(40), "fіll"]) {
    const style = Object.defineProperty({}, name, { value: fill, enumerable: true });
    assertThrows(() => defineNoteWith({ style }), ArgumentError, "which is no style", name);
  }
  const outside: Record<string, unknown>[] = [
    { fill: { ...fill, default: "#12345" } },
    { fill: { ...fill, palette: "sticky", default: "white" } },
    { fill: { ...fill, none: false, default: "none" } },
    { fill: { ...fill, custom: false, default: "#123456" } },
    { fill: { ...fill, default: 3 } },
    { borderWidth: { ...NOTE.style.borderWidth, default: 100 } },
    { borderWidth: { ...NOTE.style.borderWidth, default: Number.NaN } },
    { fontSize: { ...NOTE.style.fontSize, default: "auto" } },
    { textAlign: { ...NOTE.style.textAlign, default: "justify" } },
    { borderStyle: { ...NOTE.style.borderStyle, default: "__proto__" } },
  ];
  for (const style of outside) {
    assertThrows(
      () => defineNoteWith({ style }),
      ArgumentError,
      "outside its own values",
      JSON.stringify(style),
    );
  }
  const ranges: Record<string, unknown>[] = [
    { borderWidth: { ...NOTE.style.borderWidth, maximum: 25 } },
    { borderWidth: { ...NOTE.style.borderWidth, step: 0 } },
    { fontSize: { ...NOTE.style.fontSize, minimum: 0.5, default: 14 } },
    { fontSize: { ...NOTE.style.fontSize, maximum: 1001 } },
    { fillOpacity: { ...NOTE.style.fillOpacity, maximum: 2 } },
  ];
  for (const style of ranges) {
    assertThrows(() => defineNoteWith({ style }), ArgumentError, "range", JSON.stringify(style));
  }
});

/**
 * A picture an image shows.
 */
const PICTURE = Object.freeze({ asset: `${"c".repeat(64)}.png`, width: 640, height: 480 });

Deno.test("blocks: each kind reads back from JSON Canvas the node it writes, and no other", () => {
  // Each kind writes a node; every other kind refuses to read it, and its own reads it back.
  const place = { id: "b1", x: 10, y: 20, w: 300, h: 200 };
  const target = "01JB8Q00000000000000000BGT";
  const card = block({ id: "b1", kind: "note", title: "Trip", text: "a = 1\nb = 2" });
  const nodes = KNOWN_KINDS.map((kind) =>
    definitionOf(kind).formats.jsonCanvas.write(
      definitionOf(kind).fields.target
        ? { ...card, kind, target }
        : definitionOf(kind).fields.points === true
        ? { ...card, kind, points: [1, 2, 0.5] }
        : definitionOf(kind).fields.image === true
        ? { ...card, kind, image: PICTURE }
        : definitionOf(kind).fields.linkCard === true
        ? { ...card, kind, href: "https://example.com/trip" }
        : { ...card, kind },
      [],
    )
  );
  assertEquals(nodes.slice(0, 5), [
    { type: "text", text: "# Trip\n\na = 1\nb = 2" },
    { type: "text", text: "# Trip\n\na = 1\nb = 2", color: "3" },
    { type: "group", label: "Trip" },
    // With no export to name its board's file, a board link says it was not found.
    {
      type: "text",
      text: `Board not found (${target})`,
      notorious: { kind: "boardLink", style: {}, target },
    },
    // A text block always says its kind, since a plain text node is a note.
    { type: "text", text: "a = 1\nb = 2", notorious: { kind: "textBlock", style: {} } },
  ]);
  KNOWN_KINDS.forEach((kind, index) => {
    const node = nodes[index];
    if (node === undefined) throw new Error("no node");
    for (const reader of KNOWN_KINDS) {
      const read = definitionOf(reader).formats.jsonCanvas.read(node, place);
      if (reader !== kind) assertEquals(read, null, `${reader} reads ${kind}`);
    }
    const back = definitionOf(kind).formats.jsonCanvas.read(node, place);
    assertEquals(back?.kind, kind);
    // A kind with no title of its own reads back its target (a board link) or its text (a shape).
    if (definitionOf(kind).fields.target) assertEquals(back?.target, target);
    else if (definitionOf(kind).fields.points === true) {
      assertEquals(back?.points, [1, 2, 0.5]);
    } else if (definitionOf(kind).fields.image === true) {
      assertEquals([back?.image, back?.title, back?.text], [PICTURE, "Trip", "a = 1\nb = 2"]);
    } else if (definitionOf(kind).fields.linkCard === true) {
      assertEquals([back?.href, back?.title], ["https://example.com/trip", "Trip"]);
    } else if (definitionOf(kind).fields.members === true) {
      // A group holds nothing of its own: its node reads back as a group of the place given.
      assertEquals(back, { ...place, kind: "group" });
    } else if (definitionOf(kind).fields.stamp === true) {
      // A stamp holds no text: its node reads back as the stamp it is.
      assertEquals(back, { ...place, kind: "stamp", style: { stamp: "thumbs_up" } });
    } else if (definitionOf(kind).fields.title === "none") {
      assertEquals(back?.text, "a = 1\nb = 2");
    } else assertEquals(back?.title, "Trip");
  });
  assertEquals(NOTE.formats.jsonCanvas.read({ type: "file", file: "a.md" }, place), null);
  assertEquals(STICKY.formats.jsonCanvas.read({ type: "link", url: "x" }, place), null);
  assertEquals(
    NOTE.formats.jsonCanvas.read({ type: "text", text: "plain" }, place)?.text,
    "plain",
  );
});

Deno.test("blocks: a card's Markdown reads back as its title and text", () => {
  assertEquals(cardFromMarkdown("# Trip\n\nline one\nline two\n"), {
    title: "Trip",
    text: "line one\nline two",
  });
  assertEquals(cardFromMarkdown("no heading\n"), { title: "", text: "no heading" });
  assertEquals(cardFromMarkdown("# heading only once\nno blank line"), {
    title: "",
    text: "# heading only once\nno blank line",
  });
  assertEquals(cardFromMarkdown(""), { title: "", text: "" });
  assertEquals(cardFromMarkdown("#  Spaced  \r\n\r\nbody"), { title: "Spaced", text: "body" });
  for (const text of TEXT_EDGES) assertEquals(typeof cardFromMarkdown(text).text, "string");
});

Deno.test("blocks: every kind says what it writes to Markdown and CSV, or why it writes nothing", () => {
  for (const definition of Object.values(BLOCK_DEFINITIONS)) {
    const { markdown, csv } = definition.formats;
    assert("file" in markdown || "section" in markdown || markdown.none !== "", definition.kind);
    assert("row" in csv || csv.none !== "", definition.kind);
  }
  assert("none" in FRAME.formats.markdown);
  assert("file" in NOTE.formats.markdown && "file" in STICKY.formats.markdown);
});

/**
 * A board for the export tests, with a block of a kind nothing defines.
 */
function exportBoardWith(blocks: readonly Block[]): ExportBoard {
  return {
    name: "Board",
    blocks,
    connectors: [{
      id: "c1",
      from: "n1",
      to: "x1",
      label: "",
      z: "",
      fromAnchor: "auto",
      toAnchor: "auto",
    }],
    results: new Map(),
  };
}

Deno.test("blocks: an export leaves out a kind it does not know, and connectors to it", () => {
  // A block of a kind this build does not know, as an older or newer board file can hold.
  const stranger = { ...block({ id: "x1", kind: "note" }), kind: "hologram" };
  const known = block({ id: "n1", kind: "note", text: "a" });
  const board: ExportBoard = Reflect.apply(exportBoardWith, undefined, [[known, stranger]]);
  const canvas = JSON.parse(boardToJsonCanvas(board));
  assertEquals(canvas.nodes.map((node: { id: string }) => node.id), ["n1"]);
  assertEquals(canvas.edges, []);
  assertEquals(boardToMarkdown(board).map((file) => file.name), ["a.md"]);
});

Deno.test("blocks: kinds that write a Markdown section share one file per section", () => {
  const sectioned: BlockDefinition = {
    ...NOTE,
    formats: {
      ...NOTE.formats,
      markdown: { section: "Shapes", entry: (shape) => `- ${shape.text}` },
    },
  };
  const lookup = (kind: unknown) => kind === "sticky" ? sectioned : blockDefinition(kind);
  const files = boardToMarkdown(
    exportBoardWith([
      block({ id: "s2", kind: "sticky", text: "second", y: 20 }),
      block({ id: "n1", kind: "note", title: "Shapes", text: "a note", y: 5 }),
      block({ id: "s1", kind: "sticky", text: "first", y: 10 }),
    ]),
    lookup,
  );
  // The section's file keeps its name, and the note titled the same is the one numbered.
  assertEquals(files, [
    { name: "Shapes (2).md", text: "# Shapes\n\na note\n" },
    { name: "Shapes.md", text: "# Shapes\n\n- first\n- second" },
  ]);
});

Deno.test("blocks: a kind registered twice, as another, or a name that is no kind is refused", () => {
  const kindOf = (definition: BlockDefinition) => definition.kind;
  // The shared table leaves out the kinds plugin packages own, so it is indexed as incomplete.
  const index = (table: Record<string, BlockDefinition>) =>
    indexByKind(table, kindOf, "test definitions", false);
  assertEquals([...index({ ...BLOCK_DEFINITIONS }).keys()], Object.keys(BLOCK_DEFINITIONS));
  // The note's definition registered twice, once under the sticky's name.
  assertThrows(
    () => index({ ...BLOCK_DEFINITIONS, sticky: NOTE }),
    ArgumentError,
    "file note under sticky",
  );
  assertThrows(
    () => indexByKind({ note: NOTE, sticky: STICKY }, kindOf, "test definitions"),
    ArgumentError,
    "file nothing under frame",
  );
  for (const name of [...PROTOTYPE_WORDS, "hologram", LOOK_ALIKE_NOTE]) {
    const table = Object.defineProperty({ ...BLOCK_DEFINITIONS }, name, {
      value: NOTE,
      enumerable: true,
    });
    assertThrows(() => index(table), ArgumentError, "which is no kind", name);
  }
  const symbol = { ...BLOCK_DEFINITIONS, [Symbol("note")]: NOTE };
  assertThrows(() => index(symbol), ArgumentError, "which is no kind");
});

Deno.test("blocks: a new frame is named Frame N, one more than the highest on the board", () => {
  assertEquals(nextFrameName([]), "Frame 1");
  assertEquals(nextFrameName(["Frame 1", "Frame 4", "Trip", "Frame 2"]), "Frame 5");
  // Names that only look alike are not counted: other digits, extra spaces, a lower case f.
  const alike = ["Frame ٣", "Frame  7", "frame 9", "Frame 3 ", "Frame -2", "Frame 1e3", "Frаme 8"];
  assertEquals(nextFrameName(alike), "Frame 1");
  assertEquals(nextFrameName(["Frame 999999999"]), "Frame 1000000000");
  assertEquals(
    nextFrameName(["Frame 99999999999999"]),
    "Frame 1",
    "a number past nine digits is a name",
  );
  for (const word of ["__proto__", "constructor"]) assertEquals(nextFrameName([word]), "Frame 1");
});

Deno.test("blocks: only the note and the sticky say a vote counts them by default", () => {
  // The kinds' own tables decide, so a vote never keeps a second list of names.
  const counted = KNOWN_KINDS.filter((kind) => definitionOf(kind).fields.votes === true);
  assertEquals([...counted].sort(), ["note", "sticky"]);
  // Names that are not kinds, and prototype words, count nothing.
  for (const word of [...PROTOTYPE_WORDS, "", "Sticky"]) {
    assertEquals(blockDefinition(word)?.fields.votes, undefined, word);
  }
});
