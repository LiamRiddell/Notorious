/**
 * @module
 * Links through the board actor (#226, ADR-0119): `board.block.link` links many blocks of any kind
 * as one change and one undo step, in its normal form; the link reaches every replica; a block
 * added linked keeps it; a removed linked block comes back linked; null or blank text unlinks;
 * a block locked in place refuses it; and `javascript:`, `data:`, `file:`, hidden characters and
 * 10 KB are refused with invalid, leaving the board as it was.
 */
import "#sticky-kind";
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
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, two shapes a and b, a text block t
 * and a sticky s.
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
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 }),
    add({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100 }),
    add({ id: "t", kind: "textBlock", x: 0, y: 400, w: 180, h: 42, text: "Turn me" }),
    add({ id: "s", kind: "sticky", x: 800, y: 0, w: 220, h: 200 }),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * A call that links blocks.
 */
function link(ids: readonly string[], href: unknown): CommandCall {
  return { command: "board.block.link", input: { ids, href } };
}

/**
 * What each of `ids` links to, null for nothing.
 */
function links(board: Board | undefined, ids: readonly string[]): (string | null)[] {
  return ids.map((id) => board?.block(id)?.href ?? null);
}

Deno.test("link command: many blocks of any kind in one change, one undo, on every replica", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [link(["a", "t", "s"], "HTTPS://Example.com")]));
  assert(done.type === "done");
  assert(done.seq !== null);
  assertEquals(links(actor.board, ["a", "t", "s"]), Array(3).fill("https://example.com/"));
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(links(agent.replica(BOARD), ["a", "t", "s"]), Array(3).fill("https://example.com/"));
  await send(person.history(BOARD, "undo"));
  assertEquals(links(actor.board, ["a", "t", "s"]), [null, null, null]);
  await send(person.history(BOARD, "redo"));
  assertEquals(links(actor.board, ["s"]), ["https://example.com/"]);
  // The same link again changes nothing; null and blank text take it away.
  const again = await send(person.run(BOARD, [link(["s"], "https://example.com/")]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
  await send(person.run(BOARD, [link(["s"], null)]));
  assertEquals(links(actor.board, ["s"]), [null]);
  await send(person.run(BOARD, [link(["a"], "   ")]));
  assertEquals(links(actor.board, ["a"]), [null]);
});

Deno.test("link command: a block added linked keeps it; one removed comes back linked", async () => {
  const { actor, person, send } = await setup();
  const href = "notorious://boards/01JB8Q00000000000000000BRD/blocks/a";
  await send(person.run(BOARD, [add({ id: "c", kind: "note", x: 0, y: 0, w: 320, h: 180, href })]));
  assertEquals(links(actor.board, ["c"]), [href]);
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "c" } }]));
  await send(person.history(BOARD, "undo"));
  assertEquals(links(actor.board, ["c"]), [href]);
});

Deno.test("hostile: addresses no block may hold are refused, leaving the board as it was", async () => {
  const { actor, agent, send } = await setup();
  // Each address no block may hold is refused with invalid, before any edit.
  const refusedLinks = [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///C:/Windows",
    "https://user:pass@example.com",
    "https://exa\u200Bmple.com",
    "x".repeat(10_000),
    42,
  ];
  for (const href of refusedLinks) {
    const refused = await send(agent.run(BOARD, [link(["a"], href)]));
    assert(refused.type === "refused", String(href).slice(0, 40));
    assertEquals(refused.code, "invalid", String(href).slice(0, 40));
  }
  const added = await send(
    agent.run(BOARD, [
      add({ id: "x", kind: "note", x: 0, y: 0, w: 1, h: 1, href: "javascript:x" }),
    ]),
  );
  assert(added.type === "refused");
  for (const ids of [[], ["a", "a"], ["gone"]]) {
    const refused = await send(agent.run(BOARD, [link(ids, "https://example.com")]));
    assert(refused.type === "refused", JSON.stringify(ids));
  }
  assertEquals(links(actor.board, ["a"]), [null]);
  assertEquals(actor.board.hasBlock("x"), false);
});

Deno.test("link command: a block locked in place refuses a link, naming who locked it", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["a"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const refused = await send(agent.run(BOARD, [link(["a"], "https://example.com")]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assert(refused.message.includes("Sam"), refused.message);
  assertEquals(links(actor.board, ["a"]), [null]);
});
