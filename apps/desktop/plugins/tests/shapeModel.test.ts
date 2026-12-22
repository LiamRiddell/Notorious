/**
 * @module
 * The shape in the model (#49, ADR-0082): its definition, its outline as the style field `shape`
 * that the board stores, reads and refuses, an outline this build does not know kept and read as a
 * rectangle, its 6,000 character text, two replicas adding one shape, the fragment carrying it,
 * its exports and their reading back, and an older build refusing a board that holds one by name.
 * The shape's definition is the shapes plugin's (ADR-0368), joined here as the app joins it in
 * every process; what a newer build wrote is written into a copy of the board's bytes, as a peer's
 * change would arrive.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroDoc, LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  type Block,
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  FRAGMENT_VERSION,
  fragmentOf,
  generateBoard,
  importJsonCanvas,
  readFragment,
  SHAPE_TYPES,
  textLimitOf,
} from "@notorious/model";
import { plainFragmentSource } from "@notorious/model/fragment";
import {
  DEFAULT_SHAPE,
  MAX_SHAPE_TEXT,
  SHAPE,
  shapeLabel,
  SHAPES_SECTION,
  shapeTypeOf,
} from "@notorious/plugin-shapes/model";

/**
 * The board's bytes as another replica's document, to write what a newer build would.
 */
function rawCopy(board: Board): LoroDoc {
  const raw = new LoroDoc();
  raw.import(board.document.exportSnapshot());
  return raw;
}

/**
 * The board opened again from `raw`'s bytes, as a replica opens a peer's.
 */
function reopened(raw: LoroDoc): Board {
  const document = CrdtDocument.create();
  document.import(raw.export({ mode: "snapshot" }));
  return Board.open(document);
}

/**
 * Outlines that are no outline: prototype words, edge text, a Cyrillic look-alike of `rectangle`,
 * the right name in capitals or with a space, a name from another tool, and 10,000 characters.
 */
const BAD_SHAPES: readonly string[] = [
  ...PROTOTYPE_WORDS,
  ...TEXT_EDGES,
  "rесtangle",
  "Rectangle",
  "rectangle ",
  "round rectangle",
  "squircle",
  "x".repeat(10_000),
];

/**
 * A board holding one shape, `s1`, with the outline and text given.
 */
function boardWithShape(shape?: string, text = "Start"): Board {
  const board = Board.create();
  board.addBlock({
    id: "s1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    text,
    ...(shape === undefined ? {} : { style: Reflect.apply(Object, undefined, [{ shape }]) }),
  });
  board.commit();
  return board;
}

/**
 * A shape as the export reads it.
 */
function shapeBlock(extra: Partial<Block> = {}): Block {
  return {
    id: "s1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "Decide",
    parent: null,
    collapsed: false,
    style: { shape: "rhombus" },
    z: "V",
    locked: false,
    lockedBy: null,
    ...extra,
  };
}

Deno.test("shape: the definition resizes freely from 8 by 8 and starts at 120 by 120", () => {
  assertEquals(SHAPE.kind, "shape");
  assertEquals(SHAPE.defaultSize, { w: 120, h: 120 });
  assertEquals(SHAPE.minimumSize, { w: 8, h: 8 });
  assertEquals([SHAPE.resize, SHAPE.layer, SHAPE.marquee, SHAPE.canContain, SHAPE.solve], [
    "free",
    "card",
    "touch",
    false,
    false,
  ]);
  assertEquals(SHAPE.fields, {
    title: "none",
    body: true,
    collapsible: false,
    target: false,
    maxText: 6000,
    richText: {
      marks: ["bold", "italic", "underline", "strike", "color", "highlight"],
      lists: false,
    },
  });
  assertEquals(SHAPE.noun, { bare: "shape", indefinite: "a shape", plural: "shapes" });
  // Its style: the outline, rectangle unless named, a 2 unit border and text in the middle.
  assertEquals(SHAPE.style.shape?.default, "rectangle");
  assertEquals(SHAPE.style.borderWidth?.default, 2);
  assertEquals(SHAPE.style.cornerRadius?.maximum, 100);
  assertEquals([SHAPE.style.textAlign?.default, SHAPE.style.verticalAlign?.default], [
    "center",
    "middle",
  ]);
  assert(Object.isFrozen(SHAPE.style));
  assertEquals(textLimitOf("shape"), MAX_SHAPE_TEXT);
  assertEquals(textLimitOf("note"), 1_000_000);
  assertEquals(textLimitOf("__proto__"), 1_000_000);
});

