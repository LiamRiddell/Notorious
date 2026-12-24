import "#sticky-kind";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { StylePreset } from "@notorious/protocol";
import {
  type Block,
  Board,
  boardToJsonCanvas,
  boardToMarkdown,
  BRAND_COLORS_FILE,
  brandColorsJson,
  EXPORT_PATH_SEPARATOR,
  type ExportBoard,
  exportBoard,
  exportCollection,
  importJsonCanvas,
  safeFileName,
  STYLE_PRESETS_FILE,
  stylePresetsJson,
  textWithResults,
} from "../module.ts";

const block = (overrides: Partial<Block>): Block => ({
  id: "n1",
  kind: "note",
  x: 0,
  y: 0,
  w: 320,
  h: 200,
  title: "Trip budget",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: {},
  ...overrides,
});

/**
 * A backslash and a double quote, written by code point so the source holds no escapes.
 */
const SLASH = String.fromCodePoint(0x5c);
const QUOTE = String.fromCodePoint(0x22);

const BOARD: ExportBoard = {
  name: "Planning",
  blocks: [
    block({ id: "f1", kind: "frame", title: "Week one", x: -10.4, y: 0, w: 400, h: 500 }),
    block({
      id: "n1",
      text: "flights = 2 * 640 GBP\nA guess.\nTotal: flights",
      y: 40,
      collapsed: true,
    }),
    block({ id: "s1", kind: "sticky", title: "", text: "Ask about rail", y: 10 }),
  ],
  connectors: [
    { id: "c1", from: "n1", to: "s1", label: "", z: "V", fromAnchor: "auto", toAnchor: "auto" },
    {
      id: "c2",
      from: "n1",
      to: "gone",
      label: "lost",
      z: "W",
      fromAnchor: "auto",
      toAnchor: "auto",
    },
  ],
  results: new Map([["n1", [
    { line: 0, text: "£1,280.00", error: false },
    { line: 2, text: "£1,280.00", error: false },
  ]]]),
};

Deno.test("export: JSON Canvas holds every card, frames as groups, and only whole connectors", () => {
  const canvas = JSON.parse(boardToJsonCanvas(BOARD));
  assertEquals(canvas.nodes.length, 3);
  assertEquals(canvas.nodes[0], {
    id: "f1",
    x: -10,
    y: 0,
    width: 400,
    height: 500,
    type: "group",
    label: "Week one",
  });
  assertEquals(canvas.nodes[1].type, "text");
  assertStringIncludes(canvas.nodes[1].text, "# Trip budget");
  assertStringIncludes(
    canvas.nodes[1].text,
    "flights = 2 * 640 GBP → £1,280.00",
    "collapsed cards in full",
  );
  assertEquals(canvas.nodes[2].color, "3", "stickies are yellow");
  assertEquals(canvas.edges, [{ id: "c1", fromNode: "n1", toNode: "s1" }]);
});

Deno.test("export: Markdown is a file per note and sticky, top to bottom, frames left out", () => {
  const files = boardToMarkdown(BOARD);
  assertEquals(files.map((file) => file.name), ["Ask about rail.md", "Trip budget.md"]);
  assertEquals(
    files[1]?.text,
    "# Trip budget\n\nflights = 2 * 640 GBP → £1,280.00\nA guess.\nTotal: flights → £1,280.00\n",
  );
  assertEquals(files[0]?.text, "Ask about rail\n", "a card with no title has no heading");
  assertEquals(exportBoard(BOARD, "canvas").map((file) => file.name), ["Planning.canvas"]);
});

Deno.test("export: results go only on their lines, never on errors or blank lines", () => {
  assertEquals(
    textWithResults("a = 1\n\nb = x", [
      { line: 0, text: "1", error: false },
      { line: 1, text: "0", error: false },
      { line: 2, text: "Unknown name", error: true },
      { line: 9, text: "9", error: false },
    ]),
    "a = 1 → 1\n\nb = x",
  );
});

