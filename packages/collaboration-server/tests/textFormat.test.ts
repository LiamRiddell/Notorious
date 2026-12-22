/**
 * @module
 * Rich text through the board actor (#170, ADR-0121): `board.text.format` and `board.text.list`
 * are one change and one undo step each, refused by name for what a kind does not take; an undo
 * puts back exactly the marks and lines that were, after a deletion and a removal too, and moves
 * with typing done since; marks and typing from two writers at once leave every replica agreeing.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { rebaseOperations } from "../src/textRebase.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent on it, a sticky, a text block and a note.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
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
  // The blocks every test starts from, added by the person, whose hold on them then ends.
  const add = (id: string, kind: string, text: string): CommandCall => ({
    command: "board.block.add",
    input: { block: { id, kind, x: 0, y: 0, w: 200, h: 200, text } },
  });
  await send(person.run(BOARD, [
    add("s1", "sticky", "hello world"),
    add("t1", "textBlock", "one\ntwo\nthree"),
    add("n1", "note", "1 + 2"),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * The call that sets one mark.
 */
function format(id: string, from: number, to: number, mark: string, value: unknown): CommandCall {
  return { command: "board.text.format", input: { id, from, to, mark, value } };
}

Deno.test("text format: bold is one change and one undo step, and redo sets it again", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [format("s1", 6, 11, "bold", true)]));
  assertEquals(done.type, "done");
  assertEquals(actor.board.block("s1")?.marks, [{ from: 6, to: 11, mark: "bold" }]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(present(agent.replica(BOARD), "replica").block("s1")?.marks, [
    { from: 6, to: 11, mark: "bold" },
  ]);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("s1")?.marks, undefined);
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.block("s1")?.marks, [{ from: 6, to: 11, mark: "bold" }]);
});

Deno.test("text format: undo after bold over part bold text puts back exactly what was", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [format("s1", 0, 5, "bold", true)]));
  await send(person.run(BOARD, [format("s1", 3, 9, "bold", true)]));
  await send(person.run(BOARD, [format("s1", 0, 11, "italic", true)]));
  // Undo takes back only the italic, then only the second bold.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("s1")?.marks, [{ from: 0, to: 9, mark: "bold" }]);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("s1")?.marks, [{ from: 0, to: 5, mark: "bold" }]);
});

Deno.test("text format: deleted bold text and a removed block come back with their marks", async () => {
  const { actor, person, send } = await setup();
  // A link over a run, half of it deleted, then the deletion undone.
  await send(person.run(BOARD, [format("s1", 6, 11, "link", "example.com")]));
  await send(
    person.run(BOARD, [{ command: "board.text.delete", input: { id: "s1", at: 4, length: 5 } }]),
  );
  assertEquals(actor.board.block("s1")?.text, "hellld");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("s1")?.marks, [
    { from: 6, to: 11, mark: "link", value: "https://example.com" },
  ]);
  // A text block's lines made a list, then the block removed and its removal undone.
  await send(
    person.run(BOARD, [{
      command: "board.text.list",
      input: { id: "t1", from: 4, to: 8, list: "ordered" },
    }]),
  );
  const before = actor.board.block("t1");
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "t1" } }]));
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("t1")?.lines, before?.lines);
  assertEquals(actor.board.block("t1")?.lines, [{ line: 1, list: "ordered" }, {
    line: 2,
    list: "ordered",
  }]);
});

Deno.test("text format: a list is one undo step, each line going back to its own format", async () => {
  const { actor, person, send } = await setup();
  const list = (from: number, to: number, kind: string | null, indent?: number): CommandCall => ({
    command: "board.text.list",
    input: { id: "t1", from, to, list: kind, ...(indent === undefined ? {} : { indent }) },
  });
  await send(person.run(BOARD, [list(0, 0, "bullet", 1)]));
  await send(person.run(BOARD, [list(0, 13, "ordered")]));
  assertEquals(actor.board.block("t1")?.lines, [
    { line: 0, list: "ordered", indent: 1 },
    { line: 1, list: "ordered" },
    { line: 2, list: "ordered" },
  ]);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("t1")?.lines, [{ line: 0, list: "bullet", indent: 1 }]);
});

Deno.test("text format: an undo of bold moves with text someone typed since, keeping theirs", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [format("s1", 6, 11, "bold", true)]));
  // The person's hold on the sticky ends when they pause, and the agent types.
  clock.advance(EDITING_IDLE_MS + 1);
  await send(
    agent.run(BOARD, [{ command: "board.text.insert", input: { id: "s1", at: 0, text: ">> " } }]),
  );
  clock.advance(EDITING_IDLE_MS + 1);
  const undone = await send(person.history(BOARD, "undo"));
  assertEquals(undone.type, "done", JSON.stringify(undone));
  assertEquals(actor.board.block("s1")?.text, ">> hello world");
  assertEquals(actor.board.block("s1")?.marks, undefined);
});