Deno.test("shape: the reference whiteboard's basic and flowchart outlines, then our own libraries, kept", () => {
  assertEquals(SHAPE_TYPES.length, 124);
  assertEquals(new Set(SHAPE_TYPES).size, 124);
  // The flowchart outlines come after the basic ones, so the basic order is as it was (#131).
  assertEquals(SHAPE_TYPES.slice(21, 30), [
    "flow_chart_process",
    "flow_chart_decision",
    "flow_chart_terminator",
    "flow_chart_document",
    "flow_chart_input_output",
    "flow_chart_manual_input",
    "flow_chart_preparation",
    "flow_chart_delay",
    "flow_chart_offpage_connector",
  ]);
  // The rest of the reference whiteboard's flowchart set comes after them, in the reference
  // whiteboard's order (#994).
  assertEquals(SHAPE_TYPES.slice(30, 45), [
    "flow_chart_connector",
    "flow_chart_magnetic_disk",
    "flow_chart_display",
    "flow_chart_magnetic_drum",
    "flow_chart_internal_storage",
    "flow_chart_manual_operation",
    "flow_chart_merge",
    "flow_chart_multidocument",
    "flow_chart_note_curly_left",
    "flow_chart_note_curly_right",
    "flow_chart_note_square",
    "flow_chart_or",
    "flow_chart_predefined_process_2",
    "flow_chart_online_storage",
    "flow_chart_summing_junction",
  ]);
  // Then basic UML, under names of our own (#994).
  assertEquals(SHAPE_TYPES.slice(45, 54), [
    "uml_class",
    "uml_interface",
    "uml_actor",
    "uml_use_case",
    "uml_component",
    "uml_package",
    "uml_note",
    "uml_lifeline",
    "uml_state",
  ]);
  // Then network shapes, under names of our own (#994).
  assertEquals(SHAPE_TYPES.slice(54, 62), [
    "network_server",
    "network_database",
    "network_router",
    "network_switch",
    "network_firewall",
    "network_laptop",
    "network_phone",
    "network_user",
  ]);
  // Then BPMN basics, under names of our own (#1030).
  assertEquals(SHAPE_TYPES.slice(62, 74), [
    "bpmn_start_event",
    "bpmn_intermediate_event",
    "bpmn_end_event",
    "bpmn_task",
    "bpmn_subprocess",
    "bpmn_gateway_exclusive",
    "bpmn_gateway_parallel",
    "bpmn_gateway_inclusive",
    "bpmn_data_object",
    "bpmn_data_store",
    "bpmn_pool",
    "bpmn_lane",
  ]);
  // Then wireframe shapes, under names of our own (#1031).
  assertEquals(SHAPE_TYPES.slice(74, 86), [
    "wireframe_browser",
    "wireframe_phone",
    "wireframe_tablet",
    "wireframe_button",
    "wireframe_text_input",
    "wireframe_checkbox",
    "wireframe_radio",
    "wireframe_toggle",
    "wireframe_dropdown",
    "wireframe_image",
    "wireframe_avatar",
    "wireframe_nav_bar",
  ]);
  assert(Object.isFrozen(SHAPE_TYPES));
  for (const shape of SHAPE_TYPES) {
    const board = boardWithShape(shape);
    const block = board.block("s1");
    assertEquals(block?.style, { shape }, shape);
    assertEquals(block === undefined ? undefined : shapeTypeOf(block), shape);
  }
  assertEquals(shapeLabel("round_rectangle"), "Round rectangle");
  assertEquals(shapeLabel("flow_chart_predefined_process"), "Flow chart predefined process");
});

