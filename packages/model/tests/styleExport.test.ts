/**
 * @module
 *
 * Tests of block styles in the open formats (ADR-0056): JSON Canvas carries a styled block's
 * fill as a color other tools draw (its light value) and its exact style for Notorious, Markdown
 * writes it as front matter, and both come back on import. A block with no style is written as
 * before, so files exported before styles are unchanged. CSV writes no block of today's kinds,
 * so it has no style to carry.
 */
import "#sticky-kind";
import { definitionOf, KNOWN_KINDS } from "./knownKinds.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  type Block,
  BLOCK_DEFINITIONS,
  BOARD_COLOR_LIGHT,
  boardToJsonCanvas,
  boardToMarkdown,
  type ExportBoard,
  importJsonCanvas,
  importMarkdown,
  styleFromFrontMatter,
} from "../module.ts";

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<Block> & Pick<Block, "id" | "kind">): Block {
  return {
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "Title",
    text: "Text",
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
 * A board of the given blocks, with no connectors or results.
 */
function boardOf(blocks: readonly Block[]): ExportBoard {
  return { name: "Styled", blocks, connectors: [], results: new Map() };
}

/**
 * The nodes of a JSON Canvas file, read as plain values.
 */
function nodesOf(text: string): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || !("nodes" in parsed)) return [];
  const nodes = parsed.nodes;
  return Array.isArray(nodes) ? nodes : [];
}

Deno.test("style export: JSON Canvas carries the fill other tools draw and the exact style", () => {
  const nodes = nodesOf(boardToJsonCanvas(boardOf([
    block({ id: "n1", kind: "note", style: { fill: "pink", borderStyle: "dashed" } }),
    block({ id: "s1", kind: "sticky" }),
    block({ id: "s2", kind: "sticky", style: { fill: "blue" } }),
    block({ id: "s3", kind: "sticky", style: { textAlign: "left" } }),
    block({ id: "f1", kind: "frame", style: { fill: "#1a2b3c" } }),
    block({ id: "n2", kind: "note", style: { fill: "none" } }),
  ])));
  const byId = new Map(nodes.map((node) => [node["id"], node]));
  assertEquals(byId.get("n1")?.["color"], BOARD_COLOR_LIGHT.pink);
  assertEquals(byId.get("n1")?.["notorious"], {
    kind: "note",
    style: { fill: "pink", borderStyle: "dashed" },
  });
  // A sticky with no style is written as before: the preset yellow, nothing else.
  assertEquals(byId.get("s1")?.["color"], "3");
  assert(!("notorious" in (byId.get("s1") ?? {})));
  assertEquals(byId.get("s2")?.["color"], BOARD_COLOR_LIGHT.blue);
  assertEquals(byId.get("s3")?.["color"], "3", "a sticky with its default fill stays yellow");
  assertEquals(byId.get("f1")?.["color"], "#1a2b3c");
  assert(!("color" in (byId.get("n2") ?? {})), "no fill is no color");
});

Deno.test("style export: a JSON Canvas export imports again with every kind and style", () => {
  const blocks = [
    block({ id: "n1", kind: "note", style: { fill: "pink", textColor: "#102030" } }),
    block({ id: "s1", kind: "sticky", style: { fill: "dark_blue", fontSize: 24 } }),
    block({ id: "s2", kind: "sticky" }),
    block({ id: "f1", kind: "frame", x: -2000, style: { fill: "light_green" } }),
  ];
  const imported = importJsonCanvas(boardToJsonCanvas(boardOf(blocks)));
  assert(imported.ok);
  const read = imported.blocks.map((entry) => [entry.kind, entry.style]);
  assertEquals(read, [
    ["frame", { fill: "light_green" }],
    ["note", { fill: "pink", textColor: "#102030" }],
    ["sticky", { fill: "dark_blue", fontSize: 24 }],
    ["sticky", {}],
  ]);
  // Each kind's own reader agrees with what it writes.
  for (const original of blocks) {
    const definition = definitionOf(original.kind);
    const node = definition.formats.jsonCanvas.write(original, []);
    const place = { id: original.id, x: 0, y: 0, w: 10, h: 10 };
    const back = definition.formats.jsonCanvas.read(node, place);
    assertEquals(back?.kind, original.kind);
    assertEquals(back?.style ?? {}, original.style);
  }
});

