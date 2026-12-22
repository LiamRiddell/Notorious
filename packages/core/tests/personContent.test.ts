/**
 * @module
 * A person's plugin command on a pointed block's content and its place in their undo (#1668): a
 * command that names a plan runs in the document its block points at, under the person's own
 * writer and the edit session's step; a block that points at nothing is left to the board; a
 * plugin that is off, a locked block and a run that mixes the two are each refused by name before
 * anything is written; the person's undo and redo take the board's steps and the content's in the
 * order they were made, which `PersonHistory` decides from the board's depth. Hostile: prototype
 * names for a command, a block named by an object, a token the worker no longer holds, a document
 * that fails, and a step whose document refuses to step back.
 */
import { assert, assertEquals } from "@std/assert";
import { type Command, list, object, text } from "@notorious/commands";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ContentEditError } from "@notorious/model";
import { ContentTokenRefused } from "@notorious/collaboration-server";
import type { ContentAnswer } from "../src/contentPool.ts";
import { PersonContent, type PersonContentParts } from "../src/personContent.ts";
import { PersonHistory } from "../src/personHistory.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const ASSET = "01JB8Q00000000000000000DAT";
const OTHER_ASSET = "01JB8Q00000000000000000DA2";

const CELLS_SET: Command = {
  kind: "edit",
  name: "board.table.cells.set",
  title: "Set cells",
  description: "Sets cells",
  effect: "write",
  input: object({
    id: text({ max: 64 }),
    cells: list(object({ row: text({ max: 64 }) }), { max: 10 }),
  }),
  plan: () => [],
  contentPlan: { plan: "cells.set", block: "id" },
};

const RENAME: Command = {
  kind: "edit",
  name: "board.block.rename",
  title: "Rename",
  description: "Renames",
  effect: "write",
  input: object({ id: text({ max: 64 }), title: text({ max: 64 }) }),
  plan: () => [],
};

/**
 * What the stand-in parts did, in order, and the depth of the board's own history they answer.
 */
interface Rig {
  readonly parts: PersonContentParts;
  readonly calls: string[];
  board: { undo: number; redo: number; undoLabel?: string; redoLabel?: string };
}

/**
 * Parts over two blocks: `t1` points at `ASSET` and `t2` at `OTHER_ASSET`, `locked` is locked,
 * `plain` points at nothing.
 */
function rig(
  options: {
    enabled?: boolean;
    answers?: ContentAnswer[];
    undoAnswer?: ContentAnswer;
    ownerless?: boolean;
  } = {},
): Rig {
  // Every call the parts take is kept in order, so a test reads what happened.
  const calls: string[] = [];
  const state: Rig["board"] = { undo: 0, redo: 0 };
  const answers = [...options.answers ?? []];
  const parts: PersonContentParts = {
    lookup: (name) => [CELLS_SET, RENAME].find((command) => command.name === name),
    read: (_board, block) => {
      const pointers: Record<string, string> = { t1: ASSET, t2: OTHER_ASSET, locked: ASSET };
      const document = Object.hasOwn(pointers, block) ? pointers[block] : undefined;
      return Promise.resolve(
        document === undefined
          ? null
          : { pointer: { document, type: "dataset" }, locked: block === "locked" },
      );
    },
    views: {
      openFor: (board, pointer) => {
        calls.push(`open ${board} ${pointer.document}`);
        return Promise.resolve();
      },
    },
    pool: () =>
      Promise.resolve({
        grant: (document, _board, writer, block) => {
          calls.push(`grant ${document} ${writer.id} ${writer.agent} ${block}`);
          return Promise.resolve(`token-${calls.length}`);
        },
        run: (token, document, planner, plan, input, step) => {
          calls.push(
            `run ${token} ${document} ${planner} ${plan} ${JSON.stringify(input)} ${step}`,
          );
          return Promise.resolve(answers.shift() ?? { ok: true, edits: 1 });
        },
        undoGroup: (token, document, group) => {
          calls.push(`undo ${token} ${document} ${group}`);
          return Promise.resolve(options.undoAnswer ?? { ok: true, edits: 1 });
        },
        redoGroup: (token, document, group) => {
          calls.push(`redo ${token} ${document} ${group}`);
          return Promise.resolve(options.undoAnswer ?? { ok: true, edits: 1 });
        },
      }),
    enabled: () => options.enabled ?? true,
    ownerOf: () => options.ownerless === true ? null : "tables",
    boardDepth: () => Promise.resolve({ ...state }),
  };
  return { parts, calls, board: state };
}