Deno.test("shape: the rest of BPMN's common set comes last, after the wireframes", () => {
  // Added after every other library, so no outline before it moves (#1251).
  assertEquals(SHAPE_TYPES.slice(86), [
    "bpmn_start_event_message",
    "bpmn_start_event_timer",
    "bpmn_start_event_signal",
    "bpmn_start_event_conditional",
    "bpmn_start_event_error",
    "bpmn_start_event_escalation",
    "bpmn_start_event_compensation",
    "bpmn_intermediate_event_message",
    "bpmn_intermediate_event_timer",
    "bpmn_intermediate_event_signal",
    "bpmn_intermediate_event_conditional",
    "bpmn_intermediate_event_error",
    "bpmn_intermediate_event_escalation",
    "bpmn_intermediate_event_compensation",
    "bpmn_intermediate_event_link",
    "bpmn_end_event_message",
    "bpmn_end_event_signal",
    "bpmn_end_event_error",
    "bpmn_end_event_escalation",
    "bpmn_end_event_compensation",
    "bpmn_end_event_terminate",
    "bpmn_task_user",
    "bpmn_task_service",
    "bpmn_task_script",
    "bpmn_task_manual",
    "bpmn_task_send",
    "bpmn_task_receive",
    "bpmn_task_business_rule",
    "bpmn_task_loop",
    "bpmn_task_multi_instance_parallel",
    "bpmn_task_multi_instance_sequential",
    "bpmn_task_compensation",
    "bpmn_call_activity",
    "bpmn_transaction",
    "bpmn_gateway_event_based",
    "bpmn_gateway_complex",
    "bpmn_data_input",
    "bpmn_data_output",
  ]);
});

Deno.test("shape: one with no outline named is a rectangle, and setting one is a style change", () => {
  const board = boardWithShape();
  const block = board.block("s1");
  assertEquals(block?.style, {});
  assertEquals(block === undefined ? undefined : shapeTypeOf(block), DEFAULT_SHAPE);
  board.setStyle("s1", { shape: "circle", fill: "pink" });
  assertEquals(board.block("s1")?.style, { shape: "circle", fill: "pink" });
  // Null puts the outline back to the kind's default, as for every style field.
  board.setStyle("s1", { shape: null });
  assertEquals(board.block("s1")?.style, { fill: "pink" });
});

Deno.test("hostile: an outline that is not one is refused by name, on a shape and elsewhere", async () => {
  await expectPrototypeUntouched(() => {
    for (const shape of BAD_SHAPES) {
      const board = boardWithShape("triangle");
      const label = JSON.stringify(shape.slice(0, 40));
      const error = assertThrows(
        () => board.setStyle("s1", Reflect.apply(Object, undefined, [{ shape }])),
        BoardError,
        undefined,
        label,
      );
      assertEquals(error.problem, "bad_style", label);
      assertEquals(board.block("s1")?.style, { shape: "triangle" }, label);
      assertThrows(() => boardWithShape(shape), BoardError, "shape", label);
    }
  });
  // Only a shape takes an outline: a note refuses one, naming the field.
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  assertThrows(() => board.setStyle("n1", { shape: "circle" }), BoardError, "no style field shape");
});

