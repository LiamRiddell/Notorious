/**
 * @module
 *
 * Tests of the lenient readers: a stored block (`readBlock`) and a JSON Canvas file's nodes and
 * edges. Each field a hostile or older writer got wrong reads as its default, the block or card
 * is kept, and nothing inherited is ever read.
 */
import { STICKY } from "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { readBlock } from "../src/board.ts";
import { importJsonCanvas, MAX_COORDINATE, MAX_SIZE, NOTE } from "../module.ts";

const stored = {
  kind: "note" as const,
  x: 10,
  y: -20,
  w: 320,
  h: 200,
  title: "Plan",
  text: "Line one",
  parent: "frame-1",
  collapsed: true,
};

Deno.test("readBlock: reads every field of a stored block", () => {
  assertEquals(readBlock("b1", stored), {
    id: "b1",
    ...stored,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  });
});

Deno.test("readBlock: a field of the wrong kind reads as its default, keeping the block", () => {
  const read = readBlock("b1", {
    kind: "frame",
    x: "10",
    y: Infinity,
    w: 0,
    h: -4,
    title: 7,
    text: null,
    parent: "../x",
    collapsed: "yes",
    z: "!",
    extra: { deep: true },
  });
  assertEquals(read, {
    id: "b1",
    kind: "frame",
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    // A frame reads its format's defaults (ADR-0090).
    preset: "custom",
    contentHidden: false,
    clip: false,
    style: {},
  });
  // Missing fields read the same way.
  assertEquals(readBlock("b1", { kind: "sticky" })?.w, 1);
});

Deno.test("readBlock: a kind this build does not know, or a value that is no object, is none", () => {
  for (const kind of ["video", "Note", "note ", "", ...PROTOTYPE_WORDS]) {
    assertEquals(readBlock("b1", { ...stored, kind }), undefined, kind);
  }
  for (const value of [...VALUE_EDGES, ...TEXT_EDGES, [stored]]) {
    assertEquals(readBlock("b1", value), undefined);
  }
});

Deno.test("readBlock: edge: numbers at every edge read as themselves, at their limit, or their default", () => {
  for (const edge of NUMERIC_EDGES) {
    const read = readBlock("b1", { ...stored, x: edge, w: edge });
    assert(read !== undefined);
    // Past a limit reads at the limit (#810); not a number reads as the default.
    const x = Number.isFinite(edge) ? (Object.is(edge, -0) ? 0 : edge) : 0;
    assertEquals(read.x, Math.min(Math.max(x, -MAX_COORDINATE), MAX_COORDINATE), String(edge));
    const w = Number.isFinite(edge) && edge >= 1 ? edge : 1;
    assertEquals(read.w, Math.min(w, MAX_SIZE), String(edge));
  }
});

Deno.test("readBlock: hostile: inherited and smuggled fields are never read", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(readBlock("b1", Object.create(stored)), undefined);
    const smuggled = JSON.parse('{"kind":"note","__proto__":{"title":"Evil","parent":"x"}}');
    const read = readBlock("b1", smuggled);
    assertEquals([read?.title, read?.parent], ["", null]);
  });
});

Deno.test("import: a node field of the wrong kind reads as missing, keeping the card", () => {
  const nodes = [
    { id: "a", type: "text", text: "Hi", x: "5", y: 1e10, width: "wide", height: 0 },
    { id: "b", type: "text".repeat(30), color: "3", text: "Sticky" },
    { id: "c", type: "text", text: "Broken \uD800 text" },
  ];
  const result = importJsonCanvas(JSON.stringify({ nodes, edges: [] }));
  assert(result.ok);
  const [first, second, third] = result.blocks;
  assertEquals([first?.x, first?.y, first?.w, first?.h], [
    0,
    0,
    NOTE.defaultSize.w,
    NOTE.defaultSize.h,
  ]);
  // A type that is no type reads as text; a node colored 3 is a sticky.
  assertEquals([second?.kind, second?.text], [STICKY.kind, "Sticky"]);
  // Text holding a broken character cannot be stored, so the card comes in empty.
  assertEquals(third?.text, "");
});

Deno.test("import: the file must be an object whose nodes and edges are lists", () => {
  for (const text of ['{"nodes": [{"id": "a"}], "edges": "x"}', '[{"nodes": []}]', '"canvas"']) {
    assertEquals(importJsonCanvas(text).ok, false, text);
  }
  // Edges may be left out.
  assert(importJsonCanvas('{"nodes": [{"id": "a", "text": "x"}]}').ok);
});

Deno.test("import: hostile: inherited fields of a node or edge are never read", async () => {
  await expectPrototypeUntouched(() => {
    const text = '{"nodes":[{"id":"a","__proto__":{"text":"Evil","type":"group"}}],' +
      '"edges":[{"__proto__":{"fromNode":"a","toNode":"a"}}]}';
    const result = importJsonCanvas(text);
    assert(result.ok);
    assertEquals([result.blocks[0]?.kind, result.blocks[0]?.text], ["note", ""]);
    assertEquals(result.connectors, []);
  });
});
