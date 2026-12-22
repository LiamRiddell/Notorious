import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  boardToJsonCanvas,
  boardToMarkdown,
  cardFromMarkdown,
  type ExportBoard,
  importedText,
  importJsonCanvas,
  importMarkdown,
  MAX_IMPORT_BLOCKS,
  MAX_IMPORT_TEXT,
} from "../module.ts";

const block = (
  id: string,
  kind: "note" | "sticky" | "frame",
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  text = "",
  parent: string | null = null,
) => ({
  id,
  kind,
  x,
  y,
  w,
  h,
  title,
  text,
  parent,
  collapsed: false,
  style: {},
  z: "",
  locked: false,
  lockedBy: null,
});

const BOARD: ExportBoard = {
  name: "Trip",
  blocks: [
    block("f1", "frame", 0, 0, 800, 600, "Week one"),
    block(
      "n1",
      "note",
      40,
      60,
      320,
      180,
      "Budget",
      "flights = 2 * 640 GBP\nhotel = 5 * 120 GBP",
      "f1",
    ),
    block("s1", "sticky", 420, 60, 200, 180, "", "Book the rail pass", "f1"),
    block("n2", "note", 1000, 0, 320, 180, "Loose", "Just words"),
  ],
  connectors: [{
    id: "c1",
    from: "n1",
    to: "n2",
    label: "then",
    z: "",
    fromAnchor: "auto",
    toAnchor: "auto",
  }],
  results: new Map([["n1", [{ line: 0, text: "£1,280.00", error: false }, {
    line: 1,
    text: "£600.00",
    error: false,
  }]]]),
};

Deno.test("import: a JSON Canvas export comes back with its notes, sticky, frame and connector", () => {
  const result = importJsonCanvas(boardToJsonCanvas(BOARD));
  assert(result.ok);
  const byTitle = new Map(result.blocks.map((item) => [item.title || item.text, item]));
  const budget = byTitle.get("Budget");
  assertEquals(budget?.kind, "note");
  assertEquals(budget?.text, "flights = 2 * 640 GBP\nhotel = 5 * 120 GBP", "results are taken off");
  assertEquals(byTitle.get("Book the rail pass")?.kind, "sticky");
  const frame = byTitle.get("Week one");
  assertEquals(frame?.kind, "frame");
  assertEquals(budget?.parent, frame?.key, "a note inside the frame sits in it");
  assertEquals(byTitle.get("Loose")?.parent, null);
  assertEquals(
    result.connectors.map((connector) => [connector.from, connector.to, connector.label]),
    [[budget?.key ?? "missing", byTitle.get("Loose")?.key ?? "missing", "then"]],
  );
  // Frames come before what sits in them.
  assertEquals(result.blocks[0]?.kind, "frame");
});

Deno.test("import: Markdown exports come back as notes titled by their headings", () => {
  const files = boardToMarkdown(BOARD).map((file) => ({ name: file.name, text: file.text }));
  const result = importMarkdown(files);
  assert(result.ok);
  // The frame has no file of its own; the two notes and the sticky come back as notes, and the
  // list of labeled connections (ADR-0176) as a note of its own, since Markdown has no lines.
  assertEquals(result.blocks.length, 4);
  const titles = result.blocks.map((item) => item.title);
  assert(titles.includes("Budget") && titles.includes("Loose") && titles.includes("Connections"));
  assert(result.blocks.some((item) => item.text === "Book the rail pass"));
  assertEquals(result.blocks.find((item) => item.title === "Budget")?.text.includes("→"), false);
});

Deno.test("import: a Markdown file with no heading takes its file name", () => {
  const result = importMarkdown([{ name: "Packing list.md", text: "Passports\nAdapters" }]);
  assert(result.ok);
  assertEquals([result.blocks[0]?.title, result.blocks[0]?.text], [
    "Packing list",
    "Passports\nAdapters",
  ]);
});

Deno.test("importedText: only an exported result is taken off a line", () => {
  assertEquals(importedText("Flights: $450 → $450.00"), "Flights: $450");
  assertEquals(importedText("300 g * factor → 450.00 g"), "300 g * factor");
  assertEquals(
    importedText("Go left → then right"),
    "Go left → then right",
    "words after an arrow stay",
  );
  assertEquals(importedText("x".repeat(MAX_IMPORT_TEXT + 10)).length, MAX_IMPORT_TEXT);
});

Deno.test("cardFromMarkdown: a heading line is the title, a blank line after it is dropped", () => {
  assertEquals(cardFromMarkdown("# Budget\n\nrent = 1200"), {
    title: "Budget",
    text: "rent = 1200",
  });
  assertEquals(cardFromMarkdown("rent = 1200\n# Not a title"), {
    title: "",
    text: "rent = 1200\n# Not a title",
  });
  assertEquals(cardFromMarkdown(""), { title: "", text: "" });
});

