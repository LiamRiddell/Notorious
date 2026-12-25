/**
 * @module
 * The chat context's rules (agent chat step 5, section 8): the chips and the context a message
 * carries, from the same pass. Ordinary cases (the labels of section 8.2), boundaries (the cap, the
 * frame check's limit, the folding past three chips) and hostile input (prototype names, look-alike
 * characters, oversize lists, script-shaped names, blocks that vanish while pinned).
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { askContext, MAX_ASK_CONTEXT } from "@notorious/commands";
import {
  childrenOf,
  cleanIds,
  deriveContext,
  frameOf,
  isBlockId,
  kindCounts,
  MAX_FRAME_CHECK,
} from "../src/chatContext.ts";
import { type ContextState, INITIAL_CONTEXT } from "../src/chatContextState.ts";
import {
  block,
  board,
  BOARD_ID,
  derive,
  input,
  KNOWN,
  OTHER_BOARD_ID,
  stickies,
} from "./contextFixtures.ts";
import { assertFasterThan } from "#test-kit";

const pinnedState = (items: ContextState["pinned"]): ContextState => ({
  ...INITIAL_CONTEXT,
  pinned: items,
  next: items.length + 1,
});

Deno.test("with nothing selected the chips are the board, its project and the vault, in that order", () => {
  const { chips, send } = derive(board(stickies(412)));
  assertEquals(chips.map((chip) => chip.id), ["board", "project", "vault"]);
  assertEquals(chips[0]?.label, { tag: "boardCount", name: "Planning", count: 412 });
  assertEquals(chips[1]?.label, { tag: "name", name: "Trips" });
  assertEquals(send.board, BOARD_ID);
  assertEquals(send.ids, []);
  assertEquals(send.vault?.name, "My vault");
  assertEquals(send.project?.name, "Trips");
});

Deno.test("no board open: only the vault chip, and no board scope", () => {
  const { chips, send } = derive(null);
  assertEquals(chips.map((chip) => chip.id), ["vault"]);
  assertEquals(send.board, null);
  assertEquals(derive(null, INITIAL_CONTEXT).send.ids, []);
});

Deno.test("a selection is a live chip named by its kinds, most first", () => {
  const blocks = [
    block("a", "sticky"),
    block("b", "sticky"),
    block("c", "sticky"),
    block("n", "note"),
  ];
  const one = derive(board(blocks, ["a"])).chips[0];
  assertEquals(one?.label, { tag: "kinds", kinds: [["sticky", 1]] });
  assert(one?.live && !one.pinned);
  const three = derive(board(blocks, ["a", "b", "c"])).chips[0];
  assertEquals(three?.label, { tag: "kinds", kinds: [["sticky", 3]] });
  const two = derive(board(blocks, ["a", "n"])).chips[0];
  assertEquals(two?.label, { tag: "kinds", kinds: [["note", 1], ["sticky", 1]] });
});

Deno.test("a kind this build does not know counts as a block", () => {
  const blocks = [block("a", "hologram"), block("b", "sticky")];
  assertEquals(kindCounts(new Set(["a", "b"]), blocks, KNOWN), [["block", 1], ["sticky", 1]]);
  assertEquals(kindCounts(new Set(["a"]), [block("a", "constructor")], KNOWN), [["block", 1]]);
  assertEquals(kindCounts(new Set(["a"]), [block("a", "__proto__")], KNOWN), [["block", 1]]);
});

Deno.test("past the cap the chip says 'N of M blocks' and the context carries exactly those N ids", () => {
  const blocks = stickies(2_340);
  const selection = blocks.map((each) => each.id);
  const { chips, send } = derive(board(blocks, selection));
  const chip = chips[0];
  assertEquals(chip?.label, { tag: "capped", sent: 100, total: 2_340 });
  assertEquals(send.ids.length, MAX_ASK_CONTEXT);
  assertEquals(send.omitted, 2_240);
  assertEquals(
    send.ids,
    askContext(selection).ids,
    "the same first ids, in order, as the Ask rule",
  );
});

Deno.test("a selection of exactly the cap goes whole; one over is capped", () => {
  const blocks = stickies(101);
  const ids = blocks.map((each) => each.id);
  assertEquals(derive(board(blocks, ids.slice(0, 100))).chips[0]?.label.tag, "kinds");
  assertEquals(derive(board(blocks, ids)).chips[0]?.label, {
    tag: "capped",
    sent: 100,
    total: 101,
  });
});

Deno.test("an id repeated in the selection is one block", () => {
  const { chips, send } = derive(board(stickies(3), ["s0", "s0", "s1"]));
  assertEquals(send.ids, ["s0", "s1"]);
  assertEquals(chips[0]?.total, 2);
});

Deno.test("no chip names more blocks than are sent, for every mix of selection, pinned and frame", () => {
  const blocks = [
    block("f", "frame", 0, 0, 5_000, 500),
    ...stickies(150).map((each) => ({ ...each, y: 10 })),
  ];
  const everything = blocks.map((each) => each.id);
  const pinned = pinnedState([
    pin("pin-1", "selection", everything.slice(1, 90), "Planning", BOARD_ID),
    pin("pin-2", "block", ["s149"], "Planning", BOARD_ID),
  ]);
  for (const selection of [[], ["s1"], everything.slice(1, 60), everything]) {
    for (const state of [INITIAL_CONTEXT, pinned, { ...pinned, follow: false }]) {
      const { chips, send } = derive(board(blocks, selection), state);
      assert(send.ids.length <= MAX_ASK_CONTEXT);
      assertEquals(new Set(send.ids).size, send.ids.length, "each id once");
      for (const chip of chips) {
        assert(chip.sent <= chip.total, `${chip.id} sent ${chip.sent} of ${chip.total}`);
        assert(chip.sent <= send.ids.length || chip.pinned === false, chip.id);
        if (chip.sent < chip.total) assertEquals(chip.label.tag, "capped", chip.id);
      }
    }
  }
});

Deno.test("a frame that is the selection, or holds all of it, is a frame chip; two such frames are none", () => {
  const frame = block("f1", "frame", 0, 0, 1_000, 1_000);
  const other = block("f2", "frame", 2_000, 0, 500, 500);
  const inside = block("a", "sticky", 100, 100);
  const outside = block("z", "sticky", 3_000, 3_000);
  const open = board([frame, other, inside, outside], []);
  assertEquals(frameOf(open, ["f1"])?.id, "f1");
  assertEquals(frameOf(open, ["a"])?.id, "f1");
  assertEquals(frameOf(open, ["a", "z"]), null, "no frame holds both");
  assertEquals(frameOf(open, ["f1", "f2"]), null, "two frames are not one");
  assertEquals(frameOf(open, ["f1", "a"]), null, "a frame with something else is not a frame");
  const overlapping = board([frame, block("big", "frame", -10, -10, 2_000, 2_000), inside], []);
  assertEquals(
    frameOf(overlapping, ["a"]),
    null,
    "two frames hold it, so there is not exactly one",
  );
  assertEquals(childrenOf(open, frame), ["a"]);
});

Deno.test("a selection past the frame check's limit has no frame chip and never claims one", () => {
  const frame = block("f", "frame", 0, 0, 1_000_000, 1_000);
  const blocks = [frame, ...stickies(MAX_FRAME_CHECK + 5)];
  const ids = blocks.slice(1).map((each) => each.id);
  assertEquals(frameOf(board(blocks), ids), null);
  assertFalse(derive(board(blocks, ids)).chips.some((chip) => chip.kind === "frame"));
  assert(derive(board(blocks, ids.slice(0, 5))).chips.some((chip) => chip.kind === "frame"));
});

Deno.test("a frame chip sends the frame and its children, dedupes with the selection, and counts them", () => {
  const frame = block("f", "frame", 0, 0, 1_000, 1_000);
  const open = board([frame, block("a", "sticky", 10, 10), block("b", "sticky", 20, 20)], ["a"]);
  const { chips, send } = derive(open);
  assertEquals(chips.map((chip) => chip.id).slice(0, 2), ["selection", "frame"]);
  assertEquals(send.frame, "f");
  assertEquals(send.ids, ["a", "f", "b"]);
});

Deno.test("the row keeps the selection and the pins before the board, project and vault, and a pin stays where its chip was", () => {
  const blocks = stickies(6);
  const state = pinnedState([
    pin("pin-1", "block", ["s5"], "Planning", BOARD_ID),
    pin("pin-2", "selection", ["s0", "s1"], "Planning", BOARD_ID),
  ]);
  const order = derive(board(blocks, ["s3"]), state).chips.map((chip) => chip.id);
  assertEquals(order, ["pin-2", "selection", "pin-1", "board", "project", "vault"]);
  const alone = derive(
    board(blocks, ["s0", "s1"]),
    pinnedState([pin("pin-1", "selection", ["s0", "s1"], "Planning", BOARD_ID)]),
  );
  assertEquals(alone.chips.map((chip) => chip.id), ["pin-1", "board", "project", "vault"]);
});

Deno.test("a pinned selection keeps its blocks when the selection moves on, and reads 'on Planning' elsewhere", () => {
  const item = pin("pin-1", "selection", ["x1", "x2"], "Roadmap", OTHER_BOARD_ID, [["sticky", 2]]);
  const state = pinnedState([item]);
  const { chips, send } = derive(board(stickies(3), ["s0"]), state);
  const pinned = chips.find((chip) => chip.id === "pin-1");
  assertEquals(pinned?.label, { tag: "kinds", kinds: [["sticky", 2]], board: "Roadmap" });
  assertEquals(send.others, [{ board: OTHER_BOARD_ID, ids: ["x1", "x2"] }]);
  assertFalse(
    send.ids.includes("x1"),
    "another board's blocks are asked for, not sent as this board's",
  );
});

Deno.test("a pinned block deleted by someone reads as removed and sends nothing of it; all gone is a warning", () => {
  const blocks = stickies(3);
  const some = pinnedState([pin("pin-1", "selection", ["s0", "s1", "gone"], "Planning", BOARD_ID)]);
  const partial = derive(board(blocks), some);
  const chip = partial.chips.find((each) => each.id === "pin-1");
  assertEquals(chip?.label, { tag: "someRemoved", kinds: [["sticky", 2]], count: 1 });
  assertEquals(partial.send.ids, ["s0", "s1"]);
  const none = pinnedState([pin("pin-1", "selection", ["gone1", "gone2"], "Planning", BOARD_ID)]);
  const empty = derive(board(blocks), none);
  const warning = empty.chips.find((each) => each.id === "pin-1");
  assertEquals(warning?.label, { tag: "allRemoved" });
  assert(warning?.warning);
  assertEquals(empty.send.ids, []);
});

Deno.test("a pinned board that was deleted, and a pin from another vault, send nothing and say why", () => {
  const gone = pinnedState([{
    ...pin("pin-1", "board", [], "Old", "01JB8Q0000000000000000GONE"),
    kind: "board",
  }]);
  const removed = derive(board([]), gone).chips.find((chip) => chip.id === "pin-1");
  assertEquals(removed?.label, { tag: "removedBoard" });
  assert(removed?.warning);
  const foreign = pinnedState([{
    ...pin("pin-1", "selection", ["s0"], "Planning", BOARD_ID),
    vault: "OTHER",
  }]);
  const result = derive(board(stickies(2)), foreign);
  const chip = result.chips.find((each) => each.id === "pin-1");
  assertEquals(chip?.label, { tag: "otherVault" });
  assert(chip?.warning);
  assertEquals(result.send.ids, []);
  assertEquals(result.send.others, []);
});

Deno.test("removing the live chips takes their pieces out of the context", () => {
  const open = board(stickies(2), ["s0"]);
  const state: ContextState = {
    ...INITIAL_CONTEXT,
    follow: false,
    hidden: ["board", "project", "vault"],
  };
  const { chips, send } = derive(open, state);
  assertEquals(chips, []);
  assertEquals(send.board, null);
  assertEquals(send.vault, null);
  assertEquals(send.project, null);
  assertEquals(send.ids, []);
});

Deno.test("a board chip is not needed for the scope when blocks of the board go", () => {
  const state: ContextState = { ...INITIAL_CONTEXT, hidden: ["board"] };
  assertEquals(derive(board(stickies(2), ["s0"]), state).send.board, BOARD_ID);
  assertEquals(derive(board(stickies(2), []), state).send.board, null);
});

Deno.test("the chips are the same for the same input, and the send context is a snapshot a later selection cannot change", () => {
  const open = board(stickies(4), ["s0", "s1"]);
  const before = derive(open);
  const after = derive(board(stickies(4), ["s3"]));
  assertEquals(before.send.ids, ["s0", "s1"]);
  assertEquals(after.send.ids, ["s3"]);
  assert(Object.isFrozen(before.send.ids), "a sent context is frozen");
  assertEquals(derive(open), before);
});

Deno.test("hostile ids: prototype names, look-alikes, oversize and non-strings are dropped by name", () => {
  // Every kind of hostile id in one list: only the last one is a block id, and the count of different
  // values is the whole list less its repeats.
  const hostile = [
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
    "ѕ1",
    "s\u200b1",
    "a".repeat(65),
    "",
    "a b",
    "../../etc",
    "<script>",
    3,
    null,
    undefined,
    { id: "s1" },
    "s1",
  ];
  for (const id of hostile.slice(0, -1)) assertFalse(isBlockId(id), String(id));
  assert(isBlockId("s1"));
  assertEquals(cleanIds(hostile), {
    ids: ["s1"],
    dropped: hostile.length - 1,
    distinct: new Set(hostile).size,
  });
  const result = derive(board(stickies(2), ["__proto__", "constructor", "s0", "ѕ1"]));
  assertEquals(result.send.ids, ["s0"]);
});

Deno.test("oversize input is bounded: a million ids make one hundred and no more work than the cap", () => {
  const selection = Array.from({ length: 1_000_000 }, (_, at) => `b${at}`);
  const started = performance.now();
  const result = derive(board([], selection));
  assertEquals(result.send.ids.length, MAX_ASK_CONTEXT);
  assertEquals(result.chips[0]?.label, { tag: "capped", sent: 100, total: 1_000_000 });
  assertFasterThan(performance.now() - started, 2_000, "the time limit");
});

Deno.test("names from the vault are kept as typed: look-alikes, markup and long names are data, never interpreted", () => {
  const names = [
    "Plаnning",
    "<img src=x onerror=alert(1)>",
    "x".repeat(10_000),
    "\u202eevil",
    "a\nb",
  ];
  for (const name of names) {
    const open = { ...board(stickies(1)), name, project: { id: "1@1", name } };
    const result = deriveContext(
      { ...input(open), vault: { id: "v", name } },
      INITIAL_CONTEXT,
      KNOWN,
    );
    assertEquals(result.chips.find((chip) => chip.id === "project")?.label, { tag: "name", name });
    assertEquals(result.send.vault?.name, name);
  }
});

Deno.test("a selection on a board with no host blocks (a board still loading) is capped from ids alone", () => {
  const result = derive(board([], ["a", "b"]));
  assertEquals(result.send.ids, ["a", "b"]);
  assertEquals(result.chips[0]?.label, { tag: "kinds", kinds: [] });
});

Deno.test("settling 10,000 selected blocks takes under 2 ms (chat.context.settle)", () => {
  const blocks = stickies(10_000);
  const selection = blocks.map((each) => each.id);
  const open = board(blocks, selection);
  const times: number[] = [];
  // One settle takes half a millisecond. Of 60 only the two slowest may miss, which one other program
  // on the computer is enough to break. 600 say what the 95th percentile really is.
  for (let round = 0; round < 600; round++) {
    const started = performance.now();
    const result = derive(open);
    times.push(performance.now() - started);
    assertEquals(result.chips[0]?.label, { tag: "capped", sent: 100, total: 10_000 });
  }
  const sorted = times.sort((one, other) => one - other);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? Infinity;
  assertFasterThan(p95, 2, `95th percentile ${p95.toFixed(3)} ms`);
});

/**
 * A pinned item for the tests.
 */
