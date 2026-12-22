/**
 * @module
 * The calls an import makes for a file's comments (#208, ADR-0212), run through the board actor:
 * the threads start pinned to the imported block and line, replies land in the order written when
 * each round is its own change, a resolve is last and holds, the author of every message is the
 * importer's session whatever the text says, and an `@` made full-width mentions nobody even when
 * a known writer has that name. The calls are the shape `importCalls` makes (the app's
 * `importComments.test.ts` pins that side).
 * The comment commands are the comments plugin's (`@notorious/plugin-comments`), handed to the
 * server as the app's board worker hands them (ADR-0364).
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

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board and an importer and a second writer, `Ben`, who has written here.
 */
async function setup() {
  // A clock the test moves, a server with the board, then two connected writers.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const [at, name] of ["Sam", "Ben"].entries()) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: at === 0 ? "person" : "agent", name });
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
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  return { actor, importer: present(clients[0]), writer: present(clients[1]), send };
}

/**
 * A call of command `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

Deno.test("imported comments: threads, replies in order and a resolve, all posted by the importer", async () => {
  const { actor, importer, writer, send } = await setup();
  // Ben writes once so that he is a known writer a mention could name.
  await send(writer.run(BOARD, [
    call("board.comment.add", { id: "known", anchor: { type: "board", x: 0, y: 0 }, text: "Hi" }),
  ]));
  const added = await send(importer.run(BOARD, [
    call("board.block.add", { block: { id: "b1", kind: "sticky", x: 0, y: 0, w: 200, h: 100 } }),
    call("board.block.add", { block: { id: "b2", kind: "sticky", x: 400, y: 0, w: 200, h: 100 } }),
  ]));
  assert(added.type === "done", JSON.stringify(added));
  const line = await send(importer.run(BOARD, [
    call("board.connector.add", { id: "c1", from: "b1", to: "b2", style: { shape: "straight" } }),
  ]));
  assert(line.type === "done", JSON.stringify(line));
  const rounds: CommandCall[][] = [
    [
      call("board.comment.add", {
        id: "m1",
        anchor: { type: "block", block: "b1", x: 0.5, y: 0.25 },
        text: "Ana (person, 2026-10-14 09:30 UTC):\nOne ＠Ben",
      }),
      call("board.comment.add", {
        id: "m2",
        anchor: { type: "connector", connector: "c1", along: 0.3 },
        text: "Ben (agent, 2026-10-14 10:00 UTC):\nOn the line",
      }),
    ],
    [call("board.comment.reply", { thread: "m1", text: "Ben (agent):\nTwo" })],
    [call("board.comment.reply", { thread: "m1", text: "Ana (person):\nThree" })],
    [call("board.comment.resolve", { thread: "m1" })],
  ];
  for (const round of rounds) {
    const done = await send(importer.run(BOARD, round));
    assert(done.type === "done", JSON.stringify(done));
  }
  const first = present(actor.board?.comment("m1"));
  assertEquals(first.anchor, { type: "block", block: "b1", x: 0.5, y: 0.25 });
  assertEquals(first.messages.map((message) => message.text.split("\n")[1]), [
    "One ＠Ben",
    "Two",
    "Three",
  ]);
  // Every message is the importer's, whoever the heading says wrote it.
  const authors = first.messages.map((message) => `${message.author.kind}:${message.author.name}`);
  assertEquals(authors, ["person:Sam", "person:Sam", "person:Sam"]);
  assertEquals(first.createdBy, { kind: "person", name: "Sam" });
  // The full-width sign mentions nobody, though Ben is a known writer.
  assertEquals(first.messages[0]?.mentions, []);
  assertEquals(first.resolved?.by, { kind: "person", name: "Sam" });
  assertEquals(actor.board?.comment("m2")?.anchor.type, "connector");
});

Deno.test("imported comments: the same text with a plain @ would have mentioned Ben", async () => {
  const { actor, importer, writer, send } = await setup();
  await send(writer.run(BOARD, [
    call("board.comment.add", { id: "known", anchor: { type: "board", x: 0, y: 0 }, text: "Hi" }),
  ]));
  await send(importer.run(BOARD, [
    call("board.comment.add", { id: "t1", anchor: { type: "board", x: 0, y: 0 }, text: "x @Ben" }),
  ]));
  assertEquals(actor.board?.comment("t1")?.messages[0]?.mentions, [{ kind: "agent", name: "Ben" }]);
});
