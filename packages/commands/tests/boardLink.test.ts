/**
 * @module
 * The board link's commands (ADR-0072, #416): `board.block.add` with a target, the new
 * `board.link.retarget` and its undo, `board.block.read` answering each card with its target
 * resolved against the vault, and the refusals by name: `bad_block` naming the field, `self_link`
 * for the board the card is on, and the boards each command names for the vault to check.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, scopedVaultBoards, vaultBoardsOf } from "@notorious/model";
import type { BlocksMessage } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import {
  CommandError,
  createRegistry,
  type EditCommand,
  InputError,
  inputRefusalCode,
  inverseOf,
  readAnswer,
  UNKNOWN_PLACE,
} from "../module.ts";

const HOME = "01JB8Q00000000000000000HME";
const BUDGET = "01JB8Q00000000000000000BGT";
const FLIGHTS = "01JB8Q00000000000000000FTS";
const GONE = "01JB8Q00000000000000000GNE";

/**
 * The place every plan here is made on: the Home board.
 */
const AT_HOME = Object.freeze({ board: HOME });

const registry = createRegistry();

/**
 * A registered edit command, or a failed test.
 */
function editCommand(name: string): EditCommand {
  const command = registry.edit(name);
  if (command === undefined) throw new Error(`${name} is not registered`);
  return command;
}

const ADD = editCommand("board.block.add");
const RETARGET = editCommand("board.link.retarget");

/**
 * The edits `command` plans for `input` on `board` at Home, its input read first.
 */
function plan(command: EditCommand, input: unknown, board: Board = Board.create()) {
  return command.plan(command.input.read(input, "arguments"), board, AT_HOME);
}

/**
 * A board link block at the origin pointing at `target`, as the add command takes it.
 */
function link(target?: string): Record<string, unknown> {
  return {
    id: "l1",
    kind: "boardLink",
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    ...(target === undefined ? {} : { target }),
  };
}

/**
 * The refusal a plan throws, as code and message.
 */
function refusal(run: () => unknown): [string, string] {
  const error = assertThrows(run, CommandError);
  return [error.reason, error.message];
}

Deno.test("board link commands: add plans a card with its target, and names the board", () => {
  assertEquals<unknown>(plan(ADD, { block: link(BUDGET) }), [{
    action: "add",
    block: link(BUDGET),
  }]);
  const input = ADD.input.read({ block: link(BUDGET) }, "arguments");
  assertEquals(ADD.boardsNamed?.(input), [BUDGET]);
  const note = ADD.input.read({ block: { ...link(), kind: "note" } }, "arguments");
  assertEquals(ADD.boardsNamed?.(note), []);
});

Deno.test("board link commands: add refuses a card with no target, its own board, or a note's", () => {
  assertEquals(refusal(() => plan(ADD, { block: link() })), [
    "bad_block",
    "block.target: a board link needs the board it links to",
  ]);
  assertEquals(refusal(() => plan(ADD, { block: link(HOME) })), [
    "self_link",
    "block.target: a board link cannot point at its own board",
  ]);
  assertEquals(refusal(() => plan(ADD, { block: { ...link(BUDGET), kind: "note" } })), [
    "bad_block",
    "block.target: a note links to no board",
  ]);
  // Where the board is not known the card is added; the vault's check is the front door's.
  const input = ADD.input.read({ block: link(HOME) }, "arguments");
  assertEquals(ADD.plan(input, Board.create(), UNKNOWN_PLACE).length, 1);
});