function pin(
  id: string,
  kind: ContextState["pinned"][number]["kind"],
  ids: readonly string[],
  name: string,
  boardId: string,
  kinds: ContextState["pinned"][number]["kinds"] = [["sticky", ids.length]],
): ContextState["pinned"][number] {
  return {
    id,
    kind,
    vault: "01JB8Q00000000000000000VLT",
    board: boardId,
    name,
    ids,
    total: ids.length,
    kinds,
  };
}

Deno.test("cleanIds counts the different values it saw, valid or not, past the limit as well", () => {
  const ids = [...Array.from({ length: 250 }, (_, at) => `b${at}`), "b3", "b3", "", "<x>", "<x>"];
  const clean = cleanIds(ids, 100);
  assertEquals(clean.ids.length, 100);
  assertEquals(clean.ids[0], "b0");
  // 250 different ids, the empty text and "<x>": the repeats count once, the invalid ones count too.
  assertEquals(clean.distinct, 252);
  assertEquals(clean.dropped, ids.length - 100);
  // A valid id past the limit is not kept and an invalid one before it is skipped, as ever.
  assertEquals(cleanIds(["<x>", "a", "a", "b"], 1), { ids: ["a"], dropped: 3, distinct: 3 });
  assertEquals(cleanIds([], 5), { ids: [], dropped: 0, distinct: 0 });
});

Deno.test("cleanIds never checks the pattern on ids past the cap, and the cap is exact at 100 and 101", () => {
  const valid = Array.from({ length: 100 }, (_, at) => `b${at}`);
  const tail = Array.from({ length: 5_000 }, (_, at) => at % 2 === 0 ? `<${at}>` : `t${at}`);
  const original = RegExp.prototype.test;
  let checks = 0;
  RegExp.prototype.test = function (this: RegExp, text: string): boolean {
    checks += 1;
    return original.call(this, text);
  };
  try {
    const clean = cleanIds([...valid, ...tail]);
    // One check for each of the hundred kept ids and none for the five thousand after them.
    assertEquals(checks, 100);
    assertEquals(clean.ids, valid);
    assertEquals(clean.dropped, tail.length);
    assertEquals(clean.distinct, 100 + tail.length);
  } finally {
    RegExp.prototype.test = original;
  }
  // Exactly the cap keeps every id and drops none; one more drops exactly one.
  const exact = cleanIds(valid);
  assertEquals([exact.ids.length, exact.dropped, exact.distinct], [100, 0, 100]);
  const over = cleanIds([...valid, "b100"]);
  assertEquals([over.ids.length, over.dropped, over.distinct], [100, 1, 101]);
});
