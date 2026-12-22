import { assert, assertEquals, assertMatch } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Board } from "@notorious/model";
import type { BlocksMessage } from "@notorious/protocol";
import { generateRelationshipBoard } from "../relationshipBoards.ts";
import { writeCompact } from "../relationshipCompact.ts";
import { formatBoard } from "../relationshipFormats.ts";
import { mermaidParser, type ParsedFlowchart } from "../relationshipMermaidParser.ts";
import {
  type GraphBlock,
  type GraphLink,
  type LinkDirection,
  MAX_LABEL_CHARACTERS,
  oneLine,
  readGraph,
  type RelationshipGraph,
} from "../relationshipGraph.ts";
import { mermaidAliases, mermaidText, writeMermaid } from "../relationshipMermaid.ts";
import { linkRuns } from "../relationshipRuns.ts";

/**
 * A graph made by hand: `blocks` as `[id, label, parent]` and `links` as
 * `[from, to, direction, dashed, label]`.
 */
function graphOf(
  blocks: readonly (readonly [string, string, string | null, GraphBlock["kind"]?])[],
  links: readonly (readonly [string, string, LinkDirection?, boolean?, string?])[] = [],
): RelationshipGraph {
  return {
    board: "01K0000000000000000000BRD0",
    seq: 7,
    blocks: blocks.map(([id, label, parent, kind]) => ({
      id,
      kind: kind ?? "sticky",
      label,
      parent,
    })),
    links: links.map(([from, to, direction, dashed, label], index): GraphLink => ({
      id: `link${index}`,
      from,
      to,
      direction: direction ?? "forward",
      dashed: dashed ?? false,
      label: label ?? "",
    })),
    freeEnds: 0,
  };
}

/**
 * The links of a graph as comparable text, each turned to read forward.
 */
function linkSet(graph: RelationshipGraph): string[] {
  return graph.links.map((link) => {
    const backward = link.direction === "backward";
    const arrows = link.direction === "backward" ? "forward" : link.direction;
    const [from, to] = backward ? [link.to, link.from] : [link.from, link.to];
    return `${from} ${to} ${arrows}${link.dashed ? " dashed" : ""} ${link.label}`;
  }).sort();
}

/**
 * The links a compact text says, read back the way its legend explains, as `linkSet` writes them.
 */
function readCompactLinks(text: string): string[] {
  const lines = text.split("\n");
  const idLine = lines.find((line) => line.startsWith("@")) ?? "";
  const ids = new Map(
    idLine.slice(1).split(" ").map((pair) => {
      const [alias = "", id = ""] = pair.split("=");
      return [alias, id];
    }),
  );
  const id = (alias: string): string => ids.get(alias) ?? `unknown ${alias}`;
  const found: string[] = [];
  // A link line is aliases joined by marks, with a label after a colon; each step of a chain
  // joins every block before the mark to every block after it.
  for (const line of lines) {
    const match = /^([0-9a-z,]+(?:\.?(?:<>|>|-)[0-9a-z,]+)+)(?::(.*))?$/.exec(line);
    if (match === null) continue;
    const [, chain = "", label = ""] = match;
    const marks = [...chain.matchAll(/\.?(?:<>|>|-)/g)].map((mark) => mark[0]);
    const steps = chain.split(/\.?(?:<>|>|-)/).map((step) => step.split(","));
    steps.slice(1).forEach((targets, index) => {
      const mark = marks[index] ?? "";
      const arrows = mark.endsWith("<>") ? "both" : mark.endsWith(">") ? "forward" : "none";
      const dashed = mark.startsWith(".") ? " dashed" : "";
      for (const from of steps[index] ?? []) {
        for (const to of targets) found.push(`${id(from)} ${id(to)} ${arrows}${dashed} ${label}`);
      }
    });
  }
  return found.sort();
}

