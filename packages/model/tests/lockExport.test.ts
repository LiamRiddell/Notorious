/**
 * @module
 * The stored lock in the open formats (#132, ADR-0071): JSON Canvas writes `notoriousLocked: true`
 * on a locked block's node, which other tools ignore; Markdown writes `locked: true` in a card's
 * front matter; both come back on import, so an exported board imports with the same blocks
 * locked. An unlocked block is written as before, so files exported before the lock are unchanged.
 * A file that says something else (`notoriousLocked: "yes"`, `locked: yes`) locks nothing.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import {
  type Block,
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
  return { name: "Locked", blocks, connectors: [], results: new Map() };
}

const ANA = Object.freeze({ kind: "person", name: "Ana" } as const);

Deno.test("lock export: JSON Canvas marks a locked node, and only a locked one", () => {
  const text = boardToJsonCanvas(boardOf([
    block({ id: "f1", kind: "frame", w: 900, h: 900, locked: true, lockedBy: ANA }),
    block({ id: "s1", kind: "sticky", x: 10, y: 10, z: "V", locked: true, lockedBy: ANA }),
    block({ id: "n1", kind: "note", x: 400, y: 10, z: "W" }),
  ]));
  const parsed: unknown = JSON.parse(text);
  const nodes = typeof parsed === "object" && parsed !== null && "nodes" in parsed &&
      Array.isArray(parsed.nodes)
    ? parsed.nodes
    : [];
  const flags = nodes.map((node: unknown) =>
    typeof node === "object" && node !== null && "notoriousLocked" in node
      ? node.notoriousLocked
      : undefined
  );
  assertEquals(flags, [true, true, undefined]);
  // Who locked it stays in the board: a file handed on does not name people.
  assertEquals(text.includes("Ana"), false);
});

Deno.test("lock export: a JSON Canvas export imports with the same blocks locked", () => {
  const text = boardToJsonCanvas(boardOf([
    block({ id: "f1", kind: "frame", w: 900, h: 900, locked: true }),
    block({ id: "s1", kind: "sticky", x: 10, y: 10, z: "V" }),
    block({ id: "n1", kind: "note", x: 400, y: 10, z: "W", locked: true }),
  ]));
  const imported = importJsonCanvas(text);
  assertEquals(imported.ok, true);
  if (!imported.ok) return;
  const locked = imported.blocks.map((entry) => [entry.kind, entry.locked]);
  assertEquals(locked, [["frame", true], ["sticky", false], ["note", true]]);
});

Deno.test("lock export: a node that says anything but true locks nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const flag of ["yes", 1, null, { value: true }, "true"]) {
      const text = JSON.stringify({
        nodes: [{ id: "a", type: "text", text: "Hi", x: 0, y: 0, notoriousLocked: flag }],
        edges: [],
      });
      const imported = importJsonCanvas(text);
      assertEquals(imported.ok && imported.blocks[0]?.locked, false, JSON.stringify(flag));
    }
    const hostile = '{"nodes":[{"id":"a","type":"text","text":"Hi","x":0,"y":0,' +
      '"__proto__":{"notoriousLocked":true}}],"edges":[]}';
    const imported = importJsonCanvas(hostile);
    assertEquals(imported.ok && imported.blocks[0]?.locked, false);
  });
});

Deno.test("lock export: Markdown writes the lock as front matter and reads it back", () => {
  const files = boardToMarkdown(boardOf([
    block({ id: "s1", kind: "sticky", title: "Plan", locked: true, style: { fill: "pink" } }),
    block({ id: "n1", kind: "note", title: "Notes", y: 400, locked: true }),
    block({ id: "n2", kind: "note", title: "Free", y: 800 }),
  ]));
  assertEquals(files.map((file) => file.text.split("\n").slice(0, 4)), [
    ["---", 'fill: "pink"', "locked: true", "---"],
    ["---", "locked: true", "---", ""],
    ["# Free", "", "Text", ""],
  ]);
  const imported = importMarkdown(files);
  assertEquals(imported.ok && imported.blocks.map((entry) => entry.locked), [true, true, false]);
  assertEquals(imported.ok && imported.blocks[1]?.title, "Notes");
});

Deno.test("lock export: front matter that is not the export's keeps its lines as text", () => {
  for (
    const text of ["---\nlocked: yes\n---\n\nBody", "---\nlocked: true\nauthor: Ana\n---\nBody"]
  ) {
    assertEquals(styleFromFrontMatter(text), { style: undefined, locked: false, rest: text });
  }
  assertEquals(styleFromFrontMatter("---\nlocked: true\n---\n\nBody"), {
    style: {},
    locked: true,
    rest: "Body",
  });
});
