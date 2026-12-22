/**
 * @module
 * The link card (#181, ADR-0120) in the model: it needs its address when added and keeps it, any
 * other address being taken; it shows its title, or else its site, or else its address; JSON
 * Canvas writes a `link` node that any tool reads and Notorious reads back with its title, and a
 * link node from another tool comes in as a link card; Markdown writes a "Links" file of
 * `[Title](address)` lines and CSV a row; copies need the address too. Hostile: `javascript:`,
 * hidden characters, 10 KB, a look-alike host, a script-shaped title, prototype names.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  boardToCsv,
  boardToJsonCanvas,
  boardToMarkdown,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { FRAGMENT_VERSION, plainFragmentSource } from "../fragment.ts";
import {
  blockDefinition,
  LINK_CARD,
  linkCardName,
  linkCardSite,
  LINKS_SECTION,
  NO_ADDRESS_TEXT,
} from "../blocks.ts";

/**
 * A board with a titled link card, an untitled one and a mail card.
 */
function cardBoard(): Board {
  const board = Board.create();
  const card = { kind: "linkCard" as const, y: 0, w: 320, h: 80 };
  board.addBlock({ ...card, id: "a", x: 0, title: "Plan", href: "HTTPS://Example.com/plan" });
  board.addBlock({ ...card, id: "b", x: 400, href: "https://bücher.example/list" });
  board.addBlock({ ...card, id: "m", x: 800, href: "mailto:sam@example.com" });
  return board;
}

/**
 * The board's blocks as an export reads them.
 */
