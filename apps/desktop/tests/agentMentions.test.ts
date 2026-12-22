/**
 * @module
 * Agent mentions through the board actor (#208, ADR-0192 addendum): a comment or a reply that
 * names an agent sends that agent's connection a `mentioned` message after the batch that holds
 * it, and no one else; the writer is never told of their own message; a person named, an agent
 * that is not connected and an edit that adds a mention send nothing; a change to a comment is
 * marked `comments` in its commit and a block edit is not.
 * The comment commands are the comments plugin's (`@notorious/plugin-comments`), handed to the
 * server as the app's board worker hands them (ADR-0364).
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall, MentionedMessage, ServerMessage } from "@notorious/protocol";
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
const AGENT_SCOUT = { kind: "agent", name: "Scout" };

/**
 * A board with a person and two agents subscribed; `heard` holds what each was sent.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  server.openBoard(BOARD, Board.create());
  const heard = new Map<string, ServerMessage[]>();
  const clients = new Map<string, CollaborationClient>();
  const writers = [["Sam", "person"], ["Scout", "agent"], ["Builder", "agent"]] as const;
  for (const [name, kind] of writers) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    heard.set(name, []);
    client.listen((message) => void heard.get(name)?.push(message));
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.set(name, client);
  }
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  // Lets any batch still waiting go out and be heard.
  const drain = async () => {
    await settle();
    clock.advance(BATCH_MS * 2);
    await settle();
  };
  const writer = (name: string) => present(clients.get(name), name);
  return { send, writer, heard, drain };
}

/**
 * Starts thread `id` on the board with `text`.
 */
function start(id: string, text: string, mentions: unknown[] = []): CommandCall {
  return {
    command: "board.comment.add",
    input: { id, anchor: { type: "board", x: 10, y: 20 }, text, mentions },
  };
}

/**
 * The `mentioned` messages `name` was sent.
 */
function mentionsHeard(heard: Map<string, ServerMessage[]>, name: string): MentionedMessage[] {
  return (heard.get(name) ?? []).flatMap((message) =>
    message.type === "mentioned" ? [message] : []
  );
}

Deno.test("agent mentions: a comment naming an agent tells that agent and no one else", async () => {
  const { send, writer, heard, drain } = await setup();
  await send(writer("Sam").run(BOARD, [start("t1", "@Scout please check this", [AGENT_SCOUT])]));
  await drain();
  const scout = mentionsHeard(heard, "Scout");
  assertEquals(scout.length, 1);
  assertEquals(scout[0]?.board, BOARD);
  assertEquals(scout[0]?.thread, "t1");
  assertEquals(scout[0]?.author, { kind: "person", name: "Sam" });
  assertEquals(scout[0]?.text, "@Scout please check this");
  assert((scout[0]?.at ?? 0) >= 0);
  assertEquals(mentionsHeard(heard, "Builder"), []);
  assertEquals(mentionsHeard(heard, "Sam"), []);
});

Deno.test("agent mentions: a reply by an agent tells the agent it names, not the one who wrote it", async () => {
  const { send, writer, heard, drain } = await setup();
  await send(writer("Sam").run(BOARD, [start("t1", "Thoughts?")]));
  await send(
    writer("Builder").run(BOARD, [{
      command: "board.comment.reply",
      input: {
        thread: "t1",
        text: "@Scout and @Builder, done",
        mentions: [AGENT_SCOUT, { kind: "agent", name: "Builder" }],
      },
    }]),
  );
  await drain();
  assertEquals(mentionsHeard(heard, "Scout").length, 1);
  assertEquals(mentionsHeard(heard, "Scout")[0]?.author, { kind: "agent", name: "Builder" });
  // Naming themself tells the writer nothing.
  assertEquals(mentionsHeard(heard, "Builder"), []);
});

Deno.test("agent mentions: a person, an absent agent and a comment naming no one send nothing", async () => {
  const { send, writer, heard, drain } = await setup();
  await send(
    writer("Scout").run(BOARD, [start("t1", "@Sam done", [{ kind: "person", name: "Sam" }])]),
  );
  await send(
    writer("Sam").run(BOARD, [start("t2", "@Nobody here", [{ kind: "agent", name: "Nobody" }])]),
  );
  await send(writer("Sam").run(BOARD, [start("t3", "No one named")]));
  await drain();
  for (const name of ["Sam", "Scout", "Builder"]) assertEquals(mentionsHeard(heard, name), []);
});

Deno.test("agent mentions: rewriting a message to add a mention tells no one", async () => {
  const { send, writer, heard, drain } = await setup();
  await send(writer("Sam").run(BOARD, [start("t1", "Plain")]));
  await send(
    writer("Sam").run(BOARD, [{
      command: "board.comment.edit",
      input: { thread: "t1", message: "x", text: "Now @Scout", mentions: [AGENT_SCOUT] },
    }]),
  );
  await drain();
  assertEquals(mentionsHeard(heard, "Scout"), []);
});

Deno.test("agent mentions: a comment change is marked in its commit, a block edit is not", async () => {
  const { send, writer, heard, drain } = await setup();
  await send(writer("Sam").run(BOARD, [start("t1", "Hello")]));
  await send(
    writer("Sam").run(BOARD, [{
      command: "board.block.add",
      input: { block: { id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 100 } },
    }]),
  );
  await drain();
  const commits = (heard.get("Scout") ?? []).flatMap((message) =>
    message.type === "changes" ? message.commits : []
  );
  assertEquals(commits.map((commit) => commit.comments === true), [true, false]);
  assert(commits.every((commit) => commit.comments === undefined || commit.comments === true));
});
