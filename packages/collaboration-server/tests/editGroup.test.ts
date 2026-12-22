/**
 * @module
 * Typing sent as it happens undoes as one change: the runs of one edit session (`group`) that
 * only edit the text of the same blocks merge into one undo entry, and nothing else does
 * (docs/architecture/collaboration-protocol.md, Edit groups).
 */
import "./tableStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  type BoardOperation,
  type CommandCall,
  editGroup,
  GESTURE_GROUP_PREFIX,
  parseClientMessage,
} from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  MAX_GROUP_OPERATIONS,
  type RecordPlace,
  textBlocksOf,
  WriterHistory,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed to it, and two notes.
 */
async function setup() {
  // One person and one agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Agent 1"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Sam" ? "person" : "agent", name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [note("a", "Pack"), note("b", "")]));
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a note with text.
 */
function note(id: string, text: string): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text } },
  };
}

/**
 * A call that inserts text into a block.
 */
function insert(id: string, at: number, text: string): CommandCall {
  return { command: "board.text.insert", input: { id, at, text } };
}

Deno.test("edit group: an edit's typing, sent as it happens, undoes and redoes as one", async () => {
  const { actor, person, send } = await setup();
  for (const [at, typed] of [[4, " a"], [6, " hat"], [10, "!"]] as const) {
    assertEquals(
      (await send(person.run(BOARD, [insert("a", at, typed)], null, "s-1"))).type,
      "done",
    );
  }
  await send(
    person.run(
      BOARD,
      [{ command: "board.block.rename", input: { id: "a", title: "Trip" } }],
      null,
      "s-1",
    ),
  );
  assertEquals([actor.board.block("a")?.text, actor.board.block("a")?.title], [
    "Pack a hat!",
    "Trip",
  ]);
  await send(person.history(BOARD, "undo"));
  assertEquals([actor.board.block("a")?.text, actor.board.block("a")?.title], ["Pack", ""]);
  // The undo before the edit is the notes being added: the edit was exactly one entry.
  assertEquals(actor.board.hasBlock("a"), true);
  await send(person.history(BOARD, "redo"));
  assertEquals([actor.board.block("a")?.text, actor.board.block("a")?.title], [
    "Pack a hat!",
    "Trip",
  ]);
});

Deno.test("edit group: another session, another block or an undo between starts a new entry", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [insert("a", 4, "1")], null, "s-1"));
  await send(person.run(BOARD, [insert("a", 5, "2")], null, "s-2"));
  await send(person.run(BOARD, [insert("b", 0, "3")], null, "s-2"));
  await send(person.history(BOARD, "undo"));
  assertEquals([actor.board.block("a")?.text, actor.board.block("b")?.text], ["Pack12", ""]);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("a")?.text, "Pack1");
  // Typing after an undo, in the same session, never merges into what came before it.
  await send(person.run(BOARD, [insert("a", 5, "4")], null, "s-1"));
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("a")?.text, "Pack1");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("a")?.text, "Pack");
});

Deno.test("edit group: hostile: a session reused across blocks or for a move merges nothing out of order", async () => {
  const { actor, agent, person, send, clock } = await setup();
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.run(BOARD, [insert("a", 4, "x")], null, "same"));
  await send(agent.run(BOARD, [insert("a", 5, "y"), insert("b", 0, "z")], null, "same"));
  await send(
    agent.run(
      BOARD,
      [{ command: "board.block.move", input: { id: "a", x: 9, y: 9 } }],
      null,
      "same",
    ),
  );
  await send(agent.run(BOARD, [insert("a", 6, "w")], null, "same"));
  // Each change is its own entry, undone newest first.
  const steps: string[] = [];
  for (let step = 0; step < 4; step++) {
    await send(agent.history(BOARD, "undo"));
    const block = actor.board.block("a");
    steps.push(`${block?.text}|${block?.x}|${actor.board.block("b")?.text}`);
  }
  assertEquals(steps, ["Packxy|9|z", "Packxy|0|z", "Packx|0|", "Pack|0|"]);
  // The person's own history was never touched by the agent's session.
  clock.advance(EDITING_IDLE_MS + 1);
  assertEquals((await send(person.history(BOARD, "undo"))).type, "done");
});

Deno.test("edit group: undo mid-edit after someone else's change keeps theirs", async () => {
  const { actor, agent, person, send, clock } = await setup();
  await send(person.run(BOARD, [insert("a", 4, " list")], null, "s-1"));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.run(BOARD, [insert("b", 0, "theirs")]));
  await send(person.run(BOARD, [insert("a", 9, "!")], null, "s-1"));
  await send(person.history(BOARD, "undo"));
  assertEquals([actor.board.block("a")?.text, actor.board.block("b")?.text], ["Pack", "theirs"]);
});