/**
 * A `cells.set` call for block `id`.
 */
function setCells(id: string) {
  return { command: "board.table.cells.set", input: { id, cells: [{ row: "r1" }] } };
}

Deno.test("person content: a plan of a pointed block runs in its document as the person, in the edit's step", async () => {
  const { parts, calls } = rig();
  const person = new PersonContent(parts);
  const result = await person.run(BOARD, [setCells("t1")], "session-a");
  assert(result !== null && result.ok);
  assertEquals(result.history, { undo: 1, redo: 0 });
  assertEquals(calls[0], `open ${BOARD} ${ASSET}`);
  assertEquals(calls[1], `grant ${ASSET} person false t1`);
  const run = calls[2] ?? "";
  assert(run.startsWith(`run token-2 ${ASSET} tables cells.set {"cells":[{"row":"r1"}]} `), run);
  // The block's own field never reaches the plan, and the step is a group id.
  assert(/ [0-9a-f]{32}$/.test(run), run);
});

Deno.test("person content: the keystrokes of one session are one step and a later session is another", async () => {
  const { parts, calls } = rig();
  const person = new PersonContent(parts);
  await person.run(BOARD, [setCells("t1")], "session-a");
  await person.run(BOARD, [setCells("t1")], "session-a");
  await person.run(BOARD, [setCells("t1")], "session-b");
  const steps = calls.filter((call) => call.startsWith("run ")).map((call) =>
    call.split(" ").at(-1)
  );
  assertEquals(steps[0], steps[1]);
  assert(steps[1] !== steps[2]);
  assertEquals((await person.depth(BOARD)).undo, 2);
  // The token is granted once for the document, not for each keystroke.
  assertEquals(calls.filter((call) => call.startsWith("grant ")).length, 1);
});

Deno.test("person content: a block that points at nothing, and a command with no plan, are the board's", async () => {
  const { parts, calls } = rig();
  const person = new PersonContent(parts);
  assertEquals(await person.run(BOARD, [setCells("plain")], null), null);
  assertEquals(
    await person.run(
      BOARD,
      [{ command: "board.block.rename", input: { id: "t1", title: "x" } }],
      null,
    ),
    null,
  );
  assertEquals(await person.run(BOARD, [], null), null);
  // An input the command's schema does not read is the board's to refuse by name.
  assertEquals(
    await person.run(BOARD, [{ command: "board.table.cells.set", input: { id: 7 } }], null),
    null,
  );
  assertEquals(calls, []);
});

Deno.test("person content: names no command has, objects for a block and look-alike ids reach nothing", async () => {
  const { parts, calls } = rig();
  const person = new PersonContent(parts);
  for (const name of PROTOTYPE_WORDS) {
    assertEquals(await person.run(BOARD, [{ command: name, input: { id: "t1" } }], null), null);
    assertEquals(await person.run(BOARD, [setCells(name)], null), null, name);
  }
  const object = { command: "board.table.cells.set", input: { id: { toString: () => "t1" } } };
  assertEquals(await person.run(BOARD, [object], null), null);
  assertEquals(calls, []);
});

Deno.test("person content: a plugin that is off, an owner no plugin has and a locked block are refused before anything is written", async () => {
  const off = rig({ enabled: false });
  const refusedOff = await new PersonContent(off.parts).run(BOARD, [setCells("t1")], null);
  assert(refusedOff !== null && !refusedOff.ok && refusedOff.code === "not_allowed");
  assertEquals(off.calls, []);
  const ownerless = rig({ ownerless: true });
  const missing = await new PersonContent(ownerless.parts).run(BOARD, [setCells("t1")], null);
  assert(missing !== null && !missing.ok && missing.code === "missing");
  const locked = rig();
  const refused = await new PersonContent(locked.parts).run(BOARD, [setCells("locked")], null);
  assert(refused !== null && !refused.ok && refused.code === "locked");
  assertEquals(locked.calls, []);
});