Deno.test("shape: an outline a newer build wrote is kept as it is and read as a rectangle", () => {
  const raw = rawCopy(boardWithShape("hexagon"));
  const written = raw.getMap("blocks").get("s1");
  assert(written instanceof LoroMap);
  written.set("style.shape", "squircle");
  raw.commit({ message: "a newer build" });
  const board = reopened(raw);
  const block = board.block("s1");
  assertEquals(block?.style, {});
  assertEquals(block === undefined ? undefined : shapeTypeOf(block), "rectangle");
  // Moving it and changing its fill leave the outline the newer build wrote untouched.
  board.moveBlock("s1", 40, 40);
  board.setStyle("s1", { fill: "blue" });
  board.commit();
  const stored = rawCopy(board).getMap("blocks").get("s1");
  assert(stored instanceof LoroMap);
  assertEquals(stored.get("style.shape"), "squircle");
  // A copy carries what this build reads, a rectangle, so it never spreads a name it cannot draw.
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1"], null);
  assert(made.ok);
  assertEquals(made.fragment.blocks[0]?.style, { fill: "blue" });
});

Deno.test("shape: text up to 6,000 characters, refused by name past that", () => {
  const full = "a".repeat(MAX_SHAPE_TEXT);
  const board = boardWithShape("rectangle", full);
  assertEquals(board.block("s1")?.text.length, 6000);
  const error = assertThrows(() => board.insertText("s1", 0, "b"), BoardError, "a shape's text");
  assertEquals(error.problem, "bad_text");
  assertEquals(board.block("s1")?.text.length, 6000, "nothing was inserted");
  assertThrows(() => boardWithShape("rectangle", `${full}b`), BoardError, "6000 characters");
  // A note on the same board still takes far more.
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180, text: `${full}b` });
  assertEquals(board.block("n1")?.text.length, 6001);
  // A lone surrogate is a broken character on a shape as anywhere.
  assertThrows(() => boardWithShape("circle", "a\ud800b"), BoardError, "broken character");
  // Right to left text and script-shaped text are text.
  const odd = boardWithShape("circle", "שלום <script>alert(1)</script>");
  assertEquals(odd.block("s1")?.text, "שלום <script>alert(1)</script>");
});

Deno.test("shape: it holds no blocks, so a block put inside one is refused", () => {
  const board = boardWithShape("rectangle");
  const add = () =>
    board.addBlock({ id: "n1", kind: "note", x: 10, y: 10, w: 160, h: 40, parent: "s1" });
  const error = assertThrows(add, BoardError);
  assertEquals(error.problem, "bad_parent");
  assertEquals(board.block("n1"), undefined);
});

Deno.test("shape: two replicas adding one id agree on one shape", () => {
  const first = Board.create();
  first.commit();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  const add = (board: Board, shape: "circle" | "star", text: string) => {
    board.addBlock({ id: "s1", kind: "shape", x: 0, y: 0, w: 120, h: 120, text });
    board.setStyle("s1", { shape });
    board.commit();
  };
  add(first, "circle", "first");
  add(second, "star", "second");
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.blocks(), second.blocks());
  assertEquals(first.blocks().size, 1);
  const shape = first.block("s1");
  assert(shape !== undefined && ["circle", "star"].includes(shapeTypeOf(shape)));
});

Deno.test("shape: a copy carries its outline and text, and a fragment past its limit is refused", () => {
  const board = boardWithShape("can", "Database");
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1"], null);
  assert(made.ok);
  assertEquals(made.fragment.version, FRAGMENT_VERSION);
  assertEquals([made.fragment.blocks[0]?.kind, made.fragment.blocks[0]?.style], [
    "shape",
    { shape: "can" },
  ]);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals(read.fragment.blocks[0]?.text, "Database");
  // A shape holding more than its 6,000 characters is refused, naming the block.
  const long = {
    ...made.fragment,
    blocks: [{ ...made.fragment.blocks[0], text: "a".repeat(6001) }],
  };
  const refused = readFragment(long);
  assert(!refused.ok);
  assertEquals(refused.code, "too_large");
  assert(refused.message.includes("fragment.blocks[0].text"), refused.message);
  // A fragment with no shape still reads.
  const note = { ...made.fragment.blocks[0], kind: "note", style: {} };
  assert(readFragment({ ...made.fragment, blocks: [note] }).ok);
});

