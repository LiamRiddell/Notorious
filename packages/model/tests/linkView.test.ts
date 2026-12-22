/**
 * @module
 * A link card's view in the model (#182, ADR-0270): `style.linkView` stores `card` or `embed` and
 * only a link card takes it; the view a card has is `embed` only while it is stored so and its
 * address is a listed video; an embed's height is its width over 16:9, never a number that is not
 * a size; a stored value that is no view reads as none and is never rewritten; every export keeps
 * the link and JSON Canvas keeps the view; copies carry it at fragment 27; and schema 39 brings
 * it, whose migration changes nothing on a board of schema 38.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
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
import { loroOf } from "../src/crdt.ts";
import { embedCardHeight, LINK_CARD, linkCardView, NO_STYLE, readStyle } from "../blocks.ts";

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

/**
 * A board with a video card, a page card and a note.
 */
function viewBoard(): Board {
  const board = Board.create();
  const card = { kind: "linkCard" as const, y: 0, w: 320, h: 180 };
  board.addBlock({ ...card, id: "v", x: 0, title: "A talk", href: VIDEO });
  board.addBlock({ ...card, id: "p", x: 400, h: 80, href: "https://example.com/plan" });
  board.addBlock({ id: "n", kind: "note", x: 800, y: 0, w: 320, h: 120 });
  board.setStyle("v", { linkView: "embed" });
  board.setStyle("p", { linkView: "embed" });
  return board;
}

/**
 * Sets a style the types forbid, as an agent sending JSON could.
 */
function setStyleUnchecked(target: Board, id: string, patch: unknown): void {
  Reflect.apply(target.setStyle, target, [id, patch]);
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

Deno.test("link view: a link card stores card or embed, a null puts it back, no other kind takes it", () => {
  const board = viewBoard();
  assertEquals(board.block("v")?.style.linkView, "embed");
  board.setStyle("v", { linkView: "card" });
  assertEquals(board.block("v")?.style.linkView, "card");
  board.setStyle("v", { linkView: null });
  assertEquals(board.block("v")?.style.linkView, undefined);
  const error = assertThrows(() => board.setStyle("n", { linkView: "embed" }), BoardError);
  assertEquals(error.problem, "bad_style");
  assertEquals(board.block("n")?.style.linkView, undefined);
  assertEquals(readStyle(LINK_CARD, NO_STYLE).linkView, undefined);
});

Deno.test("hostile: a view that is no view is refused, and a stored one that is reads as none", () => {
  const board = viewBoard();
  const refused: unknown[] = [
    "",
    "Embed",
    "EMBED",
    "embed ",
    "embеd",
    "embed​",
    "player",
    "x".repeat(100_000),
    1,
    true,
    ["embed"],
    { view: "embed" },
    ...PROTOTYPE_WORDS,
  ];
  for (const value of refused) {
    assertThrows(() => setStyleUnchecked(board, "v", { linkView: value }), BoardError);
  }
  assertEquals(board.block("v")?.style.linkView, "embed", "refused whole");
  // Written by something else straight into the document, it reads as none and stays as written.
  const stored = loroOf(board.document).getMap("blocks").get("v");
  assert(stored instanceof LoroMap);
  stored.set("style.linkView", "<b>player</b>");
  board.document.commit("damage");
  assertEquals(board.block("v")?.style.linkView, undefined);
  assertEquals(linkCardView(board.block("v") ?? { href: undefined, style: NO_STYLE }), "card");
  assertEquals(Object.hasOwn(Object.prototype, "linkView"), false);
});

Deno.test("link view: embed only while stored so and the address is a listed video", () => {
  const board = viewBoard();
  const view = (id: string) =>
    linkCardView(board.block(id) ?? { href: undefined, style: NO_STYLE });
  assertEquals(view("v"), "embed");
  // Stored as an embed on a page: only a card, and nothing is rewritten.
  assertEquals(view("p"), "card");
  assertEquals(board.block("p")?.style.linkView, "embed");
  board.setStyle("v", { linkView: "card" });
  assertEquals(view("v"), "card");
  board.setStyle("v", { linkView: "embed" });
  // The address changes to a page: a card again; back to a video, an embed again.
  board.setHref("v", "https://example.com/");
  assertEquals(view("v"), "card");
  board.setHref("v", "https://vimeo.com/76979871");
  assertEquals(view("v"), "embed");
  // A look-alike host is no video.
  board.setHref("v", "https://youtube.com.example.net/watch?v=dQw4w9WgXcQ");
  assertEquals(view("v"), "card");
  assertEquals(linkCardView({ href: undefined, style: { linkView: "embed" } }), "card");
});

Deno.test("link view: an embed is 16:9 at its width, and never a size that is no size", () => {
  assertEquals(embedCardHeight(320), 180);
  assertEquals(embedCardHeight(160), 90);
  assertEquals(embedCardHeight(480), 270);
  assertEquals(embedCardHeight(321), 180.56);
  assertEquals(embedCardHeight(1), 0.56);
  for (const bad of [0, -1, NaN, Infinity, -Infinity]) {
    assertEquals(embedCardHeight(bad), LINK_CARD.defaultSize.h, `width ${bad}`);
  }
});

Deno.test("link view: JSON Canvas keeps the link and the view, Markdown and CSV keep the link", () => {
  const board = viewBoard();
  const file = JSON.parse(boardToJsonCanvas(exportOf(board)));
  const node = file.nodes.find((each: { id: string }) => each.id === "v");
  assertEquals([node.type, node.url], ["link", VIDEO]);
  assertEquals(node.notorious.style.linkView, "embed");
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const back = imported.blocks.find((block) => block.href === VIDEO);
  assertEquals(back?.style?.linkView, "embed", "read back as an embed");
  // Another tool's link node, with no view, is a plain card.
  const other = importJsonCanvas(JSON.stringify({
    nodes: [{ id: "x", type: "link", x: 0, y: 0, width: 320, height: 80, url: VIDEO }],
    edges: [],
  }));
  assert(other.ok);
  assertEquals(other.blocks[0]?.style?.linkView, undefined);
  const links = boardToMarkdown(exportOf(board)).find((written) => written.text.includes(VIDEO));
  assert(links?.text.includes(`- [A talk](${VIDEO})`), links?.text);
  const csv = boardToCsv(exportOf(board)).map((written) => written.text).join("\n");
  assert(csv.includes(`"A talk","${VIDEO}"`), csv);
});

Deno.test("link view: copies carry the view, and a fragment without it reads as cards", () => {
  const board = viewBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["v"], null);
  assert(made.ok);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals(read.fragment.blocks[0]?.style?.linkView, "embed");
  // A fragment with no view reads unchanged, as a card.
  const older = JSON.parse(JSON.stringify(made.fragment));
  delete older.blocks[0].style.linkView;
  const before = readFragment(older);
  assert(before.ok);
  assertEquals(before.fragment.blocks[0]?.style?.linkView, undefined);
  // A fragment from a newer build is refused by name rather than read half.
  const newer = readFragment({
    ...JSON.parse(JSON.stringify(made.fragment)),
    version: FRAGMENT_VERSION + 1,
  });
  assert(!newer.ok);
});