Deno.test("import: a file that is not JSON Canvas is refused, never thrown", () => {
  for (
    const text of [
      "",
      "not json",
      "[]",
      "null",
      '{"nodes": 3}',
      '{"nodes": [], "edges": {}}',
      '{"nodes": []}',
      "{".repeat(10_000),
    ]
  ) {
    const result = importJsonCanvas(text);
    assertEquals(result.ok, false, text.slice(0, 20));
  }
});

Deno.test("import: hostile nodes and edges are read safely", async () => {
  await expectPrototypeUntouched(() => {
    // Prototype ids, script-shaped text, sizes and places of the wrong kind or out of range,
    // a path and a script address, and entries that are not nodes at all.
    const nodes = [
      {
        id: "__proto__",
        type: "text",
        text: "<script>alert(1)</script>",
        x: "1",
        y: null,
        width: -5,
        height: 1e12,
      },
      { id: "constructor", type: "group", label: { toString: "x" }, x: NaN, y: Infinity },
      { id: "a", type: "file", file: "../../etc/passwd" },
      { id: "b", type: "link", url: "javascript:alert(1)" },
      7,
      null,
      ...PROTOTYPE_WORDS.map((word) => ({ id: word, type: "text", text: word })),
    ];
    // An edge from a prototype id, to a card that is not there, to itself, and not an edge.
    const edges = [
      { fromNode: "__proto__", toNode: "a" },
      { fromNode: "missing", toNode: "a" },
      { fromNode: "a", toNode: "a" },
      "edge",
    ];
    // Every card comes in with a finite place and a size in range, its text kept as text.
    const result = importJsonCanvas(JSON.stringify({ nodes, edges }));
    assert(result.ok);
    for (const item of result.blocks) {
      assert(Number.isFinite(item.x) && Number.isFinite(item.y));
      assert(item.w >= 1 && item.w <= 1e6 && item.h >= 1 && item.h <= 1e6);
      assertEquals(typeof item.title, "string");
    }
    assertEquals(
      result.blocks.find((item) => item.text.includes("<script>"))?.text,
      "<script>alert(1)</script>",
    );
    assertEquals(result.connectors.length, 1, "only the edge between two real, different cards");
  });
});

Deno.test("import: more cards than one import adds is refused by number", () => {
  const nodes = Array.from({ length: MAX_IMPORT_BLOCKS + 1 }, (_, index) => ({
    id: `n${index}`,
    type: "text",
    text: "x",
  }));
  const result = importJsonCanvas(JSON.stringify({ nodes, edges: [] }));
  assertEquals(result.ok, false);
  assert(!result.ok && result.reason.includes(String(MAX_IMPORT_BLOCKS)));
});

Deno.test("import: no files, or no cards, is refused", () => {
  assertEquals(importMarkdown([]).ok, false);
  assertEquals(importJsonCanvas('{"nodes": [], "edges": []}').ok, false);
});

/**
 * A JSON Canvas group node Notorious wrote, with `members` naming it as their group.
 */
function groupNode(id: string, group?: string) {
  return {
    id,
    type: "group",
    label: "",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    notorious: { kind: "group", style: {} },
    ...(group === undefined ? {} : { notoriousGroup: group }),
  };
}

/**
 * A text node at `x`, a member of `group` when one is named.
 */
function textNode(id: string, x: number, group?: string) {
  return {
    id,
    type: "text",
    text: id,
    x,
    y: 0,
    width: 200,
    height: 200,
    ...(group === undefined ? {} : { notoriousGroup: group }),
  };
}

Deno.test("import: a group comes back around the members that name it, nested groups too", () => {
  const result = importJsonCanvas(JSON.stringify({
    nodes: [
      textNode("a", 0, "inner"),
      textNode("b", 300, "inner"),
      groupNode("inner", "outer"),
      textNode("c", 600, "outer"),
      groupNode("outer"),
      textNode("loose", 2000),
    ],
    edges: [],
  }));
  assert(result.ok);
  const keyOf = (text: string) => result.blocks.find((block) => block.text === text)?.key;
  const groups = result.blocks.filter((block) => block.kind === "group");
  assertEquals(groups.length, 2);
  const outer = groups.find((group) => group.parent === null);
  const inner = groups.find((group) => group.parent !== null);
  assertEquals(inner?.parent, outer?.key);
  assertEquals(result.blocks.find((block) => block.key === keyOf("a"))?.parent, inner?.key);
  assertEquals(result.blocks.find((block) => block.key === keyOf("c"))?.parent, outer?.key);
  assertEquals(result.blocks.find((block) => block.key === keyOf("loose"))?.parent, null);
  // Groups come before their members, the outer one first.
  assertEquals(result.blocks.slice(0, 2).map((block) => block.key), [outer?.key, inner?.key]);
});

