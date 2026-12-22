/**
 * @module
 * The stamp (#1310, ADR-0330) in the model: a small square kind with no text that never turns,
 * one of a fixed set of stamps held in its style; a name this build does not know reads as the
 * default and is never rewritten; who placed it is its `created` stamp. Exports: JSON Canvas a
 * text node of its emoji that Notorious reads back, Markdown a "Stamps" file of its emoji and
 * words with who placed it, CSV a row. Hostile: an unknown stamp name, a look-alike name, an
 * emoji given as a name, prototype words, a script-shaped placer name, a turn, text. The stamp's
 * definition is the stamps plugin's (ADR-0368), joined here as the app joins it in every process.
 */
import "../modelJoin.ts";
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
} from "@notorious/model";
import { plainFragmentSource } from "@notorious/model/fragment";
import { blockDefinition, STAMPS } from "@notorious/model/blocks";
import {
  DEFAULT_STAMP,
  isStamp,
  STAMP,
  STAMP_FACES,
  STAMP_SIZE,
  stampFace,
  stampMarkdown,
  stampMarkShare,
  stampOf,
  STAMPS_SECTION,
} from "@notorious/plugin-stamps/model";

/**
 * The emoji of a thumbs up and of a heart, built from their code points.
 */
const THUMBS_UP = String.fromCodePoint(0x1f44d);
const HEART = String.fromCodePoint(0x2764, 0xfe0f);

/**
 * A board with a thumbs up placed by Ana and a heart placed by an agent.
 */
function stampBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "stamp", x: 0, y: 0, w: 48, h: 48 });
  board.stampChange("a", { kind: "person", name: "Ana" }, 1_760_000_000_000, true);
  board.addBlock({ id: "b", kind: "stamp", x: 60, y: 0, w: 48, h: 48, style: { stamp: "heart" } });
  board.stampChange("b", { kind: "agent", name: "Scout" }, 1_760_000_000_000, true);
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

Deno.test("stamp: a small square kind with no text that never turns", () => {
  assertEquals(blockDefinition("stamp"), STAMP);
  assertEquals(STAMP.fields.stamp, true);
  assertEquals([STAMP.fields.title, STAMP.fields.body, STAMP.fields.collapsible], [
    "none",
    false,
    false,
  ]);
  assertEquals(STAMP.noun, { bare: "stamp", indefinite: "a stamp", plural: "stamps" });
  assertEquals(STAMP.defaultSize, { w: 48, h: 48 });
  assertEquals(STAMP_SIZE, STAMP.defaultSize);
  assertEquals([STAMP.resize, STAMP.layer, STAMP.rotatable, STAMP.flips], [
    "keep-ratio",
    "card",
    false,
    false,
  ]);
  assertEquals(STAMP.solve, false);
  assertEquals(STAMP.originalSize({ w: 200, h: 200, style: {} }), { w: 48, h: 48 });
  assertEquals(Object.keys(STAMP.style), ["stamp"]);
  assertEquals(STAMP.style.stamp?.default, DEFAULT_STAMP);
});