Deno.test("relationship formats: oneLine folds white space and cuts long text with an ellipsis", () => {
  assertEquals(oneLine("  Plan\n\tthe   launch \r\n"), "Plan the launch");
  assertEquals(oneLine(""), "");
  assertEquals(oneLine("a\u0000b"), "a b");
  assertEquals(oneLine("‮evil.txt"), "evil.txt");
  assertEquals(oneLine("half \uD800 a character"), "half � a character");
  const long = oneLine("word ".repeat(1_000));
  assertEquals([...long].length, MAX_LABEL_CHARACTERS);
  assert(long.endsWith("…"));
  // A cut never splits a character outside the basic plane in two.
  const astral = oneLine("\u{1F4A1}".repeat(500));
  assertEquals([...astral].length, MAX_LABEL_CHARACTERS);
  assert(astral.isWellFormed());
});

Deno.test("relationship formats: a real board read gives each block's label, frame and link look", () => {
  // One connector of each look, and one with a free end that no format draws.
  const board = Board.create();
  board.addBlock({ id: "frame", kind: "frame", x: 0, y: 0, w: 800, h: 600, title: "Launch" });
  board.addBlock({ id: "one", kind: "sticky", x: 10, y: 10, w: 200, h: 200, text: "First\nstep" });
  board.addBlock({
    id: "two",
    kind: "note",
    x: 10,
    y: 300,
    w: 200,
    h: 200,
    title: "Second",
    text: "A long body",
    parent: "frame",
  });
  board.addConnector("solid", "one", "two", "then");
  board.addConnector("dashed", "two", "one", "", undefined, { style: { stroke: "dotted" } });
  board.addConnector("both", "one", "two", "", undefined, { style: { startCap: "arrow" } });
  board.addConnector("none", "two", "one", "", undefined, { style: { endCap: "none" } });
  board.addConnector("back", "one", "two", "", undefined, {
    style: { startCap: "stealth", endCap: "none" },
  });
  board.addConnector("free", "one", { x: 5, y: 5 });
  const reply: BlocksMessage = {
    type: "blocks",
    id: 1,
    board: "01K0000000000000000000BRD0",
    seq: 3,
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
  };
  const graph = readGraph(reply);
  assertEquals(graph.blocks.map((block) => [block.id, block.label, block.parent]), [
    ["frame", "Launch", null],
    ["one", "First step", null],
    ["two", "Second", "frame"],
  ]);
  assertEquals(
    graph.links.map((link) => [link.id, link.direction, link.dashed, link.label]).sort(),
    [
      ["back", "backward", false, ""],
      ["both", "both", false, ""],
      ["dashed", "forward", true, ""],
      ["none", "none", false, ""],
      ["solid", "forward", false, "then"],
    ],
  );
  assertEquals(graph.freeEnds, 1);
  assertEquals([graph.board, graph.seq], ["01K0000000000000000000BRD0", 3]);
});

Deno.test("relationship formats: Mermaid aliases are short, unique and never a keyword or o or x", () => {
  const ids = Array.from({ length: 20_000 }, (_, index) => `block${index}`);
  const aliases = [...mermaidAliases(ids).values()];
  assertEquals(new Set(aliases).size, ids.length);
  for (const alias of aliases) {
    assertMatch(alias, /^[a-np-wyz][a-z0-9]*$/);
    assert(!["end", "graph", "subgraph", "style", "class", "click", "tb", "lr"].includes(alias));
  }
  assertEquals(aliases.slice(0, 3), ["a", "b", "c"]);
  assert(aliases.every((alias) => alias.length <= 4));
});