Deno.test("text format: bold and typing from two writers in turn leave every replica agreeing", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [format("s1", 0, 11, "bold", true)]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(
    agent.run(BOARD, [{ command: "board.text.insert", input: { id: "s1", at: 5, text: "," } }]),
  );
  clock.advance(BATCH_MS);
  await settle();
  const replicas = [
    actor.board,
    present(person.replica(BOARD), "p"),
    present(agent.replica(BOARD), "a"),
  ];
  for (const replica of replicas) {
    assertEquals(replica.block("s1")?.text, "hello, world");
    assertEquals(replica.block("s1")?.marks, actor.board.block("s1")?.marks);
  }
});

Deno.test("text format: what a kind does not take, a bad run or value, is refused by name", async () => {
  const { actor, person, agent, send, clock } = await setup();
  // Each call is sent alone by the agent and must come back refused.
  const refused = async (call: CommandCall) => {
    const answer = await send(agent.run(BOARD, [call]));
    assert(answer.type === "refused", JSON.stringify(call));
    return answer;
  };
  assertEquals((await refused(format("n1", 0, 1, "bold", true))).code, "bad_block");
  assertEquals((await refused(format("s1", 0, 1, "color", "red"))).code, "bad_block");
  assertEquals((await refused(format("s1", 0, 99, "bold", true))).code, "invalid");
  assertEquals((await refused(format("s1", 3, 3, "bold", true))).code, "invalid");
  assertEquals((await refused(format("s1", 5, 2, "bold", true))).code, "invalid");
  const link = await refused(format("s1", 0, 5, "link", "javascript:alert(1)"));
  assertEquals(link.code, "invalid");
  assert(link.message.endsWith("Only web and mail links are allowed"), link.message);
  assertEquals((await refused(format("s1", 0, 5, "link", true))).code, "invalid");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals((await refused(format("s1", 0, 5, word, true))).code, "invalid", word);
  }
  const list = { command: "board.text.list", input: { id: "s1", from: 0, to: 0, list: "bullet" } };
  assertEquals((await refused(list)).code, "bad_block");
  assertEquals(actor.board.block("s1")?.marks, undefined);
  // A person's bold over a block someone locked is refused like any change to it.
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["s1"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  assertEquals((await refused(format("s1", 0, 5, "bold", true))).code, "locked_block");
});

Deno.test("text format: typing sent with its marks carries exactly those", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [format("s1", 0, 11, "bold", true)]));
  await send(person.run(BOARD, [{
    command: "board.text.insert",
    input: { id: "s1", at: 11, text: "!?", marks: [{ from: 1, to: 2, mark: "italic" }] },
  }]));
  assertEquals(actor.board.block("s1")?.marks, [
    { from: 0, to: 11, mark: "bold" },
    { from: 12, to: 13, mark: "italic" },
  ]);
});

Deno.test("text rebase: a mark moves past typing before it, widens with typing inside, and shrinks with a deletion", () => {
  const mark = { action: "mark", id: "s1", from: 4, to: 8, mark: "bold", value: null } as const;
  const insert = (at: number, text: string) => ({ action: "insert", id: "s1", at, text } as const);
  const remove = (
    at: number,
    length: number,
  ) => ({ action: "delete", id: "s1", at, length } as const);
  assertEquals(rebaseOperations([mark], [insert(0, "xx")]), [{ ...mark, from: 6, to: 10 }]);
  assertEquals(rebaseOperations([mark], [insert(6, "xx")]), [{ ...mark, from: 4, to: 10 }]);
  assertEquals(rebaseOperations([mark], [insert(8, "xx")]), [mark]);
  assertEquals(rebaseOperations([mark], [remove(2, 4)]), [{ ...mark, from: 2, to: 4 }]);
  // A run deleted whole marks nothing, and is dropped.
  assertEquals(rebaseOperations([mark], [remove(3, 6)]), []);
  // Another block's typing passes it unchanged; a list keeps a run of no length, naming its line.
  assertEquals(rebaseOperations([mark], [{ ...insert(0, "xx"), id: "t1" }]), [mark]);
  const list = { action: "list", id: "s1", from: 4, to: 4, list: null } as const;
  assertEquals(rebaseOperations([list], [remove(2, 4)]), [{ ...list, from: 2, to: 2 }]);
});