function exportOf(board: Board) {
  return {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
}

Deno.test("link card: a kind of its own that needs and keeps its address", () => {
  assertEquals(blockDefinition("linkCard"), LINK_CARD);
  assertEquals(LINK_CARD.fields.linkCard, true);
  assertEquals(LINK_CARD.noun.indefinite, "a link card");
  // The reference whiteboard's link card with no picture (fiveStars parity/linkCard.md).
  assertEquals(LINK_CARD.defaultSize, { w: 322, h: 258 });
  assertEquals(LINK_CARD.rotatable, false);
  const board = cardBoard();
  assertEquals(board.block("a")?.href, "https://example.com/plan");
  assertEquals(board.block("b")?.href, "https://xn--bcher-kva.example/list");
  const error = assertThrows(
    () => board.addBlock({ id: "c", kind: "linkCard", x: 0, y: 0, w: 320, h: 80 }),
    BoardError,
    "href: a link card needs its address",
  );
  assertEquals(error.problem, "bad_block");
  assertEquals(board.block("c"), undefined);
  assertThrows(() => board.setHref("a", null), BoardError, "a link card keeps its address");
  assertEquals(board.block("a")?.href, "https://example.com/plan");
  board.setHref("a", "https://example.org/next");
  assertEquals(board.block("a")?.href, "https://example.org/next");
  // Any other kind still links or not as it likes.
  board.addBlock({ id: "n", kind: "note", x: 0, y: 200, w: 320, h: 120 });
  board.setHref("n", "https://example.com");
  board.setHref("n", null);
  assertEquals(board.block("n")?.href, undefined);
});

Deno.test("link card: its name is its title, else its site, else its address", () => {
  assertEquals(linkCardName({ title: "  Plan ", href: "https://example.com/a" }), "Plan");
  assertEquals(linkCardName({ title: "", href: "https://example.com/a" }), "example.com");
  assertEquals(linkCardName({ title: " ", href: "mailto:sam@example.com" }), "sam@example.com");
  const block = "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n";
  assertEquals(linkCardName({ title: "", href: block }), block);
  assertEquals(linkCardName({ title: "" }), NO_ADDRESS_TEXT);
  // A page that speaks another language gives the word for a card with no address.
  assertEquals(linkCardName({ title: "" }, "Sans adresse"), "Sans adresse");
  assertEquals(
    linkCardName({ title: "Plan" }, "Sans adresse"),
    "Plan",
    "a title needs no such word",
  );
  assertEquals(
    linkCardName({ title: "", href: "https://example.com" }, "Sans adresse"),
    "example.com",
  );
});

Deno.test("hostile: a link card refuses what no block may link to and reads damage as none", () => {
  const board = cardBoard();
  const refused = [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///C:/Windows/win.ini",
    "https://exa\u200bmple.com",
    `https://example.com/${"a".repeat(10_000)}`,
    ...PROTOTYPE_WORDS,
  ];
  for (const href of refused) {
    assertThrows(
      () => board.addBlock({ id: "x", kind: "linkCard", x: 0, y: 0, w: 320, h: 80, href }),
      BoardError,
    );
    assertThrows(() => board.setHref("a", href), BoardError);
  }
  assertEquals(board.block("x"), undefined);
  assertEquals(board.block("a")?.href, "https://example.com/plan");
  // A script-shaped title is kept as text.
  board.setTitle("a", "<img src=x onerror=alert(1)>");
  assertEquals(linkCardName(board.block("a") ?? { title: "" }), "<img src=x onerror=alert(1)>");
});

Deno.test("link card: JSON Canvas writes link nodes and reads them back with their titles", () => {
  const file = JSON.parse(boardToJsonCanvas(exportOf(cardBoard())));
  const node = file.nodes.find((each: { id: string }) => each.id === "a");
  assertEquals([node.type, node.url, node.notorious.kind], [
    "link",
    "https://example.com/plan",
    "linkCard",
  ]);
  assertEquals(node.notorious.title, "Plan");
  const untitled = file.nodes.find((each: { id: string }) => each.id === "b");
  assertEquals(Object.hasOwn(untitled.notorious, "title"), false);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const cards = imported.blocks.filter((block) => block.kind === "linkCard");
  assertEquals(cards.map((block) => [block.title, block.href]), [
    ["Plan", "https://example.com/plan"],
    ["", "https://xn--bcher-kva.example/list"],
    ["", "mailto:sam@example.com"],
  ]);
});

Deno.test("link card: another tool's link node comes in as a card, a bad one as a note", () => {
  const place = { x: 0, y: 0, width: 320, height: 80 };
  const file = {
    nodes: [
      { ...place, id: "web", type: "link", url: "https://Example.com/read" },
      { ...place, id: "bad", type: "link", url: "javascript:alert(1)" },
      // A card Notorious wrote on a text node, without its address, falls back to a note.
      { ...place, id: "lost", type: "text", text: "x", notorious: { kind: "linkCard", style: {} } },
      { ...place, id: "named", type: "link", url: "https://x.example", notorious: { title: 5 } },
    ],
  };
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const kinds = imported.blocks.map((block) => [block.kind, block.href ?? null]);
  assertEquals(kinds, [
    ["linkCard", "https://example.com/read"],
    ["note", null],
    ["note", null],
    ["linkCard", "https://x.example/"],
  ]);
  assertEquals(imported.blocks[1]?.text, "javascript:alert(1)");
});

Deno.test("link card: Markdown writes a Links file and CSV a row each", () => {
  const board = cardBoard();
  board.setTitle("b", "](javascript:alert(1)) *x*");
  const files = boardToMarkdown(exportOf(board));
  const links = files.find((written) => written.text.includes("example.com/plan"));
  assert(links !== undefined);
  assert(links.text.includes(`# ${LINKS_SECTION}`), links.text);
  assert(links.text.includes("- [Plan](https://example.com/plan)"), links.text);
  assert(
    links.text.includes(
      "- [\\](javascript:alert(1)) \\*x\\*](https://xn--bcher-kva.example/list)",
    ),
    links.text,
  );
  assert(links.text.includes("- [sam@example.com](mailto:sam@example.com)"), links.text);
  const csv = boardToCsv(exportOf(board)).map((written) => written.text).join("\n");
  assert(csv.includes('"title","address"'), csv);
  assert(csv.includes('"Plan","https://example.com/plan"'), csv);
});

Deno.test("link card: a video link exports as the link it is, in every format (#182)", () => {
  // Playing a video is a view of the card on one window, so the card stores nothing more than its
  // address: every export keeps the link, with the title.
  const board = Board.create();
  const address = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const card = { id: "v", kind: "linkCard" as const, x: 0, y: 0, w: 320, h: 80 };
  board.addBlock({ ...card, title: "A talk", href: address });
  const file = JSON.parse(boardToJsonCanvas(exportOf(board)));
  assertEquals([file.nodes[0].type, file.nodes[0].url], ["link", address]);
  const links = boardToMarkdown(exportOf(board)).find((written) => written.text.includes(address));
  assert(links?.text.includes(`- [A talk](${address})`), links?.text);
  const csv = boardToCsv(exportOf(board)).map((written) => written.text).join("\n");
  assert(csv.includes(`"A talk","${address}"`), csv);
});

Deno.test("link card: copies keep the address, and one without is refused", () => {
  const board = cardBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["a"], null);
  assert(made.ok);
  assertEquals(made.fragment.version, FRAGMENT_VERSION);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals(read.fragment.blocks[0]?.href, "https://example.com/plan");
  const blocks = made.fragment.blocks.map(({ href: _href, ...block }) => block);
  const refused = readFragment({ ...made.fragment, blocks });
  assert(!refused.ok);
  assert(refused.message.includes("needs its address"), refused.message);
});

Deno.test("link card: its site is the web address's host, else nothing", () => {
  assertEquals(linkCardSite("https://www.example.com/plan"), "www.example.com");
  for (const href of [undefined, "mailto:a@example.com", "javascript:alert(1)", "", "__proto__"]) {
    assertEquals(linkCardSite(href), "", String(href));
  }
});
