/**
 * @module
 * Tests of Select contents (#54): a frame's direct children only, never what its frames hold in
 * turn; several frames at once; blocks locked in place and blocks already selected left out; an
 * empty frame, a selection with no frame and nothing selected each say so and keep the selection;
 * and prototype words as ids.
 */
import { messageText } from "../src/boardMessage.ts";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { frameContents, NOTHING_INSIDE, selectContents } from "../src/frameContents.ts";

/**
 * A block with its defaults filled in.
 */
function block(id: string, kind: string, parent: string | null, locked = false): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked,
    lockedBy: null,
  };
}

/**
 * Frame outer holding a sticky, a note locked in place and frame inner, inner holding a sticky;
 * an empty frame; and a sticky on the board.
 */
const BOARD: readonly SceneBlock[] = [
  block("outer", "frame", null),
  block("s1", "sticky", "outer"),
  block("n1", "note", "outer", true),
  block("inner", "frame", "outer"),
  block("s2", "sticky", "inner"),
  block("empty", "frame", null),
  block("loose", "sticky", null),
];

/**
 * A block of the board by id.
 */
const byId = (id: string) => BOARD.find((each) => each.id === id);

/**
 * Runs Select contents on `selection`, answering what was selected and what was said.
 */
function run(selection: readonly string[]) {
  const said: string[] = [];
  let selected: readonly string[] = selection;
  selectContents({
    selection,
    blocks: () => BOARD,
    block: byId,
    select: (ids) => {
      selected = ids;
    },
    say: (message) => said.push(messageText(message)),
  });
  return { selected, said };
}

Deno.test("select contents: a frame's direct children only, never what its frames hold", () => {
  assertEquals(frameContents(["outer"], BOARD, byId), ["s1", "inner"]);
  assertEquals(frameContents(["inner"], BOARD, byId), ["s2"]);
  assertEquals(run(["outer"]), { selected: ["s1", "inner"], said: [] });
});

Deno.test("select contents: several frames at once, blocks already selected left out", () => {
  assertEquals(frameContents(["outer", "inner"], BOARD, byId), ["s1", "s2"]);
  assertEquals(frameContents(["inner", "loose"], BOARD, byId), ["s2"], "a sticky is no frame");
});

Deno.test("select contents: an empty frame, no frame or nothing selected say so and keep it", () => {
  for (const selection of [["empty"], ["loose"], [], ["gone"]]) {
    assertEquals(run(selection), { selected: selection, said: [NOTHING_INSIDE] }, `${selection}`);
  }
  // A frame holding only blocks locked in place has nothing that may be selected.
  const locked = [block("f", "frame", null), block("l", "sticky", "f", true)];
  assertEquals(frameContents(["f"], locked, (id) => locked.find((each) => each.id === id)), []);
});

Deno.test("select contents: blocks a frame hides are left out, as Select all leaves them", () => {
  assertEquals(frameContents(["outer"], BOARD, byId, (id) => id === "s1"), ["inner"]);
  const said: string[] = [];
  selectContents({
    selection: ["inner"],
    blocks: () => BOARD,
    block: byId,
    select: () => {},
    say: (message) => said.push(messageText(message)),
    concealed: () => true,
  });
  assertEquals(said, [NOTHING_INSIDE], "a frame hiding everything has nothing to select");
});

Deno.test("select contents: hostile: prototype words as ids are ids", () => {
  const blocks = PROTOTYPE_WORDS.flatMap((word) => [
    block(word, "frame", null),
    block(`${word}-child`, "sticky", word),
  ]);
  const find = (id: string) => blocks.find((each) => each.id === id);
  assertEquals(
    frameContents(PROTOTYPE_WORDS, blocks, find),
    PROTOTYPE_WORDS.map((word) => `${word}-child`),
  );
  assertEquals(Object.hasOwn(Object.prototype, "parent"), false);
});

Deno.test("select contents: a group's Select contents selects its members (#1794)", () => {
  const board: readonly SceneBlock[] = [
    block("g", "group", null),
    block("a", "sticky", "g"),
    block("b", "shape", "g"),
    block("locked", "sticky", "g", true),
    block("other", "sticky", null),
  ];
  const find = (id: string) => board.find((each) => each.id === id);
  assertEquals(frameContents(["g"], board, find), ["a", "b"]);
  // A sticky is no container: nothing to select inside it.
  assertEquals(frameContents(["a"], board, find), []);
});
