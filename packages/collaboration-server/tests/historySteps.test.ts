/**
 * @module
 * Each action is a step of the board's history (#342): the history keeps a writer's
 * consecutive changes with the same commit message as one change, so the actor writes each
 * change's step into its message. Separate actions stay separate points a replay can stop at,
 * and only an edit session's typing (one `group`) merges into one step, as it undoes as one.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader } from "@notorious/model";
import { type CommandCall, EDIT_GROUP_PATTERN } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
  type OpenStep,
  readCommitMessage,
  stepOf,
  writeCommitMessage,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board and a person and an agent subscribed to it.
 */
async function setup() {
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
  // Sends a request and lets its batch go out.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  // The board's history, as the history worker reads it: each change's message.
  const steps = (): (string | null)[] => {
    const reader = BoardHistoryReader.open(actor.board.document.exportSnapshot());
    const messages: (string | null)[] = [];
    while (!reader.done) messages.push(...reader.read(100).map((change) => change.message));
    reader.free();
    return messages;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  return { person, agent, send, steps };
}

/**
 * A call that adds a note.
 */
function note(id: string, text = ""): CommandCall {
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

Deno.test("history steps: a person's quick changes with no note are each a step", async () => {
  const { person, send, steps } = await setup();
  const before = steps().length;
  // Five notes within one batch window, by the same person, with no note: before #342 the
  // history kept these as one change.
  for (let index = 0; index < 5; index++) await send(person.run(BOARD, [note(`n${index}`)]));
  const after = steps().slice(before);
  assertEquals(after.length, 5);
  assertEquals(after.map((message) => readCommitMessage(message).author?.name), [
    "Sam",
    "Sam",
    "Sam",
    "Sam",
    "Sam",
  ]);
});

Deno.test("history steps: an edit session's typing is one step, and the next action is another", async () => {
  const { person, send, steps } = await setup();
  await send(person.run(BOARD, [note("a")]));
  const before = steps().length;
  for (let at = 0; at < 20; at++) {
    await send(person.run(BOARD, [insert("a", at, "x")], null, "s-1"));
  }
  // A second edit session, then a plain change, then the first session's group again.
  await send(person.run(BOARD, [insert("a", 20, "y")], null, "s-2"));
  await send(person.run(BOARD, [note("b")]));
  await send(person.run(BOARD, [insert("a", 21, "z")], null, "s-1"));
  assertEquals(steps().length - before, 4, "typing, the second session, the note, typing again");
});

Deno.test("history steps: another writer's change between keystrokes ends the step, and undo is a step", async () => {
  const { person, agent, send, steps } = await setup();
  await send(person.run(BOARD, [note("a")]));
  const before = steps().length;
  await send(person.run(BOARD, [insert("a", 0, "1")], null, "s-1"));
  await send(agent.run(BOARD, [note("b")]));
  await send(person.run(BOARD, [insert("a", 1, "2")], null, "s-1"));
  await send(person.history(BOARD, "undo"));
  const after = steps().slice(before).map(readCommitMessage);
  assertEquals(after.map((change) => [change.author?.name, change.note]), [
    ["Sam", null],
    ["Agent 1", null],
    ["Sam", null],
    ["Sam", "undo"],
  ]);
});

Deno.test("history steps: security: hostile group names only compare, and never reach the message", async () => {
  const { person, send, steps } = await setup();
  await send(person.run(BOARD, [note("a")]));
  await expectPrototypeUntouched(async () => {
    const groups = PROTOTYPE_WORDS.filter((word) => EDIT_GROUP_PATTERN.test(word));
    assert(groups.length > 2, "the corpus holds group-shaped prototype words");
    for (const [at, group] of groups.entries()) {
      await send(person.run(BOARD, [insert("a", at, "x")], null, group));
    }
    const messages = steps().slice(-groups.length);
    // Each group is its own session, so each is its own step, and the message holds no group.
    assertEquals(new Set(messages).size, groups.length);
    for (const group of groups) {
      assert(messages.every((message) => !String(message).includes(`"${group}"`)), group);
    }
  });
});

Deno.test("stepOf: the open session's changes share its step; anything else opens its own", () => {
  // No group: a step of its own, and nothing left open.
  assertEquals(stepOf(null, "s", null, 1), { step: 1, open: null });
  const first = stepOf(null, "s", "g", 2);
  assertEquals(first, { step: 2, open: { session: "s", group: "g", step: 2 } });
  // The same writer and group share the step however far the change number has moved.
  assertEquals(stepOf(first.open, "s", "g", 9).step, 2);
  // Another writer with the same group name, another group, or no group: a new step.
  assertEquals(stepOf(first.open, "other", "g", 10).step, 10);
  assertEquals(stepOf(first.open, "s", "h", 11).step, 11);
  assertEquals(stepOf(first.open, "s", null, 12), { step: 12, open: null });
  // The boundaries of a change number, and names that look like inherited properties.
  const largest = Number.MAX_SAFE_INTEGER;
  assertEquals(stepOf(null, "s", "g", largest).step, largest);
  const open: OpenStep = { session: "__proto__", group: "constructor", step: 3 };
  assertEquals(stepOf(open, "__proto__", "constructor", 4).step, 3);
  assertEquals(stepOf(open, "__proto__", "toString", 5).step, 5);
});

Deno.test("writeCommitMessage: reads back whole, with a person's thread left out", () => {
  const author = { kind: "agent", name: "Planner" } as const;
  const message = writeCommitMessage(author, "Lay out", "t-1", 7);
  assertEquals(JSON.parse(message), { author, note: "Lay out", thread: "t-1", step: 7 });
  assertEquals(readCommitMessage(message), { author, note: "Lay out", thread: "t-1" });
  const person = writeCommitMessage({ kind: "person", name: "Sam" }, null, null, 1);
  assertEquals(Object.keys(JSON.parse(person)), ["author", "note", "step"]);
  // Markup and quotes in a note or a name stay text inside the JSON.
  const hostile = writeCommitMessage({ kind: "person", name: '"},"x":"' }, "<script>", null, 2);
  assertEquals(readCommitMessage(hostile).note, "<script>");
  assertEquals(readCommitMessage(hostile).author?.name, '"},"x":"');
});
