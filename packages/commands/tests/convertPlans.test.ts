/**
 * @module
 * The plan of `board.block.convert` (#173, ADR-0225): the edits that make a block fit its new kind
 * before the `convert` edit and size it after; the list markers written out for a kind with no
 * lists; the refusals by name (a block that is not there, a frame or a shape, text past a limit);
 * and hostile inputs (prototype words, look-alike kinds, too many ids, far-off line numbers).
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { Block } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "../module.ts";
import {
  convertEdits,
  listLinePrefixes,
  MAX_CONVERT_EDITS,
  MAX_CONVERTED_BLOCKS,
  planConvert,
} from "../src/convertPlans.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const registry = createRegistry();

/**
 * A block of `kind` at (100, 100), 200 by 100, with the fields given.
 */
function block(kind: Block["kind"], fields: Partial<Block> = {}): Block {
  return {
    id: "b",
    kind,
    x: 100,
    y: 100,
    w: 200,
    h: 100,
    title: "",
    text: "",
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
 * The actions of a plan, in order.
 */
function actions(edits: readonly BoardOperation[]): string[] {
  return edits.map((edit) => edit.action);
}

Deno.test("list line prefixes: bullets, numbers that count up at their level, and plain lines restart", () => {
  const prefixes = listLinePrefixes([
    { line: 0, list: "ordered" },
    { line: 1, list: "ordered" },
    { line: 2, list: "ordered", indent: 1 },
    { line: 3, list: "ordered", indent: 1 },
    { line: 4, list: "ordered" },
    // Line 5 is plain, so line 6 starts again at 1.
    { line: 6, list: "ordered" },
    { line: 7, list: "bullet" },
  ]);
  assertEquals([...prefixes.entries()], [
    [0, "1. "],
    [1, "2. "],
    [2, "   1. "],
    [3, "   2. "],
    [4, "3. "],
    [6, "1. "],
    [7, "- "],
  ]);
});

Deno.test("list line prefixes: none for no lists, one line twice once, any order", () => {
  assertEquals(listLinePrefixes([]).size, 0);
  const prefixes = listLinePrefixes([
    { line: 3, list: "bullet" },
    { line: 3, list: "ordered" },
    { line: 2, list: "bullet", indent: 4 },
  ]);
  assertEquals(prefixes.get(2), `${" ".repeat(12)}- `);
  assertEquals(prefixes.get(3), "- ");
});

Deno.test("list line prefixes: a far-off line number and a wild indent cost nothing", () => {
  const started = performance.now();
  const prefixes = listLinePrefixes([
    { line: Number.MAX_SAFE_INTEGER, list: "ordered", indent: 1_000_000_000 },
    { line: 0, list: "ordered", indent: -5 },
  ]);
  assertFasterThan(performance.now() - started, 100, "the time limit");
  assertEquals(prefixes.get(0), "1. ");
  assertEquals(prefixes.get(Number.MAX_SAFE_INTEGER), `${" ".repeat(12)}1. `);
});

Deno.test("convert edits: a sticky to a text block converts, then resets the width and sizes about the middle", () => {
  const edits = convertEdits(block("sticky", { text: "hello", w: 200, h: 200 }), "textBlock");
  assertEquals(edits, [
    { action: "convert", id: "b", kind: "textBlock" },
    { action: "style", id: "b", style: { widthMode: null } },
    { action: "move", id: "b", x: 110, y: 179 },
    { action: "resize", id: "b", w: 180, h: 42 },
  ]);
});

Deno.test("convert edits: a text block to a sticky resets the shape and takes the sticky's size", () => {
  const edits = convertEdits(block("textBlock", { text: "hi", w: 180, h: 42 }), "sticky");
  assertEquals(edits, [
    { action: "convert", id: "b", kind: "sticky" },
    { action: "style", id: "b", style: { stickyShape: null } },
    { action: "move", id: "b", x: 90, y: 21 },
    { action: "resize", id: "b", w: 200, h: 200 },
  ]);
});

Deno.test("convert edits: a title becomes a bold first line after the convert, and is cleared before it", () => {
  const edits = convertEdits(block("note", { title: "Plan", text: "one" }), "textBlock");
  assertEquals(actions(edits).slice(0, 3), ["title", "convert", "insert"]);
  assertEquals(edits[0], { action: "title", id: "b", title: "" });
  assertEquals(edits[2], {
    action: "insert",
    id: "b",
    at: 0,
    text: "Plan\n",
    marks: [{ from: 0, to: 4, mark: "bold" }],
  });
  // A title with no text under it becomes the text, with no line break after it.
  const alone = convertEdits(block("sticky", { title: "Only" }), "textBlock");
  assertEquals(alone.find((edit) => edit.action === "insert"), {
    action: "insert",
    id: "b",
    at: 0,
    text: "Only",
    marks: [{ from: 0, to: 4, mark: "bold" }],
  });
  // Between a sticky and a note the title stays where it is.
  assertEquals(
    actions(convertEdits(block("sticky", { title: "T" }), "note")).includes("title"),
    false,
  );
});

Deno.test("convert edits: marks the new kind does not take come off, the ones it takes stay", () => {
  const marks = [
    { from: 0, to: 2, mark: "bold" as const },
    { from: 2, to: 4, mark: "highlight" as const, value: "#ffee00" },
  ];
  const toSticky = convertEdits(block("textBlock", { text: "abcd", marks }), "sticky");
  assertEquals(toSticky.filter((edit) => edit.action === "mark"), [
    { action: "mark", id: "b", from: 2, to: 4, mark: "highlight", value: null },
  ]);
  const toNote = convertEdits(block("textBlock", { text: "abcd", marks }), "note");
  assertEquals(toNote.filter((edit) => edit.action === "mark").length, 2);
  const toText = convertEdits(
    block("sticky", { text: "abcd", marks: [{ from: 0, to: 2, mark: "bold" }] }),
    "textBlock",
  );
  assertEquals(toText.some((edit) => edit.action === "mark"), false);
});

Deno.test("convert edits: list lines become marker text, last line first, with the list format removed", () => {
  const edits = convertEdits(
    block("textBlock", {
      text: "ab\ncd\nef",
      lines: [{ line: 0, list: "bullet" }, { line: 2, list: "ordered" }],
    }),
    "note",
  );
  const text = edits.filter((edit) => edit.action === "insert" || edit.action === "list");
  assertEquals(text, [
    { action: "list", id: "b", from: 6, to: 6, list: null },
    { action: "insert", id: "b", at: 6, text: "1. ", marks: [] },
    { action: "list", id: "b", from: 0, to: 0, list: null },
    { action: "insert", id: "b", at: 0, text: "- ", marks: [] },
  ]);
  // A text block keeps its lists when it stays a text block's rules: sticky to text adds none.
  assertEquals(
    convertEdits(block("note", { text: "- a" }), "textBlock").some((edit) =>
      edit.action === "list"
    ),
    false,
  );
});

Deno.test("convert edits: a fold, a turn and tags the new kind cannot carry are taken off first", () => {
  const edits = convertEdits(
    block("textBlock", { collapsed: true, rotation: 45, tags: ["a", "b"] }),
    "sticky",
  );
  // A sticky takes tags but neither folds (ADR-0189, #1507) nor turns, so both are taken off.
  assertEquals(actions(edits).slice(0, 3), ["collapse", "rotate", "convert"]);
  // A note folds, so a folded block stays folded when it becomes one.
  assertEquals(
    convertEdits(block("textBlock", { collapsed: true }), "note").some((edit) =>
      edit.action === "collapse"
    ),
    false,
  );
  const note = convertEdits(block("sticky", { collapsed: false, tags: ["a", "b"] }), "note");
  assertEquals(note.filter((edit) => edit.action === "blockTag"), [
    { action: "blockTag", id: "b", tag: "a", on: false },
    { action: "blockTag", id: "b", tag: "b", on: false },
  ]);
  const text = convertEdits(block("note", { collapsed: true }), "textBlock");
  assertEquals(text[0], { action: "collapse", id: "b", collapsed: false });
});

Deno.test("convert edits: text that would pass the new kind's limit is refused with too_large", () => {
  const long = block("note", { title: "t".repeat(10), text: "x".repeat(999_995) });
  const refused = assertThrows(() => convertEdits(long, "textBlock"), CommandError);
  assertEquals(refused.reason, "too_large");
  assertEquals(convertEdits(long, "sticky").length > 0, true);
});

/**
 * A board with a sticky s, a text block t, a note n and a frame f.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "hello" });
  made.addBlock({ id: "t", kind: "textBlock", x: 400, y: 0, w: 180, h: 42, text: "heading" });
  made.addBlock({ id: "n", kind: "note", x: 800, y: 0, w: 320, h: 180, text: "body" });
  made.addBlock({ id: "f", kind: "frame", x: 0, y: 900, w: 500, h: 500 });
  made.commit();
  return made;
}

Deno.test("plan convert: blocks already of the kind are left out, so nothing changes", () => {
  const made = board();
  assertEquals(planConvert(made, ["s"], "sticky"), []);
  const plan = planConvert(made, ["s", "t", "n"], "note");
  assertEquals(plan.filter((edit) => edit.action === "convert").length, 2);
  assertEquals(plan.some((edit) => "id" in edit && edit.id === "n"), false);
});

Deno.test("plan convert: a block that is not there, a frame and a mix with one are refused whole", () => {
  const made = board();
  assertEquals(
    assertThrows(() => planConvert(made, ["s", "gone"], "note"), CommandError).reason,
    "missing",
  );
  const frame = assertThrows(() => planConvert(made, ["s", "f"], "note"), CommandError);
  assertEquals(frame.reason, "bad_block");
  assert(frame.message.includes("a frame"), frame.message);
});

Deno.test("plan convert: more edits than the limit are refused with too_large, before they are planned", () => {
  const made = Board.create();
  const count = MAX_CONVERT_EDITS / 2 + 1;
  made.addBlock({
    id: "big",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    text: Array.from({ length: count }, () => "x").join("\n"),
    lines: Array.from({ length: count }, (_, line) => ({ line, list: "bullet" as const })),
  });
  made.commit();
  const started = performance.now();
  assertEquals(
    assertThrows(() => planConvert(made, ["big"], "note"), CommandError).reason,
    "too_large",
  );
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
  // As a sticky's neighbor, a text block keeps its lists, so nothing needs planning for one.
  assertEquals(planConvert(made, ["big"], "textBlock"), []);
});

Deno.test("board.block.convert: registered with its input read and planned through the registry", () => {
  const command = registry.edit("board.block.convert");
  if (command === undefined) throw new Error("no board.block.convert");
  const input = command.input.read({ ids: ["s", "n"], kind: "textBlock" }, "input");
  const plan = command.plan(input, board(), { board: BOARD });
  assertEquals(plan.filter((edit) => edit.action === "convert").length, 2);
});

Deno.test("hostile: look-alike kinds, prototype words and wrong ids are refused by schema", async () => {
  const command = registry.edit("board.block.convert");
  if (command === undefined) throw new Error("no board.block.convert");
  await expectPrototypeUntouched(() => {
    const kinds = [...PROTOTYPE_WORDS, "Note", "note ", "no​te", "nоte", "frame", "shape", ""];
    for (const kind of kinds) {
      assertThrows(() => command.input.read({ ids: ["s"], kind }, "input"), InputError);
    }
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(
        () => command.input.read({ ids: [word, word], kind: "note" }, "input"),
        InputError,
      );
    }
  });
  const many = Array.from({ length: MAX_CONVERTED_BLOCKS + 1 }, (_, index) => `s${index}`);
  assertThrows(() => command.input.read({ ids: many, kind: "note" }, "input"), InputError);
  assertThrows(() => command.input.read({ ids: [], kind: "note" }, "input"), InputError);
  assertThrows(() => command.input.read({ ids: ["s"] }, "input"), InputError);
  assertThrows(() => command.input.read({ kind: "note" }, "input"), InputError);
});

Deno.test("convertPlans: the default text limit is the model's MAX_TEXT", async () => {
  const { MAX_TEXT } = await import("@notorious/model");
  const { DEFAULT_TEXT_LIMIT } = await import("../src/convertPlans.ts");
  assertEquals(DEFAULT_TEXT_LIMIT, MAX_TEXT);
});
