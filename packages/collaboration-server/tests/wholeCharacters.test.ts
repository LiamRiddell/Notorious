/**
 * @module
 * Text is edited by whole characters (#802): an edit whose position, or either end of its run,
 * falls inside a character that takes two UTF-16 units (an emoji, most of the world's rarer
 * scripts) is refused as `invalid` by name before anything reads the text there, and the server
 * keeps answering every writer. A message the server fails on in a way it did not foresee is
 * refused by name too, never left to stop the queue.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import { Board, BoardError } from "@notorious/model";
import type { BoardOperation, ServerMessage, Writer } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  OperationError,
  refuseCut,
  textRunOf,
  UNHANDLED_MESSAGE,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const EMOJI = "a\u{1F600}b";

/**
 * A board with one note holding `text`.
 */
function boardWith(text: string): Board {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10, text });
  return board;
}

/**
 * A server scheduling its work as the app's does (on the next turn), with `writers` subscribed
 * to one board holding a note of `text`, and a step that lets the queue and the clock run.
 */
async function serve(text: string, writers: readonly Writer[]) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, boardWith(text));
  const step = async () => {
    for (let round = 0; round < 3; round++) {
      await settle(50);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    clock.advance(BATCH_MS);
    await settle(50);
  };
  const clients: CollaborationClient[] = [];
  for (const writer of writers) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello(writer);
    await step();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await step();
    await subscribed;
    clients.push(client);
  }
  // The person's note is not being typed in, so an agent may edit it.
  clock.advance(EDITING_IDLE_MS + 1);
  const close = async () => {
    for (const client of clients) client.close();
    server.close();
    await step();
  };
  return { server, actor, clients, step, close };
}

/**
 * Sends a command and lets the server answer it.
 */
async function answer(
  client: CollaborationClient | undefined,
  operations: BoardOperation[],
  step: () => Promise<void>,
): Promise<ServerMessage> {
  assert(client !== undefined);
  const reply = client.command(BOARD, operations);
  await step();
  return await reply;
}

const WRITERS: readonly Writer[] = [{ kind: "person", name: "Ada" }, {
  kind: "agent",
  name: "Agent 1",
}];

Deno.test("whole characters: the run an edit works on, per action", () => {
  assertEquals(textRunOf({ action: "insert", id: "n", at: 3, text: "x" }), {
    id: "n",
    from: 3,
    to: 3,
  });
  assertEquals(textRunOf({ action: "delete", id: "n", at: 2, length: 4 }), {
    id: "n",
    from: 2,
    to: 6,
  });
  assertEquals(textRunOf({ action: "mark", id: "n", from: 1, to: 2, mark: "bold", value: true }), {
    id: "n",
    from: 1,
    to: 2,
  });
  assertEquals(textRunOf({ action: "move", id: "n", x: 1, y: 2 }), null);
});

Deno.test("whole characters: a position inside a character is refused, at either end", () => {
  const board = boardWith(EMOJI);
  for (
    const operation of [
      { action: "insert", id: "n1", at: 2, text: "X" },
      { action: "delete", id: "n1", at: 1, length: 1 },
      { action: "delete", id: "n1", at: 2, length: 2 },
      { action: "mark", id: "n1", from: 0, to: 2, mark: "bold", value: true },
    ] satisfies BoardOperation[]
  ) {
    const error = assertThrows(() => refuseCut(board, operation, 0), OperationError);
    assertEquals(error.reason, "invalid", JSON.stringify(operation));
    assertEquals(error.code, "board.operation-refused");
    assert(error.message.startsWith("edit 1: "), error.message);
  }
  // Whole characters, either side of the emoji, and the ends of the text.
  for (const at of [0, 1, 3, 4]) refuseCut(board, { action: "insert", id: "n1", at, text: "X" }, 0);
  refuseCut(board, { action: "delete", id: "n1", at: 1, length: 2 }, 0);
  refuseCut(board, { action: "move", id: "n1", x: 0, y: 0 }, 0);
});

Deno.test("whole characters: the board refuses a cut itself, for any caller", () => {
  const board = boardWith(EMOJI);
  assertEquals(board.textRunProblem("n1", 1, 3), null);
  assert(board.textRunProblem("n1", 2, 2) !== null);
  assertEquals(assertThrows(() => board.insertText("n1", 2, "X"), BoardError).problem, "bad_text");
  assertEquals(assertThrows(() => board.deleteText("n1", 2, 1), BoardError).problem, "bad_text");
  assertEquals(board.block("n1")?.text, EMOJI, "nothing changed");
  board.insertText("n1", 3, "X");
  board.deleteText("n1", 1, 2);
  assertEquals(board.block("n1")?.text, "aXb");
});

