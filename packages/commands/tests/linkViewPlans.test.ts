/**
 * @module
 * How `board.link.convert` and an embed's resize plan against a board (#182, ADR-0270): an embed
 * is a style edit and a 16:9 resize that keeps the width, left and top; back to a card takes the
 * view and the height; a card already so, a card never an embed shown as a card, and a stored
 * embed on an address that is no video are left out or only reset; a page, another kind, a missing
 * block and every hostile input are refused whole by name before any edit is planned. A paste of a
 * lone video address makes an embed only when asked, and only for a listed video.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { clipboardOperations, CommandError, createRegistry } from "../module.ts";
import { planLinkConvert, planResizeKept } from "../src/linkViewPlans.ts";

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

/**
 * A board with a video card, a page card, an embed already, a stored embed on a page and a note.
 */
function viewBoard(): Board {
  const board = Board.create();
  const card = { kind: "linkCard" as const, y: 0, w: 320, h: 80 };
  board.addBlock({ ...card, id: "v", x: 10, y: 20, href: VIDEO });
  board.addBlock({ ...card, id: "p", x: 400, href: "https://example.com/plan" });
  board.addBlock({ ...card, id: "e", x: 800, h: 180, href: VIDEO });
  board.setStyle("e", { linkView: "embed" });
  board.addBlock({ ...card, id: "s", x: 1200, href: "https://example.com/" });
  board.setStyle("s", { linkView: "embed" });
  board.addBlock({ id: "n", kind: "note", x: 0, y: 400, w: 320, h: 120 });
  return board;
}

Deno.test("link convert: an embed is a style edit and a 16:9 resize, left and top kept", () => {
  const board = viewBoard();
  assertEquals(planLinkConvert(board, ["v"], "embed"), [
    { action: "style", id: "v", style: { linkView: "embed" } },
    { action: "resize", id: "v", w: 320, h: 180 },
  ]);
});

Deno.test("link convert: a card already an embed at its height plans nothing", () => {
  const board = viewBoard();
  assertEquals(planLinkConvert(board, ["e"], "embed"), []);
  // An embed whose height is off is brought to 16:9 without a second style edit.
  board.resizeBlock("e", 640, 100);
  assertEquals(planLinkConvert(board, ["e"], "embed"), [
    { action: "resize", id: "e", w: 640, h: 360 },
  ]);
});

Deno.test("link convert: back to a card resets the view and the height, a plain card nothing", () => {
  const board = viewBoard();
  assertEquals(planLinkConvert(board, ["e"], "card"), [
    { action: "style", id: "e", style: { linkView: null } },
    { action: "resize", id: "e", w: 320, h: 484 },
  ]);
  assertEquals(planLinkConvert(board, ["v", "p"], "card"), []);
  // A stored embed on a page goes back to a page's card, the reference whiteboard's 258, with no
  // picture.
  assertEquals(planLinkConvert(board, ["s"], "card"), [
    { action: "style", id: "s", style: { linkView: null } },
    { action: "resize", id: "s", w: 320, h: 258 },
  ]);
  // One already at its card height is only reset.
  board.resizeBlock("s", 320, 258);
  assertEquals(planLinkConvert(board, ["s"], "card"), [
    { action: "style", id: "s", style: { linkView: null } },
  ]);
});

Deno.test("link convert: many cards plan together, each by its own width", () => {
  const board = viewBoard();
  board.resizeBlock("p", 480, 80);
  board.setHref("p", "https://vimeo.com/76979871");
  const edits = planLinkConvert(board, ["v", "p"], "embed");
  assertEquals(edits.filter((edit) => edit.action === "resize"), [
    { action: "resize", id: "v", w: 320, h: 180 },
    { action: "resize", id: "p", w: 480, h: 270 },
  ]);
});

Deno.test("hostile: a page, another kind and a missing block are refused whole", () => {
  const board = viewBoard();
  const cases: [string[], string, string][] = [
    [["v", "p"], "bad_block", "not a YouTube, Vimeo or Loom video"],
    [["v", "n"], "bad_block", "not a link card"],
    [["v", "gone"], "missing", "no block gone"],
    [["s"], "bad_block", "not a YouTube, Vimeo or Loom video"],
  ];
  for (const [ids, code, words] of cases) {
    const error = assertThrows(() => planLinkConvert(board, ids, "embed"), CommandError);
    assertEquals(error.reason, code);
    assert(error.message.includes(words), error.message);
  }
  for (const word of PROTOTYPE_WORDS) {
    const error = assertThrows(() => planLinkConvert(board, [word], "embed"), CommandError);
    assertEquals(error.reason, "missing");
  }
  // A look-alike host, a port and plain http are no video, so no embed.
  for (
    const address of [
      "https://youtube.com.example.net/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ",
      "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch?v=short",
    ]
  ) {
    board.setHref("v", address);
    assertThrows(() => planLinkConvert(board, ["v"], "embed"), CommandError);
  }
});