Deno.test("board link commands: a target that is no id is refused by its path", async () => {
  // Prototype words, the wrong length, lower case and look-alike or hidden characters.
  const targets = [
    ...PROTOTYPE_WORDS,
    "",
    BUDGET.slice(2),
    `${BUDGET}Z`,
    BUDGET.toLowerCase(),
    "01JB8Q00000000000000000ВGT",
    "01JB8Q0000000000000000‮BGT",
  ];
  await expectPrototypeUntouched(() => {
    for (const target of targets) {
      const added = assertThrows(
        () => ADD.input.read({ block: link(target) }, "arguments"),
        InputError,
      );
      assertEquals(added.path, "arguments.block.target", JSON.stringify(target));
      assertEquals(inputRefusalCode(added.path), "bad_block");
      const moved = assertThrows(
        () => RETARGET.input.read({ block: "l1", target }, "arguments"),
        InputError,
      );
      assertEquals(moved.path, "arguments.target", JSON.stringify(target));
      assertEquals(inputRefusalCode(moved.path), "bad_block");
    }
  });
  assertEquals(inputRefusalCode("arguments.block.z"), "bad_z");
  assertEquals(inputRefusalCode("arguments.block.x"), "invalid");
  assertEquals(inputRefusalCode("arguments.targets"), "invalid");
});

Deno.test("board link commands: retarget is one edit, undone by pointing back", () => {
  const board = Board.create();
  board.addBlock({ id: "l1", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target: BUDGET });
  const edits = plan(RETARGET, { block: "l1", target: FLIGHTS }, board);
  assertEquals(edits, [{ action: "target", id: "l1", target: FLIGHTS }]);
  assertEquals(RETARGET.boardsNamed?.({ block: "l1", target: FLIGHTS }), [FLIGHTS]);
  const [edit] = edits;
  assert(edit !== undefined);
  const undo = inverseOf(board, edit);
  assertEquals(undo, [{ action: "target", id: "l1", target: BUDGET }]);
  // A card whose target was unreadable is undone by taking the new one away again.
  board.addBlock({ id: "l2", kind: "boardLink", x: 0, y: 0, w: 320, h: 220 });
  assertEquals(inverseOf(board, { action: "target", id: "l2", target: FLIGHTS }), [
    { action: "target", id: "l2", target: null },
  ]);
  // A removed card comes back pointing where it pointed.
  const restore = inverseOf(board, { action: "remove", id: "l1" });
  assertEquals<unknown>(restore[0], {
    action: "add",
    block: {
      id: "l1",
      kind: "boardLink",
      x: 0,
      y: 0,
      w: 320,
      h: 220,
      title: "",
      text: "",
      collapsed: false,
      z: board.block("l1")?.z,
      target: BUDGET,
    },
  });
});

Deno.test("board link commands: retarget refuses no card, another kind and its own board", () => {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  board.addBlock({ id: "l1", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target: BUDGET });
  assertEquals(refusal(() => plan(RETARGET, { block: "zz", target: BUDGET }, board)), [
    "missing",
    "block: no block zz",
  ]);
  assertEquals(refusal(() => plan(RETARGET, { block: "n1", target: BUDGET }, board)), [
    "bad_block",
    "block: n1 is a note, not a board link",
  ]);
  assertEquals(refusal(() => plan(RETARGET, { block: "l1", target: HOME }, board)), [
    "self_link",
    "target: a board link cannot point at its own board",
  ]);
});