Deno.test("import: a board's groups survive a JSON Canvas round trip", () => {
  const grouped: ExportBoard = {
    ...BOARD,
    blocks: [
      ...BOARD.blocks,
      { ...block("g1", "note", 2000, 0, 640, 180, ""), kind: "group" },
      block("m1", "note", 2000, 0, 320, 180, "One", "", "g1"),
      block("m2", "note", 2320, 0, 320, 180, "Two", "", "g1"),
    ],
  };
  const result = importJsonCanvas(boardToJsonCanvas(grouped));
  assert(result.ok);
  const group = result.blocks.find((item) => item.kind === "group");
  assert(group !== undefined);
  const members = result.blocks.filter((item) => item.parent === group.key);
  assertEquals(members.map((item) => [item.kind, item.x]), [["note", 2000], ["note", 2320]]);
});

Deno.test("hostile: groups named in a loop, or nested past the limit, are cut where they break", async () => {
  // a names b and b names a: one membership is kept, the other dropped.
  const loop = importJsonCanvas(JSON.stringify({
    nodes: [groupNode("ga", "gb"), groupNode("gb", "ga"), textNode("t", 0, "ga")],
    edges: [],
  }));
  assert(loop.ok);
  const parents = new Map(loop.blocks.map((block) => [block.key, block.parent]));
  for (const key of parents.keys()) {
    let at: string | null | undefined = key;
    for (let steps = 0; at !== null && at !== undefined; steps++) {
      assert(steps <= parents.size, "the parents end");
      at = parents.get(at);
    }
  }
  // Forty groups one inside the next: the deepest kept is 32 groups down.
  const nodes = Array.from(
    { length: 40 },
    (_, at) => groupNode(`g${at}`, at === 0 ? undefined : `g${at - 1}`),
  );
  const deep = importJsonCanvas(JSON.stringify({ nodes, edges: [] }));
  assert(deep.ok);
  const byKey = new Map(deep.blocks.map((block) => [block.key, block]));
  const depthOf = (key: string) => {
    let depth = 0;
    for (let at: string | null | undefined = key; at; at = byKey.get(at)?.parent) depth++;
    return depth;
  };
  assertEquals(Math.max(...deep.blocks.map((block) => depthOf(block.key))), 32);
  // A group named by a frame, by itself or by a prototype word is no membership.
  await expectPrototypeUntouched(() => {
    const odd = importJsonCanvas(JSON.stringify({
      nodes: [
        groupNode("g", "g"),
        { ...textNode("f", 9000, "g"), type: "group", label: "Frame" },
        ...PROTOTYPE_WORDS.map((word, at) => textNode(`p${at}`, 300 * at, word)),
      ],
      edges: [],
    }));
    assert(odd.ok);
    for (const block of odd.blocks) assertEquals(block.parent, null, block.text);
  });
});

Deno.test("import: a file node another tool wrote that names a picture keeps its path, still a note (#1896)", () => {
  const canvas = JSON.stringify({
    nodes: [
      { id: "a", type: "file", file: "Attachments/plan.png", x: 0, y: 0, width: 300, height: 200 },
      { id: "b", type: "file", file: "docs/readme.md", x: 400, y: 0, width: 300, height: 200 },
      { id: "c", type: "file", file: "photo.JPEG", x: 0, y: 300, width: 300, height: 200 },
      { id: "d", type: "text", text: "plan.png", x: 400, y: 300, width: 300, height: 200 },
    ],
    edges: [],
  });
  const read = importJsonCanvas(canvas);
  assert(read.ok);
  assertEquals(read.blocks.map((each) => [each.kind, each.pictureFile]), [
    ["note", "Attachments/plan.png"],
    ["note", undefined],
    ["note", "photo.JPEG"],
    ["note", undefined],
  ]);
  // The note still names the file, as every earlier import showed it.
  assertEquals(
    read.blocks[0]?.text.includes("plan.png") || read.blocks[0]?.title.includes("plan"),
    true,
  );
});

Deno.test("hostile: a file node's picture path is only text, long ones and look-alike ones are not picture paths (#1896)", () => {
  const paths = [
    `${"a".repeat(1_001)}.png`,
    "photo.png\u202e",
    "\ud800.png",
    "photo.pn",
    "photo.png.exe",
    ...PROTOTYPE_WORDS,
  ];
  const nodes = paths.map((file, at) => ({
    id: `n${at}`,
    type: "file",
    file,
    x: at * 10,
    y: 0,
    width: 100,
    height: 100,
  }));
  const read = importJsonCanvas(JSON.stringify({ nodes, edges: [] }));
  assert(read.ok);
  for (const each of read.blocks) {
    assertEquals(each.pictureFile, undefined, String(each.pictureFile));
    assertEquals(each.kind, "note");
  }
});

Deno.test("import: a title or text cut at its limit never ends in half an emoji", () => {
  const emoji = "\u{1F600}";
  const long = importMarkdown([
    { name: `a${emoji.repeat(300)}.md`, text: `# b${emoji.repeat(300)}\na${emoji.repeat(60_000)}` },
    { name: `a${emoji.repeat(300)}.md`, text: emoji.repeat(10) },
  ]);
  assert(long.ok);
  for (const card of long.blocks) {
    assert(card.title.isWellFormed());
    assert(card.text.isWellFormed());
  }
  assert(importedText(`a${emoji.repeat(MAX_IMPORT_TEXT)}`).isWellFormed());
});
