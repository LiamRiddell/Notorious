/**
 * @module
 * Removing frames and keeping what they hold through the board actor (#142, ADR-0093):
 * `board.frame.unwrap` takes the frames away, leaves every block they held in place on the frame
 * around them or the board, as one change that one undo brings back, nested frames in either
 * order; a block that is not a frame, a missing one, malformed lists and a frame locked in place
 * are refused, the board left as it was. The command is the frames plugin's
 * (`@notorious/plugin-frames`), handed to the server as the app's board worker hands them
 * (ADR-0387); removal with `board.block.remove` is the core's
 * (`packages/collaboration-server/tests/frameRemoval.test.ts`).
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000DFX";

/**
 * A server with one board, a person (Ana) and an agent subscribed. Frame f1 holds sticky a, note
 * b and frame f2, which holds stickies c and d; note n sits outside. Connectors: ab inside f1,
 * bn from b out to n, cn from c out to n, and f1n from the frame itself to n.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["agent", "Research agent"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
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
  // The person makes the board; their editing locks end before the test begins.
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add("f1", "frame", 0, 0, 1_200),
    add("a", "sticky", 50, 50, 200, "f1"),
    add("b", "note", 300, 50, 200, "f1"),
    add("f2", "frame", 100, 400, 600, "f1"),
    add("c", "sticky", 150, 450, 200, "f2"),
    add("d", "sticky", 400, 450, 200, "f2"),
    add("n", "note", 3_000, 0, 300),
    connect("ab", "a", "b"),
    connect("bn", "b", "n"),
    connect("cn", "c", "n"),
    connect("f1n", "f1", "n"),
    { command: "board.text.insert", input: { id: "b", at: 0, text: "Plan" } },
  ]));
  const idle = () => clock.advance(EDITING_IDLE_MS + 1);
  idle();
  return { actor, person, agent, send, clock, idle };
}

/**
 * A call that adds a square block.
 */
function add(
  id: string,
  kind: string,
  x: number,
  y: number,
  size: number,
  parent?: string,
): CommandCall {
  const block = { id, kind, x, y, w: size, h: size, ...(parent === undefined ? {} : { parent }) };
  return { command: "board.block.add", input: { block } };
}

/**
 * A call that connects two blocks.
 */
function connect(id: string, from: string, to: string): CommandCall {
  return { command: "board.connector.add", input: { id, from, to } };
}

/**
 * Everything the board holds, blocks and connectors, sorted, to compare a board before and after.
 */
function snapshot(board: Board | undefined): string {
  if (board === undefined) return "";
  // The author is the last writer, so a restore stamps the writer who restored it.
  const blocks = [...board.blocks().values()].map(({ author: _author, ...rest }) => rest).sort((
    x,
    y,
  ) => x.id.localeCompare(y.id));
  const connectors = [...board.connectors().values()].sort((x, y) => x.id.localeCompare(y.id));
  return JSON.stringify({ blocks, connectors });
}

/**
 * The ids of the blocks and of the connectors on a board, sorted.
 */
function ids(board: Board | undefined): [string[], string[]] {
  if (board === undefined) return [[], []];
  return [[...board.blocks().keys()].sort(), [...board.connectors().keys()].sort()];
}

Deno.test("frame unwrap: frames go, what they held stays in place, and one undo brings them back", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const before = snapshot(actor.board);
  const done = await send(person.run(BOARD, [{
    command: "board.frame.unwrap",
    input: { ids: ["f1"] },
  }]));
  assertEquals(done.type, "done");
  assertEquals(ids(actor.board), [["a", "b", "c", "d", "f2", "n"], ["ab", "bn", "cn"]]);
  assertEquals([actor.board.block("a")?.parent, actor.board.block("f2")?.parent], [null, null]);
  assertEquals(actor.board.block("c")?.parent, "f2");
  assertEquals([actor.board.block("a")?.x, actor.board.block("a")?.y], [50, 50]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(snapshot(agent.replica(BOARD)), snapshot(actor.board));
  await send(person.history(BOARD, "undo"));
  assertEquals(snapshot(actor.board), before);
  // A nested pair unwrapped together, inner listed first or last, leaves every card on the board.
  for (const order of [["f1", "f2"], ["f2", "f1"]]) {
    await send(person.run(BOARD, [{ command: "board.frame.unwrap", input: { ids: order } }]));
    assertEquals(ids(actor.board)[0], ["a", "b", "c", "d", "n"]);
    assert(["a", "b", "c", "d"].every((id) => actor.board.block(id)?.parent === null));
    await send(person.history(BOARD, "undo"));
    assertEquals(snapshot(actor.board), before);
  }
});

Deno.test("frame unwrap: a block that is not a frame, or a frame locked in place, is refused", async () => {
  const { actor, person, agent, send, idle } = await setup();
  // A note among the frames, a missing block and malformed lists change nothing.
  const before = snapshot(actor.board);
  const note = await send(agent.run(BOARD, [{
    command: "board.frame.unwrap",
    input: { ids: ["f1", "b"] },
  }]));
  assert(note.type === "refused");
  assertEquals(note.code, "bad_block");
  const missing = await send(agent.run(BOARD, [{
    command: "board.frame.unwrap",
    input: { ids: ["gone"] },
  }]));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  for (const input of [{ ids: [] }, { ids: ["f1", "f1"] }, { ids: "f1" }, { ids: ["__proto__"] }]) {
    const refused = await send(agent.run(BOARD, [{ command: "board.frame.unwrap", input }]));
    assert(refused.type === "refused", JSON.stringify(input));
  }
  assertEquals(snapshot(actor.board), before);
  // A frame locked in place refuses it, since unwrapping removes the frame.
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["f2"] } }]));
  idle();
  const locked = await send(agent.run(BOARD, [{
    command: "board.frame.unwrap",
    input: { ids: ["f2"] },
  }]));
  assert(locked.type === "refused");
  assertEquals(locked.code, "locked_block");
  assertEquals(actor.board.hasBlock("f2"), true);
  assertEquals(ids(actor.board), ids(Board.open(actor.board.document)));
});