Deno.test("whole characters: an edit inside an emoji is refused and the server keeps answering", async () => {
  const { actor, clients, step, close } = await serve(EMOJI, WRITERS);
  const [person, agent] = clients;
  for (
    const operation of [
      { action: "insert", id: "n1", at: 2, text: "X" },
      { action: "delete", id: "n1", at: 1, length: 1 },
      { action: "delete", id: "n1", at: 2, length: 1 },
    ] satisfies BoardOperation[]
  ) {
    const reply = await answer(agent, [operation], step);
    assertEquals(reply.type === "refused" ? reply.code : reply.type, "invalid");
  }
  // Another writer, and the same one, are still answered. (A mark inside a character is
  // refused the same way; a note takes no marks, so the unit tests above cover it.)
  const added = await answer(person, [{
    action: "add",
    block: { id: "n2", kind: "note", x: 0, y: 0, w: 10, h: 10 },
  }], step);
  assertEquals(added.type, "done");
  assertEquals(
    (await answer(agent, [{ action: "insert", id: "n1", at: 3, text: "!" }], step)).type,
    "done",
  );
  assertEquals(actor.board.block("n1")?.text, "a\u{1F600}!b");
  await close();
});

Deno.test("whole characters: the agent's board.text.insert tool mid-emoji is refused by name", async () => {
  const { clients, step, close } = await serve(EMOJI, WRITERS);
  const [person, agent] = clients;
  assert(agent !== undefined);
  const run = agent.run(BOARD, [{
    command: "board.text.insert",
    input: { id: "n1", at: 2, text: "X" },
  }]);
  await step();
  const reply = await run;
  assertEquals(reply.type === "refused" ? reply.code : reply.type, "invalid");
  assert(
    reply.type === "refused" && !/utf-16|codepoint|eval_failed/i.test(reply.message),
    reply.type === "refused" ? reply.message : "",
  );
  assertEquals(
    (await answer(person, [{ action: "move", id: "n1", x: 5, y: 5 }], step)).type,
    "done",
  );
  await close();
});

Deno.test("whole characters: every position in hostile text is edited whole or refused, never broken", async () => {
  // Look-alike, direction-override, joined and astral characters together.
  const text = TEXT_EDGES.filter((edge) => edge.length < 40 && edge.isWellFormed()).join("") +
    "\u{1F468}‍\u{1F469}\u{1D400}";
  const { actor, clients, step, close } = await serve(text, WRITERS);
  const [, agent] = clients;
  let refused = 0;
  for (let at = 0; at <= text.length; at++) {
    const before = actor.board.block("n1")?.text ?? "";
    const reply = await answer(agent, [{ action: "insert", id: "n1", at, text: "|" }], step);
    const after = actor.board.block("n1")?.text ?? "";
    assert(after.isWellFormed(), `position ${at} left a broken character`);
    if (reply.type === "refused") {
      refused++;
      assertEquals(after, before, `a refused edit at ${at} changed the text`);
      continue;
    }
    // Undo the edit, so each position is tried on the same text.
    await answer(agent, [{ action: "delete", id: "n1", at, length: 1 }], step);
  }
  assert(refused > 0, "the astral characters have positions inside them");
  assertEquals(actor.board.block("n1")?.text, text);
  await close();
});

Deno.test("whole characters: a message the server fails on unforeseen is refused, and the queue goes on", async () => {
  const { actor, clients, step, close } = await serve("hello", WRITERS);
  const [person, agent] = clients;
  const command = actor.command.bind(actor);
  let failures = 1;
  // One command fails in a way nothing foresaw, as a bug in a future edit would.
  actor.command = (...args: Parameters<typeof actor.command>) => {
    if (failures-- > 0) throw new TypeError("Cannot read properties of undefined");
    command(...args);
  };
  const reply = await answer(agent, [{ action: "move", id: "n1", x: 1, y: 1 }], step);
  assertEquals(reply.type === "refused" ? [reply.code, reply.message] : reply.type, [
    "invalid",
    UNHANDLED_MESSAGE,
  ]);
  // The same writer, then another, are still answered.
  assertEquals(
    (await answer(agent, [{ action: "move", id: "n1", x: 2, y: 2 }], step)).type,
    "done",
  );
  const added = await answer(person, [{
    action: "add",
    block: { id: "n2", kind: "note", x: 0, y: 0, w: 10, h: 10 },
  }], step);
  assertEquals(added.type, "done");
  await close();
});