Deno.test("board link commands: a read answers each card with its target resolved", () => {
  // A vault with this board, a live one and a deleted one; the reply holds a card for each
  // state, one with no target and a note.
  const vault = vaultBoardsOf([
    { id: HOME, name: "Home", project: null, deleted: false },
    { id: BUDGET, name: "Budget", project: "Plans", deleted: false },
    { id: FLIGHTS, name: "Flights", project: "Plans", deleted: true },
  ]);
  const block = (id: string, target?: string) => ({
    id,
    kind: "boardLink" as const,
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
    ...(target === undefined ? {} : { target }),
  });
  const note = { ...block("n1"), kind: "note" as const };
  const reply: BlocksMessage = {
    type: "blocks",
    id: 1,
    board: HOME,
    seq: 3,
    blocks: [
      block("a", BUDGET),
      block("b", FLIGHTS),
      block("c", GONE),
      block("d", HOME),
      block("e"),
      note,
    ],
    connectors: [],
  };
  // The command answers through its own answer, the same as readAnswer, field by field.
  const read = registry.get("board.block.read");
  assert(read?.kind === "request" && read.answer !== undefined);
  const answer = read.answer({}, reply, vault);
  assert(answer.ok);
  assertEquals(answer, readAnswer(reply, vault));
  const answered = answer.value["blocks"];
  const blocks: readonly unknown[] = Array.isArray(answered) ? answered : [];
  const fields = ["id", "target", "targetName", "targetProject", "targetState"];
  assertEquals(
    blocks.map((item) => fields.map((field) => ownField(item, field))),
    [
      ["a", BUDGET, "Budget", "Plans", "ok"],
      ["b", FLIGHTS, "Flights", "Plans", "deleted"],
      ["c", GONE, undefined, undefined, "missing"],
      ["d", HOME, "Home", null, "self"],
      ["e", undefined, undefined, undefined, "missing"],
      ["n1", undefined, undefined, undefined, undefined],
    ],
  );
  assertEquals(answer.value["connectors"], []);
});

Deno.test("board link commands: a read for a scoped reader hides what is outside its scope", async () => {
  // The reader may use Home and Budget only; Flights (deleted) and Gone (not held) are outside.
  const vault = scopedVaultBoards(
    vaultBoardsOf([
      { id: HOME, name: "Home", project: null, deleted: false },
      { id: BUDGET, name: "Budget", project: "Plans", deleted: false },
      { id: FLIGHTS, name: "Flights", project: "Plans", deleted: true },
    ]),
    (id) => id === HOME || id === BUDGET,
  );
  const block = (id: string, target: string) => ({
    id,
    kind: "boardLink" as const,
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
    target,
  });
  const reply: BlocksMessage = {
    type: "blocks",
    id: 1,
    board: HOME,
    seq: 3,
    blocks: [block("a", BUDGET), block("b", FLIGHTS), block("c", GONE), block("d", HOME)],
    connectors: [],
  };
  const answer = readAnswer(reply, vault);
  assert(answer.ok);
  const answered = answer.value["blocks"];
  const blocks: readonly unknown[] = Array.isArray(answered) ? answered : [];
  const fields = ["id", "target", "targetName", "targetProject", "targetState"];
  assertEquals(
    blocks.map((item) => fields.map((field) => ownField(item, field))),
    [
      ["a", BUDGET, "Budget", "Plans", "ok"],
      ["b", FLIGHTS, undefined, undefined, "hidden"],
      ["c", GONE, undefined, undefined, "hidden"],
      ["d", HOME, "Home", null, "self"],
    ],
  );
  // The fields are left out, not set to nothing, and the whole answer holds no hidden name.
  for (const item of [blocks[1], blocks[2]]) {
    assertEquals(Object.hasOwn(Object(item), "targetName"), false);
    assertEquals(Object.hasOwn(Object(item), "targetProject"), false);
  }
  const text = JSON.stringify(answer.value);
  assertEquals(text.includes("Flights"), false);
  // The person's own read, with no scope, is unchanged for the same cards.
  const person = readAnswer(
    reply,
    vaultBoardsOf([{ id: FLIGHTS, name: "Flights", project: "Plans", deleted: true }]),
  );
  assert(person.ok);
  assertEquals(JSON.stringify(person.value).includes("deleted"), true);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const odd = readAnswer({ ...reply, blocks: [block("x", word)] }, vault);
      assert(odd.ok);
      assertEquals(JSON.stringify(odd.value).includes("hidden"), false, word);
    }
  });
});

Deno.test("board link commands: the commands tell an agent about scope in their words", () => {
  for (const name of ["board.block.add", "board.link.retarget", "board.block.read"]) {
    const description = registry.get(name)?.description ?? "";
    assert(/not_allowed|hidden/.test(description), name);
  }
});