Deno.test("export: file names Windows accepts, none twice", () => {
  const taken = new Set<string>();
  assertEquals(safeFileName("Budget", ".md", taken), "Budget.md");
  assertEquals(
    safeFileName("budget", ".md", taken),
    "budget (2).md",
    "case does not tell names apart",
  );
  // Every character Windows refuses in a name: / \ : * ? " < > |
  const separators = `a/b${SLASH}c:d*e?f${QUOTE}g<h>i|j`;
  assertEquals(safeFileName(separators, ".md", taken), "a b c d e f g h i j.md");
  assertEquals(safeFileName("../../etc/passwd", ".md", taken), "etc passwd.md");
  assertEquals(safeFileName(".env", ".md", taken), "env.md");
  assertEquals(safeFileName("CON", ".md", taken), "_CON.md");
  assertEquals(safeFileName("nul", ".canvas", taken), "_nul.canvas");
  assertEquals(safeFileName("  trailing dots... ", ".md", taken), "trailing dots.md");
  assertEquals(safeFileName("", ".md", taken), "Untitled.md");
  assertEquals(safeFileName("...", ".md", taken), "Untitled (2).md");
  assertEquals(
    safeFileName("evil" + String.fromCodePoint(0x202e) + "gnp.exe", ".md", taken),
    "evilgnp.exe.md",
    "no disguising controls",
  );
  assertEquals(safeFileName("tab\there\nline", ".md", taken), "tabhereline.md");
  assertEquals(safeFileName("x".repeat(500), ".md", taken).length, 103);
  assertEquals(safeFileName("__proto__", ".md", taken), "__proto__.md");
});

Deno.test("export: a script-shaped title stays text in JSON Canvas", () => {
  const hostile = { ...BOARD, blocks: [block({ title: "</script><script>alert(1)</script>" })] };
  const canvas = JSON.parse(boardToJsonCanvas(hostile));
  assertStringIncludes(canvas.nodes[0].text, "<script>alert(1)</script>");
  assert(boardToMarkdown(hostile)[0]?.name.includes("script"));
  assert(!boardToMarkdown(hostile)[0]?.name.includes("/"));
});

Deno.test("export: blank lines before a card's text go, and results stay on their lines", () => {
  const sticky = block({ kind: "sticky", title: "", text: "\n\nrail = 2 * 280\nok" });
  const files = boardToMarkdown({
    ...BOARD,
    blocks: [sticky],
    results: new Map([["n1", [{ line: 2, text: "560", error: false }]]]),
  });
  assertEquals(files[0]?.text, "rail = 2 * 280 → 560\nok\n");
});

Deno.test("export collection: a folder per project, a canvas per board, names made safe once", () => {
  const files = exportCollection("My vault", [
    { folders: ["Japan"], board: { ...BOARD, name: "Planning" } },
    { folders: ["Japan"], board: { ...BOARD, name: "Planning" } },
    { folders: ["Japan", "Kyoto"], board: { ...BOARD, name: "Temples" } },
    { folders: [], board: { ...BOARD, name: "Loose" } },
    { folders: [`a${SLASH}b:c`], board: { ...BOARD, name: "con" } },
  ], "canvas");
  assertEquals(files.map((file) => file.name), [
    "My vault/Japan/Planning.canvas",
    "My vault/Japan/Planning (2).canvas",
    "My vault/Japan/Kyoto/Temples.canvas",
    "My vault/Loose.canvas",
    "My vault/a b c/_con.canvas",
  ]);
  for (const file of files) {
    for (const part of file.name.split(EXPORT_PATH_SEPARATOR)) {
      assert(part !== "" && part !== "." && part !== "..", file.name);
    }
  }
});

Deno.test("export collection: Markdown puts each board's notes in a folder of its own", () => {
  const files = exportCollection("Japan", [{ folders: [], board: BOARD }], "markdown");
  assert(files.length > 0);
  assert(files.every((file) => file.name.startsWith("Japan/Planning/")), files[0]?.name);
  assert(files.every((file) => file.name.endsWith(".md")));
});