Deno.test("person content: a run that mixes a plan with a board command is refused whole", async () => {
  const { parts, calls } = rig();
  const person = new PersonContent(parts);
  const rename = { command: "board.block.rename", input: { id: "t1", title: "x" } };
  const refused = await person.run(BOARD, [setCells("t1"), rename], null);
  assert(refused !== null && !refused.ok && refused.code === "invalid");
  assertEquals(calls, []);
  assertEquals((await person.depth(BOARD)).undo, 0);
});

Deno.test("person content: a plan's refusal is answered by name and leaves no step", async () => {
  const error = new ContentEditError("bad_edit", "no such row");
  const { parts } = rig({ answers: [{ ok: false, error }] });
  const person = new PersonContent(parts);
  const refused = await person.run(BOARD, [setCells("t1")], null);
  assert(refused !== null && !refused.ok && refused.code === "invalid");
  assertEquals(refused.message, "no such row");
  assertEquals((await person.depth(BOARD)).undo, 0);
  // A plan that changed nothing leaves no step either.
  const noop = rig({ answers: [{ ok: true, edits: 0 }] });
  const none = new PersonContent(noop.parts);
  await none.run(BOARD, [setCells("t1")], null);
  assertEquals((await none.depth(BOARD)).undo, 0);
});

Deno.test("person content: a token the worker no longer holds is granted again once", async () => {
  const stale = { ok: false, error: new ContentTokenRefused("gone") } as const;
  const { parts, calls } = rig({ answers: [stale] });
  const person = new PersonContent(parts);
  const result = await person.run(BOARD, [setCells("t1")], null);
  assert(result !== null && result.ok);
  assertEquals(calls.filter((call) => call.startsWith("grant ")).length, 2);
  // A second refusal in a row is answered, not retried for ever.
  const gone = rig({ answers: [stale, stale] });
  const refused = await new PersonContent(gone.parts).run(BOARD, [setCells("t1")], null);
  assert(refused !== null && !refused.ok && refused.code === "not_allowed");
});

Deno.test("person content: undo takes a content step made after the board's last one, then the board's", async () => {
  const { parts, calls, board } = rig();
  const person = new PersonContent(parts);
  // Two board steps, then a content step above them.
  board.undo = 2;
  await person.run(BOARD, [setCells("t1")], null);
  const undone = await person.step(BOARD, "undo");
  assert(undone !== null && undone.ok);
  assertEquals(undone.history, { undo: 0 + 2, redo: 1 });
  assertEquals(undone.ok && undone.touched, ["t1"]);
  assert(calls.some((call) => call.startsWith("undo ")));
  // The board's own step is next now.
  assertEquals(await person.step(BOARD, "undo"), null);
  // Redo: the board's two steps are back first, then the content step.
  board.undo = 0;
  board.redo = 2;
  assertEquals(await person.step(BOARD, "redo"), null);
  board.undo = 2;
  board.redo = 0;
  const redone = await person.step(BOARD, "redo");
  assert(redone !== null && redone.ok);
  assertEquals(redone.history, { undo: 3, redo: 0 });
});

Deno.test("person content: a board step made after a content step is undone before it", async () => {
  const { parts, board } = rig();
  const person = new PersonContent(parts);
  await person.run(BOARD, [setCells("t1")], null);
  // The person moves a block: the board's undo depth is now above the content step's place.
  board.undo = 1;
  assertEquals(await person.step(BOARD, "undo"), null);
  board.undo = 0;
  const second = await person.step(BOARD, "undo");
  assert(second !== null && second.ok);
});