Deno.test("relationship formats: Mermaid text escapes what would end or bend a quoted label", () => {
  assertEquals(mermaidText(""), " ");
  assertEquals(mermaidText('say "hi"'), "say #34;hi#34;");
  assertEquals(mermaidText("a|b #1 `c`"), "a#124;b #35;1 #96;c#96;");
  for (const text of TEXT_EDGES) assert(!/["|`]/.test(mermaidText(text)), text.slice(0, 20));
});

Deno.test("relationship formats: Mermaid declares every block once inside its frame before any edge", () => {
  // A frame holding a frame, a block of each kind and a link of each look.
  const graph = graphOf(
    [
      ["frame", "Plan", null, "frame"],
      ["inner", "Inner", "frame", "frame"],
      ["a1", "First", "frame"],
      ["a2", "Second", "inner", "note"],
      ["a3", "Third", null, "shape"],
      ["a4", "Fourth", null],
    ],
    [
      ["a1", "a2"],
      ["a1", "a3"],
      ["a3", "a4"],
      ["a2", "a4", "forward", true],
      ["a4", "a1", "both"],
      ["a3", "a2", "none"],
      ["a4", "a2", "forward", false, "then"],
    ],
  );
  const text = writeMermaid(graph);
  const lines = text.split("\n");
  assertEquals(lines[0], "flowchart LR");
  assertEquals(lines[1], "%% board 01K0000000000000000000BRD0 version 7");
  assert(lines.some((line) => line === "%% ids a=frame b=inner c=a2 d=a1 e=a3 f=a4"));
  const declared = lines.filter((line) => /^\s*[a-z0-9]+(\[|\()/.test(line));
  assertEquals(declared.map((line) => line.trim()), [
    'c[["Second"]]',
    'd["First"]',
    'e(["Third"])',
    'f["Fourth"]',
  ]);
  const firstEdge = lines.findIndex((line) => line.includes("-->") || line.includes("---"));
  const lastNode = lines.findIndex((line) => line.includes('f["Fourth"]'));
  assert(lastNode < firstEdge);
  assertEquals(lines.slice(firstEdge, -1), [
    "d --> c & e",
    "e --> f",
    "c -.-> f",
    "f <--> d",
    "e --- c",
    'f -->|"then"| c',
  ]);
  assertEquals(lines.filter((line) => line.trim() === "end").length, 2);
  assert(lines.includes('  subgraph b["Inner"]'));
});

Deno.test("relationship formats: chains and cycles fold into one statement, backward links turn", () => {
  const graph = graphOf(
    [["p", "P", null], ["q", "Q", null], ["r", "R", null], ["s", "S", null]],
    [["p", "q"], ["q", "r"], ["r", "p"], ["s", "r", "backward"]],
  );
  assertEquals(writeMermaid(graph).split("\n").slice(-2, -1), ["a --> b --> c --> a & d"]);
  const runs = linkRuns(graph);
  assertEquals(runs.length, 1);
  // Every link a run writes is a link of the graph, and every link is written once.
  const written = runs.flatMap((run) =>
    run.kind === "labeled"
      ? [`${run.from} ${run.to}`]
      : run.steps.slice(1).flatMap((targets, index) =>
        (run.steps[index] ?? []).flatMap((from) => targets.map((to) => `${from} ${to}`))
      )
  );
  assertEquals(written.sort(), ["p q", "q r", "r p", "r s"]);
});

Deno.test("relationship formats: the compact form has a three-line legend and reads back whole", () => {
  const board = generateRelationshipBoard(1_000);
  const graph = readGraph(board.reply);
  const text = writeCompact(graph);
  const lines = text.split("\n");
  assertEquals(lines.slice(0, 3).map((line) => line.startsWith("%")), [true, true, true]);
  assert(!(lines[3] ?? "").startsWith("%"));
  assert(lines[0]?.includes(`${graph.board} v${graph.seq}`));
  assertEquals(readCompactLinks(text), linkSet(graph));
  // Every block is on exactly one line, frames between brackets.
  const opened = lines.filter((line) => line.startsWith("[")).length;
  assertEquals(opened, lines.filter((line) => line === "]").length);
  const blockLines = lines.filter((line) => /^([0-9a-z]+ [a-z] |\[)/.test(line));
  assertEquals(blockLines.length, graph.blocks.length);
});

Deno.test("relationship formats: hostile labels and ids stay inside their label in every format", () => {
  const blocks = PROTOTYPE_WORDS.map((word, index) =>
    [word, TEXT_EDGES[index] ?? "end", null] as const
  );
  const graph = graphOf(
    [...blocks, ["end", 'x"]) --> evil["', null], ["%%", "%% not a comment", null]],
    [["__proto__", "constructor", "forward", false, '"]|evil'], ["end", "%%"]],
  );
  const mermaid = writeMermaid(graph);
  for (const line of mermaid.split("\n")) {
    // A label's quotes always come in pairs, so no label ends early.
    assertEquals((line.match(/"/g) ?? []).length % 2, 0, line);
  }
  // The label that tries to close its node and start an edge is one node still.
  assert(
    mermaid.split("\n").some((line) => /^[a-z0-9]+\["x#34;\]\) --> evil\[#34;"\]$/.test(line)),
  );
  assertEquals(readCompactLinks(writeCompact(graph)), linkSet(graph));
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("relationship formats: the JSON is exactly the board.block.read answer's text", () => {
  const board = generateRelationshipBoard(100);
  const formatted = formatBoard(board);
  assertEquals(formatted.json, JSON.stringify(board.answer));
  assertEquals(Object.keys(board.answer), ["blocks", "connectors"]);
  // Each smaller format still names every block.
  for (const block of board.reply.blocks) {
    assert(formatted.mermaid.includes(`=${block.id}`));
    assert(formatted.compact.includes(`=${block.id}`));
  }
  assert(formatted.compact.length < formatted.mermaid.length);
  assert(formatted.mermaid.length < formatted.json.length / 4);
});

/**
 * The links Mermaid parsed from `text`, through the alias table its `%%` lines carry, as
 * `linkSet` writes them.
 */
function parsedLinks(text: string, parsed: ParsedFlowchart): string[] {
  const ids = new Map(
    text.split("\n").filter((line) => line.startsWith("%% ids ")).flatMap((line) =>
      line.slice("%% ids ".length).split(" ").map((pair) => {
        const [alias = "", id = ""] = pair.split("=");
        return [alias, id] as const;
      })
    ),
  );
  const id = (alias: string): string => ids.get(alias) ?? `unknown ${alias}`;
  return parsed.edges.map((edge) => {
    const arrows = edge.type === "double_arrow_point"
      ? "both"
      : edge.type === "arrow_point"
      ? "forward"
      : "none";
    const dashed = edge.stroke === "dotted" ? " dashed" : "";
    return `${id(edge.start)} ${id(edge.end)} ${arrows}${dashed} ${edge.text}`;
  }).sort();
}

Deno.test({
  name: "relationship formats: the real Mermaid parser reads every size as the board says it",
  // Mermaid is loaded from npm only for this check, so it runs when asked for (#1262).
  ignore: Deno.env.get("NOTORIOUS_MERMAID_CHECK") !== "1",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const parse = await mermaidParser();
    for (const size of [100, 1_000, 10_000]) {
      const graph = readGraph(generateRelationshipBoard(size).reply);
      const text = writeMermaid(graph);
      const parsed = await parse(text);
      assertEquals(parsed.type, "flowchart-v2");
      // Every connector comes back as one edge with its ends, arrows, stroke and label.
      assertEquals(parsedLinks(text, parsed), linkSet(graph));
      const frames = graph.blocks.filter((block) => block.kind === "frame");
      assertEquals(parsed.subgraphs.length, frames.length);
      assertEquals(parsed.vertices.length, graph.blocks.length - frames.length);
      const held = parsed.subgraphs.reduce((sum, subgraph) => sum + subgraph.nodes.length, 0);
      assertEquals(held, graph.blocks.filter((block) => block.parent !== null).length);
    }
  },
});

Deno.test({
  name: "relationship formats: the real Mermaid parser reads hostile labels and refuses bad text",
  ignore: Deno.env.get("NOTORIOUS_MERMAID_CHECK") !== "1",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const parse = await mermaidParser();
    const hostile = graphOf(
      [
        ...TEXT_EDGES.map((text, index) => [`t${index}`, text, null] as const),
        ...PROTOTYPE_WORDS.map((word) => [word, word, null] as const),
        ["z", 'end"]) --> x["', null, "note"],
      ],
      TEXT_EDGES.map((text, index) => [`t${index}`, "z", "forward", index % 2 === 0, text]),
    );
    const parsed = await parse(writeMermaid(hostile));
    assertEquals(parsed.edges.length, TEXT_EDGES.length);
    assertEquals(parsed.vertices.length, hostile.blocks.length);
    // The parser does refuse broken text, so a pass means the text is valid.
    let refused = false;
    await parse("flowchart LR\n  a --> end\n").catch(() => (refused = true));
    assert(refused);
  },
});