Deno.test("export: a collapsed card goes to JSON Canvas whole, marked notoriousCollapsed (ADR-0159)", () => {
  const board = Board.create();
  board.addBlock({
    id: "c",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    text: "rent = 1200\nfood = 300",
    collapsed: true,
  });
  board.addBlock({ id: "o", kind: "note", x: 400, y: 0, w: 320, h: 240, text: "open" });
  board.commit();
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const nodes: { id: string; height: number; text?: string; notoriousCollapsed?: boolean }[] =
    file.nodes;
  const collapsed = nodes.find((node) => node.id === "c");
  assertEquals([collapsed?.notoriousCollapsed, collapsed?.height], [true, 240]);
  assert(collapsed?.text?.includes("food = 300"));
  assertEquals(
    Object.hasOwn(nodes.find((node) => node.id === "o") ?? {}, "notoriousCollapsed"),
    false,
  );
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.blocks.map((block) => block.collapsed), [true, undefined]);
  // A mark that is not true, or one inherited, reads as open.
  for (const odd of ['"yes"', "1", "null", '{"__proto__":true}']) {
    const read = importJsonCanvas(
      JSON.stringify(file).replace('"notoriousCollapsed":true', `"notoriousCollapsed":${odd}`),
    );
    assert(read.ok, odd);
    assertEquals(read.blocks.some((block) => block.collapsed === true), false, odd);
  }
});

Deno.test("export collection: a vault's brand colors are written once at its top (ADR-0182)", () => {
  const colors = [
    { id: "ink", name: "Ink", hex: "#111111" },
    { id: "__proto__", name: "<script>alert(1)</script>", hex: "#2e8b57" },
  ];
  for (const format of ["canvas", "markdown", "csv"] as const) {
    const files = exportCollection(
      "My vault",
      [{ folders: [], board: { ...BOARD, name: BRAND_COLORS_FILE } }],
      format,
      undefined,
      colors,
    );
    const brand = files.filter((file) => file.name === `My vault/${BRAND_COLORS_FILE}`);
    assertEquals(brand.length, 1, format);
    assertEquals(JSON.parse(brand[0]?.text ?? "null"), colors);
    // A board named like the file is numbered beside it, never written over it.
    const inside = files.filter((file) => file.name.startsWith(`My vault/${BRAND_COLORS_FILE}/`));
    assertEquals(inside, [], format);
  }
  // A project's export, and a vault with none, write no such file.
  const project = exportCollection("Japan", [{ folders: [], board: BOARD }], "canvas");
  assert(!project.some((file) => file.name.endsWith(BRAND_COLORS_FILE)));
  assertEquals(brandColorsJson([]), "[]\n");
});

Deno.test("export collection: a vault's style presets are written once at its top (ADR-0233)", () => {
  const presets: readonly StylePreset[] = [
    { id: "go", name: "Go", kind: "shape", style: { fill: "#2e8b57", shape: "circle" } },
    { id: "__proto__", name: "<script>alert(1)</script>", kind: "sticky", style: {} },
  ];
  for (const format of ["canvas", "markdown", "csv"] as const) {
    const files = exportCollection(
      "My vault",
      [{ folders: [], board: { ...BOARD, name: STYLE_PRESETS_FILE } }],
      format,
      undefined,
      [],
      [],
      presets,
    );
    const written = files.filter((file) => file.name === `My vault/${STYLE_PRESETS_FILE}`);
    assertEquals(written.length, 1, format);
    assertEquals(JSON.parse(written[0]?.text ?? "null"), presets);
    // A board named like the file is numbered beside it, never written over it.
    const inside = files.filter((file) => file.name.startsWith(`My vault/${STYLE_PRESETS_FILE}/`));
    assertEquals(inside, [], format);
  }
  // A project's export, and a vault with none, write no such file.
  const project = exportCollection("Japan", [{ folders: [], board: BOARD }], "canvas");
  assert(!project.some((file) => file.name.endsWith(STYLE_PRESETS_FILE)));
  assertEquals(stylePresetsJson([]), "[]\n");
});