Deno.test("stamp: every stamp has a face, its emoji and a tone, and a share of its disc", () => {
  assertEquals(STAMPS.length, 18);
  for (const name of STAMPS) {
    const face = STAMP_FACES[name];
    assert(face.emoji.length > 0 && face.emoji.isWellFormed(), name);
    assert(/^#[0-9a-f]{6}$/.test(face.tone), name);
    assert(face.words.length > 0, name);
    assertEquals(stampFace(name), face);
    const share = stampMarkShare(face);
    assert(share > 0 && share < 1, name);
  }
  assertEquals(STAMP_FACES.thumbs_up.emoji, THUMBS_UP);
  assertEquals(STAMP_FACES.heart.emoji, HEART);
  assertEquals([STAMP_FACES.plus_one.mark, STAMP_FACES.plus_one.drawn], ["+1", "label"]);
  assertEquals(STAMP_FACES.number_7.mark, "7");
  assertEquals(STAMP_FACES.number_7.emoji, String.fromCodePoint(0x37, 0xfe0f, 0x20e3));
  // Two figures take a smaller share of the disc than one, and an emoji a larger one.
  assert(stampMarkShare(STAMP_FACES.plus_one) < stampMarkShare(STAMP_FACES.number_1));
  assert(stampMarkShare(STAMP_FACES.number_1) < stampMarkShare(STAMP_FACES.heart));
});

Deno.test("hostile: only a stamp's own name is a stamp, never an emoji or a look-alike", () => {
  assert(isStamp("heart"));
  // A Cyrillic e in heart, an emoji given as a name, a name in capitals, and prototype words.
  const lookAlike = `h${String.fromCodePoint(0x435)}art`;
  for (const name of [lookAlike, HEART, THUMBS_UP, "HEART", "heart ", "", 5, null, undefined]) {
    assert(!isStamp(name), String(name));
    assertEquals(stampFace(name), STAMP_FACES[DEFAULT_STAMP]);
  }
  for (const word of PROTOTYPE_WORDS) {
    assert(!isStamp(word), word);
    assertEquals(stampFace(word), STAMP_FACES[DEFAULT_STAMP]);
  }
});

Deno.test("stamp: a stored name this build does not know reads as the default", () => {
  assertEquals(stampOf({ style: {} }), "thumbs_up");
  assertEquals(stampOf({ style: { stamp: "star" } }), "star");
  const board = Board.create();
  board.addBlock({ id: "s", kind: "stamp", x: 0, y: 0, w: 48, h: 48, style: { stamp: "star" } });
  assertEquals(stampOf(board.block("s") ?? { style: {} }), "star");
});

Deno.test("hostile: the board refuses an unknown stamp, another field and a turn", () => {
  const board = Board.create();
  const stamp = { id: "s", kind: "stamp" as const, x: 0, y: 0, w: 48, h: 48 };
  for (const name of ["unicorn", `h${String.fromCodePoint(0x435)}art`, HEART, "__proto__"]) {
    const error = assertThrows(
      () => board.addBlock({ ...stamp, style: JSON.parse(`{"stamp": ${JSON.stringify(name)}}`) }),
      BoardError,
    );
    assert(["bad_style", "bad_block"].includes(error.problem), error.problem);
  }
  assertEquals(board.block("s"), undefined);
  board.addBlock(stamp);
  assertThrows(() => board.setStyle("s", { stamp: null, fill: "red" }), BoardError, "fill");
  assertEquals(stampOf(board.block("s") ?? { style: {} }), "thumbs_up");
  assertThrows(() => board.rotateBlock("s", 30), BoardError);
  // Text and a name sent for a stamp are refused by the collaboration server, by the definition.
  board.setStyle("s", { stamp: "check" });
  assertEquals(stampOf(board.block("s") ?? { style: {} }), "check");
});

Deno.test("stamp: JSON Canvas writes a text node of its emoji, read back as the stamp", () => {
  const file = JSON.parse(boardToJsonCanvas(exportOf(stampBoard())));
  const heart = file.nodes.find((each: { id: string }) => each.id === "b");
  assertEquals([heart.type, heart.text, heart.color], ["text", HEART, STAMP_FACES.heart.tone]);
  assertEquals(heart.notorious, { kind: "stamp", style: { stamp: "heart" } });
  const thumbs = file.nodes.find((each: { id: string }) => each.id === "a");
  assertEquals(thumbs.text, THUMBS_UP);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const stamps = imported.blocks.filter((block) => block.kind === "stamp");
  assertEquals(stamps.map((block) => [block.style?.stamp, block.w, block.h, block.text]), [
    ["thumbs_up", 48, 48, ""],
    ["heart", 48, 48, ""],
  ]);
});

Deno.test("hostile: a JSON Canvas stamp of a name no build knows comes in as the default", () => {
  // Two nodes Notorious could have written, one a name no build knows and one a prototype word.
  const place = { x: 0, y: 0, width: 48, height: 48 };
  const file = {
    nodes: [
      {
        ...place,
        id: "u",
        type: "text",
        text: "x",
        notorious: { kind: "stamp", style: { stamp: "unicorn" } },
      },
      {
        ...place,
        id: "p",
        type: "text",
        text: "x",
        notorious: { kind: "stamp", style: { stamp: "__proto__" } },
      },
    ],
  };
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(
    imported.blocks.map((block) => [block.kind, stampOf({ style: block.style ?? {} })]),
    [
      ["stamp", "thumbs_up"],
      ["stamp", "thumbs_up"],
    ],
  );
});

Deno.test("stamp: Markdown writes a Stamps file and CSV a row each, with who placed it", () => {
  const files = boardToMarkdown(exportOf(stampBoard()));
  const stamps = files.find((written) => written.text.includes(`# ${STAMPS_SECTION}`));
  assert(stamps !== undefined);
  assert(stamps.text.includes(`- ${THUMBS_UP} Thumbs up (by Ana)`), stamps.text);
  assert(stamps.text.includes(`- ${HEART} Heart (by Agent: Scout)`), stamps.text);
  const csv = boardToCsv(exportOf(stampBoard())).map((written) => written.text).join("\n");
  assert(csv.includes('"stamp","emoji","placed_by"'), csv);
  assert(csv.includes(`"heart","${HEART}","Agent: Scout"`), csv);
});

Deno.test("hostile: a placer's name is written as plain text, and a stamp with none says nothing", () => {
  const created = { kind: "person" as const, name: "<b>[x](javascript:1)</b>", at: 1 };
  assertEquals(
    stampMarkdown({ style: { stamp: "star" }, created }),
    `- ${STAMP_FACES.star.emoji} Star (by \\<b\\>\\[x\\](javascript:1)\\</b\\>)`,
  );
  assertEquals(stampMarkdown({ style: {} }), `- ${THUMBS_UP} Thumbs up`);
});

Deno.test("stamp: copies carry the stamp from fragment 28", () => {
  // Fragment 28 brought stamps; later versions (29, tables) carry them the same way.
  const board = stampBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["b"], null);
  assert(made.ok);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals([read.fragment.blocks[0]?.kind, read.fragment.blocks[0]?.style?.stamp], [
    "stamp",
    "heart",
  ]);
  // A copy whose stamp is no name this build knows is refused by name, not pasted half.
  const hostile = JSON.parse(JSON.stringify(made.fragment));
  hostile.blocks[0].style.stamp = "unicorn";
  assert(!readFragment(hostile).ok);
});