Deno.test("edit group: the history merges only text edits of one key, and caps a merged entry", () => {
  assertEquals(
    textBlocksOf([{ action: "insert", id: "b", at: 0, text: "x" }, {
      action: "title",
      id: "a",
      title: "",
    }]),
    "a\nb",
  );
  assertEquals(textBlocksOf([{ action: "move", id: "a", x: 0, y: 0 }]), null);
  assertEquals(textBlocksOf([]), null);
  const history = new WriterHistory();
  history.record([{ action: "delete", id: "a", at: 0, length: 1 }], "g");
  history.record([{ action: "delete", id: "a", at: 1, length: 1 }], "g");
  assertEquals(history.sizes.undo, 1);
  assertEquals(history.take("undo")?.operations, [
    { action: "delete", id: "a", at: 1, length: 1 },
    { action: "delete", id: "a", at: 0, length: 1 },
  ]);
  // A session that types past the cap starts a new entry rather than growing one forever.
  const long = new WriterHistory();
  for (let index = 0; index <= MAX_GROUP_OPERATIONS; index++) {
    long.record([{ action: "delete", id: "a", at: index, length: 1 }], "g");
  }
  assertEquals(long.sizes.undo, 2);
});

Deno.test("edit group: hostile: a group over 64 characters, a prototype word or a look-alike is refused", () => {
  assertEquals(editGroup("s-1a2b"), "s-1a2b");
  const run = (group: unknown) =>
    parseClientMessage({
      type: "run",
      id: 1,
      board: BOARD,
      commands: [insert("a", 0, "x")],
      note: null,
      group,
    });
  assert(run("s-1").ok);
  // A word with an underscore is never a group; a plain word such as "constructor" is only an
  // id compared for equality, never a key, so it is as harmless as any other.
  const hostile = PROTOTYPE_WORDS.filter((word) => word.includes("_"));
  assert(hostile.includes("__proto__"));
  for (const group of ["x".repeat(65), "", "s 1", "s_1", "ѕ-1", 7, null, ...hostile]) {
    assertEquals(run(group).ok, false, String(group));
  }
});

Deno.test("edit group: a merge moves the earlier edits past what changed between, or starts anew", () => {
  const history = new WriterHistory();
  const place = (base: number, rebase: RecordPlace["rebase"]): RecordPlace => ({
    base,
    expectations: new Map([[`a\n${base}`, base]]),
    rebase,
  });
  history.record([{ action: "delete", id: "a", at: 0, length: 2 }], "g", place(1, () => null));
  // Someone typed "X" in front between the two changes: the earlier edit moves past it.
  const moved = (operations: readonly BoardOperation[], base: number) => {
    assertEquals(base, 1);
    return operations.map((operation) =>
      operation.action === "delete" ? { ...operation, at: operation.at + 1 } : operation
    );
  };
  history.record([{ action: "delete", id: "a", at: 3, length: 2 }], "g", place(3, moved));
  const merged = present(history.take("undo"), "merged entry");
  assertEquals(merged.operations, [
    { action: "delete", id: "a", at: 3, length: 2 },
    { action: "delete", id: "a", at: 1, length: 2 },
  ]);
  assertEquals([merged.base, merged.from, merged.expectations.size], [3, 1, 2]);
  // An earlier entry that can no longer be moved is left as it is, and the change starts anew.
  const apart = new WriterHistory();
  apart.record([{ action: "delete", id: "a", at: 0, length: 1 }], "g", place(1, () => null));
  apart.record([{ action: "delete", id: "a", at: 1, length: 1 }], "g", place(2, () => null));
  assertEquals(apart.sizes.undo, 2);
  assertEquals(apart.take("undo")?.from, 2);
});

Deno.test("gesture group: a drop and the connectors it draws undo and redo as one step", async () => {
  const { actor, person, send } = await setup();
  const group = `${GESTURE_GROUP_PREFIX}drop-1`;
  const move: CommandCall = { command: "board.block.move", input: { id: "a", x: 400, y: 0 } };
  await send(person.run(BOARD, [move], null, group));
  const connect: CommandCall = {
    command: "board.connector.add",
    input: { id: "c1", from: "a", to: "b" },
  };
  assertEquals((await send(person.run(BOARD, [connect], null, group))).type, "done");
  assertEquals([actor.board.block("a")?.x, actor.board.connectors().size], [400, 1]);
  await send(person.history(BOARD, "undo"));
  // One Ctrl+Z: the block is back and its connector gone (ADR-0417, U1).
  assertEquals([actor.board.block("a")?.x, actor.board.connectors().size], [0, 0]);
  await send(person.history(BOARD, "redo"));
  assertEquals([actor.board.block("a")?.x, actor.board.connectors().size], [400, 1]);
});

Deno.test("gesture group: anything between, another gesture or an edit's group closes it", () => {
  const moved: BoardOperation = { action: "move", id: "a", x: 0, y: 0 };
  const history = new WriterHistory();
  history.record([moved], `${GESTURE_GROUP_PREFIX}1`);
  history.record([{ action: "disconnect", id: "c1" }], `${GESTURE_GROUP_PREFIX}1`);
  assertEquals(history.sizes.undo, 1, "a gesture's changes merge whatever they edit");
  history.record([moved], `${GESTURE_GROUP_PREFIX}2`);
  assertEquals(history.sizes.undo, 2, "another gesture starts its own step");
  history.record([moved], null);
  history.record([moved], `${GESTURE_GROUP_PREFIX}2`);
  assertEquals(history.sizes.undo, 4, "a change between closes the gesture");
  // An edit session's group named like a gesture's prefix alone, or a prefix inside, is no gesture.
  const typing = new WriterHistory();
  typing.record([moved], "s-gesture-1");
  typing.record([moved], "s-gesture-1");
  assertEquals(typing.sizes.undo, 2, "only a group that starts with the prefix merges whole");
  assertEquals(history.take("undo")?.operations, [moved]);
});