Deno.test("person content: the board's step labels stay while no content step stands in their direction (#1738)", async () => {
  const { parts, board } = rig();
  const person = new PersonContent(parts);
  const labeled = { undoLabel: "Add a block", redoLabel: "Move blocks" };
  // No content step: the board's labels pass through with its depth.
  Object.assign(board, { undo: 1, redo: 1, ...labeled });
  assertEquals(await person.depth(BOARD), { undo: 1, redo: 1, ...labeled });
  // A content step on top may be what Undo takes, and it has no label: the undo label is left out
  // rather than naming the wrong step, and the redo label, still the board's, stays.
  await person.run(BOARD, [setCells("t1")], null);
  assertEquals(await person.depth(BOARD), { undo: 2, redo: 1, redoLabel: "Move blocks" });
  // An undone content step may be what Redo takes: the redo label goes, the undo label returns.
  const undone = await person.step(BOARD, "undo");
  assert(undone !== null && undone.ok);
  assertEquals(await person.depth(BOARD), { undo: 1, redo: 2, undoLabel: "Add a block" });
});

Deno.test("person content: a new change ends the content redo, and the board's does too", async () => {
  const { parts, board } = rig();
  const person = new PersonContent(parts);
  await person.run(BOARD, [setCells("t1")], null);
  await person.step(BOARD, "undo");
  assertEquals((await person.depth(BOARD)).redo, 1);
  await person.run(BOARD, [setCells("t2")], null);
  assertEquals((await person.depth(BOARD)).redo, 0);
  await person.step(BOARD, "undo");
  assertEquals((await person.depth(BOARD)).redo, 1);
  // A change the board made ends it.
  board.undo = 1;
  const after = person.afterBoardRun(BOARD, {
    ok: true,
    seq: 5,
    history: { undo: 1, redo: 0 },
  });
  assertEquals(after.ok && after.history, { undo: 1, redo: 0 });
  assertEquals((await person.depth(BOARD)).redo, 0);
  // A write that changed nothing leaves the redo alone.
  await person.run(BOARD, [setCells("t1")], null);
  await person.step(BOARD, "undo");
  person.afterBoardRun(BOARD, { ok: true, seq: null, history: { undo: 1, redo: 0 } });
  assertEquals((await person.depth(BOARD)).redo, 1);
});

Deno.test("person content: a step whose document refuses to step back is dropped and said, never retried", async () => {
  const error = new ContentEditError("across_update", "can't undo across an update");
  const { parts } = rig({ undoAnswer: { ok: false, error } });
  const person = new PersonContent(parts);
  await person.run(BOARD, [setCells("t1")], null);
  const refused = await person.step(BOARD, "undo");
  assert(refused !== null && !refused.ok);
  assertEquals((await person.depth(BOARD)).undo, 0);
  assertEquals(await person.step(BOARD, "undo"), null);
});

Deno.test("person content: forgetting a board lets go of its steps and its tokens", async () => {
  const { parts, calls } = rig();
  const person = new PersonContent(parts);
  await person.run(BOARD, [setCells("t1")], null);
  person.forget(BOARD);
  assertEquals((await person.depth(BOARD)).undo, 0);
  await person.run(BOARD, [setCells("t1")], null);
  assertEquals(calls.filter((call) => call.startsWith("grant ")).length, 2);
});

Deno.test("person history: steps past the cap drop the oldest, and a step the board left behind is dropped", () => {
  const history = new PersonHistory();
  for (let at = 0; at < 205; at++) {
    history.record({
      at,
      block: "b",
      session: null,
      halves: [{ document: "d", token: "t", tag: `${at}` }],
    });
  }
  assertEquals(history.depth.undo, 200);
  const top = history.nextUndo(0);
  assert(top !== undefined);
  history.undone(top);
  // The board's steps below it are not all back: the board's redo comes first.
  assertEquals(history.nextRedo(10, 5), undefined);
  assertEquals(history.depth.redo, 1);
  // The board has none left to redo, so the step is the next.
  assertEquals(history.nextRedo(10, 0), top);
  // A step the board went on below, to a place past it, cannot come back and is dropped.
  assertEquals(history.nextRedo(300, 1), undefined);
  assertEquals(history.depth.redo, 0);
});