/**
 * The first block a JSON Canvas file of one text node imports as, the node carrying `part` under
 * `notorious`.
 */
function importedNode(part: unknown) {
  const imported = importJsonCanvas(
    JSON.stringify({ nodes: [{ id: "a", type: "text", text: "x", notorious: part }] }),
  );
  assert(imported.ok);
  return imported.blocks[0];
}

Deno.test("style export: hostile: a node's style is read through its kind, never trusted", async () => {
  const hostileStyles: unknown[] = [
    { fill: "white" },
    { fill: "rgb(1,2,3)" },
    JSON.parse('{"__proto__": {"fill": "pink"}}'),
    "pink",
    ["fill"],
    { fontSize: 1e309 },
  ];
  await expectPrototypeUntouched(() => {
    // A sticky's style it does not take, or that is no style, reads as none.
    for (const style of hostileStyles) {
      const block = importedNode({ kind: "sticky", style });
      assertEquals([block?.kind, block?.style], ["sticky", {}], JSON.stringify(style));
    }
    // A kind that is no kind of this build falls back to what the node itself says.
    for (const kind of [...PROTOTYPE_WORDS, "hologram", "Note", 7]) {
      const block = importedNode({ kind, style: { fill: "pink" } });
      assertEquals(block?.kind, "note", String(kind));
    }
  });
});

Deno.test("style export: Markdown writes a style as front matter and reads it back", () => {
  const files = boardToMarkdown(boardOf([
    block({ id: "n1", kind: "note", title: "Plan", style: { fill: "#AABBCC", fontSize: 18 } }),
    block({ id: "n2", kind: "note", title: "Plain", y: 10 }),
  ]));
  assertEquals(files[0]?.text, '---\nfill: "#aabbcc"\nfontSize: 18\n---\n\n# Plan\n\nText\n');
  assertEquals(files[1]?.text, "# Plain\n\nText\n", "a block with no style is written as before");
  const imported = importMarkdown(files);
  assert(imported.ok);
  assertEquals(imported.blocks.map((entry) => [entry.title, entry.text, entry.style]), [
    ["Plan", "Text", { fill: "#aabbcc", fontSize: 18 }],
    ["Plain", "Text", {}],
  ]);
});

Deno.test("style export: front matter that is not a style is kept as the note's text", async () => {
  const kept = [
    "---\ntags: travel\n---\n\nBody",
    "---\nfill: pink\nauthor: Sam\n---\n\nBody",
    "---\n__proto__: pink\n---\n\nBody",
    "---\nconstructor: pink\n---\n\nBody",
    `---\n${"fill: pink\n".repeat(20)}---\n\nBody`,
    "---\nfill: pink\nBody without an end",
  ];
  await expectPrototypeUntouched(() => {
    for (const text of kept) {
      assertEquals(
        styleFromFrontMatter(text),
        { style: undefined, locked: false, rest: text },
        text,
      );
    }
  });
  // A style the note does not take, or a value out of range, is dropped, keeping the rest.
  const imported = importMarkdown([{
    name: "a.md",
    text: '---\nfill: "rgb(1,2,3)"\nfontSize: 18\nborderWidth: 99\n---\n\nBody',
  }]);
  assert(imported.ok);
  assertEquals(imported.blocks[0]?.style, { fontSize: 18 });
  assertEquals(imported.blocks[0]?.text, "Body");
});

Deno.test("style export: every kind writes a CSV row, a board link its name and id, never a style", () => {
  const writers = KNOWN_KINDS.map(definitionOf).filter((definition) =>
    "row" in definition.formats.csv
  );
  // Every kind but a group, which has no content of its own (ADR-0126).
  assertEquals(
    writers.map((definition) => definition.kind),
    KNOWN_KINDS.filter((kind): boolean => kind !== "group"),
  );
  const csv = BLOCK_DEFINITIONS.boardLink.formats.csv;
  assert("row" in csv);
  // A styled, unlocked board link to a board the export knows nothing of.
  const target = "01JB8Q00000000000000000BGT";
  const row = csv.row({
    id: "l1",
    kind: "boardLink",
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: { fill: "pink" },
    target,
  });
  assertEquals(row, [`Board not found (${target})`, target]);
});