Deno.test("shape: JSON Canvas writes a text node with its color and imports back as the shape", () => {
  const blocks = [
    shapeBlock({ style: { shape: "rhombus", fill: "pink" } }),
    shapeBlock({ id: "s2", x: 300, text: "# Not a title", style: {} }),
  ];
  const text = boardToJsonCanvas({ name: "Flow", blocks, connectors: [], results: new Map() });
  const nodes = JSON.parse(text).nodes;
  assertEquals(nodes[0].type, "text");
  assertEquals(nodes[0].text, "Decide");
  assert(typeof nodes[0].color === "string" && nodes[0].color.startsWith("#"));
  assertEquals(nodes[0].notorious, { kind: "shape", style: { shape: "rhombus", fill: "pink" } });
  assertEquals(nodes[1].notorious, { kind: "shape", style: {} });
  const imported = importJsonCanvas(text);
  assert(imported.ok);
  assertEquals(
    imported.blocks.map((block) => [block.kind, block.title, block.text, block.style]),
    [
      ["shape", "", "Decide", { shape: "rhombus", fill: "pink" }],
      // A shape has no title, so a heading line in its text stays text.
      ["shape", "", "# Not a title", {}],
    ],
  );
});

Deno.test("hostile: a JSON Canvas shape with a bad outline or too much text imports safely", () => {
  const nodes = [
    { id: "a", type: "text", text: "x".repeat(7000), notorious: { kind: "shape", style: {} } },
    {
      id: "b",
      type: "text",
      text: "b",
      x: 300,
      notorious: { kind: "shape", style: { shape: "__proto__", fill: "pink" } },
    },
  ];
  const imported = importJsonCanvas(JSON.stringify({ nodes }));
  assert(imported.ok);
  assertEquals(imported.blocks[0]?.text.length, MAX_SHAPE_TEXT);
  assertEquals(imported.blocks[1]?.style, { fill: "pink" });
  // What comes in can be added to a board as it is.
  const board = Board.create();
  imported.blocks.forEach((block, index) => {
    const { key: _key, parent: _parent, ...fields } = block;
    board.addBlock({ ...fields, id: `i${index}` });
  });
  assertEquals(board.blocks().size, 2);
});

Deno.test("shape: Markdown lists the shapes under a Shapes heading, and CSV writes a row", () => {
  const blocks = [
    shapeBlock(),
    shapeBlock({ id: "s2", y: 300, text: "Line one\nLine two", style: {} }),
    shapeBlock({ id: "s3", y: 600, text: "  ", style: { shape: "round_rectangle" } }),
  ];
  const files = boardToMarkdown({ name: "Flow", blocks, connectors: [], results: new Map() });
  assertEquals(files, [{
    name: `${SHAPES_SECTION}.md`,
    text: "# Shapes\n\n- Rhombus: Decide\n- Rectangle: Line one\n  Line two\n- Round rectangle",
  }]);
  const csv = SHAPE.formats.csv;
  assert("row" in csv);
  assertEquals(csv.row(shapeBlock()), ["rhombus", "Decide", "0", ""]);
});

Deno.test("shape: a generated board is about a tenth shapes, in every outline", () => {
  const board = generateBoard({ blocks: 2000, seed: 7 });
  const shapes = [...board.blocks().values()].filter((block) => block.kind === "shape");
  assert(shapes.length > 140 && shapes.length < 260, String(shapes.length));
  // A shape's outline follows its place on the board, so a larger board holds every one.
  const larger = generateBoard({ blocks: 12_000, seed: 7 });
  const outlines = [...larger.blocks().values()].filter((block) => block.kind === "shape");
  assertEquals(new Set(outlines.map(shapeTypeOf)).size, SHAPE_TYPES.length);
});