Deno.test("link convert: the command takes ids and a view only, by name", () => {
  const command = createRegistry().edit("board.link.convert");
  assert(command !== undefined);
  const board = viewBoard();
  const read = (input: unknown) => command.input.read(input, "input");
  assertEquals(read({ ids: ["v"], view: "embed" }), { ids: ["v"], view: "embed" });
  const bad: unknown[] = [
    {},
    { ids: [], view: "embed" },
    { ids: ["v"], view: "Embed" },
    { ids: ["v"], view: "" },
    { ids: ["v"], view: "embed", extra: 1 },
    { ids: ["v", "v"], view: "embed" },
    { ids: Array.from({ length: 10_001 }, (_, index) => `b${index}`), view: "embed" },
    { ids: "v", view: "embed" },
    { ids: ["v"], view: ["embed"] },
    null,
    "embed",
  ];
  for (const input of bad) assertThrows(() => read(input));
  assertEquals(command.plan(read({ ids: ["v"], view: "embed" }), board, { board: null }).length, 2);
});

Deno.test("link convert: an embed's resize keeps 16:9 from the width, a plain card is resized as asked", () => {
  const board = viewBoard();
  assertEquals(planResizeKept(board, "e", 640), [{ action: "resize", id: "e", w: 640, h: 360 }]);
  assertEquals(planResizeKept(board, "e", 161), [
    { action: "resize", id: "e", w: 161, h: 90.56 },
  ]);
  assertEquals(planResizeKept(board, "v", 640), undefined, "a plain card");
  assertEquals(planResizeKept(board, "s", 640), undefined, "a stored embed on a page");
  assertEquals(planResizeKept(board, "n", 640), undefined, "another kind");
  assertEquals(planResizeKept(board, "gone", 640), undefined, "no block");
});

/**
 * A place for pasted blocks: no frames, ids numbered.
 */
function place() {
  let count = 0;
  return { frameAt: () => null, newId: () => `b${++count}` };
}

Deno.test("paste: a lone video address is an embed only when asked", () => {
  const at = { x: 500, y: 500 };
  const asked = clipboardOperations({ text: VIDEO, embed: true, at }, place());
  const add = asked.operations[0];
  assert(add?.action === "add");
  assertEquals(add.block.kind, "linkCard");
  assertEquals([add.block.w, add.block.h], [322, 181.13]);
  assertEquals(add.block.style, { linkView: "embed" });
  assertEquals(add.block.href, VIDEO);
  // Centered on the point asked.
  assertEquals([add.block.x, add.block.y], [339, 409]);
  // As a card, the reference whiteboard's with room for the thumbnail at its top.
  const plain = clipboardOperations({ text: VIDEO, at }, place()).operations[0];
  assert(plain?.action === "add");
  assertEquals([plain.block.w, plain.block.h], [322, 484]);
  assertEquals(plain.block.style, undefined);
  const off = clipboardOperations({ text: VIDEO, embed: false, at }, place()).operations[0];
  assert(off?.action === "add");
  assertEquals(off.block.style, undefined);
});

Deno.test("hostile: embed on a paste that is no video address changes nothing", () => {
  const at = { x: 0, y: 0 };
  const pasted: [string, Record<string, unknown>][] = [
    ["https://example.com/plan", { text: "https://example.com/plan" }],
    ["https://youtube.com.example.net/watch?v=dQw4w9WgXcQ", {
      url: "https://youtube.com.example.net/watch?v=dQw4w9WgXcQ",
    }],
    ["http://www.youtube.com/watch?v=dQw4w9WgXcQ", {
      text: "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
    }],
    ["the address as text", { text: `see ${VIDEO}` }],
    ["as is", { text: VIDEO, asIs: true }],
  ];
  for (const [what, input] of pasted) {
    const plan = clipboardOperations({ ...input, embed: true, at }, place());
    for (const operation of plan.operations) {
      if (operation.action !== "add") continue;
      assert(operation.block.style?.linkView === undefined, `${what} is not an embed`);
    }
  }
});
