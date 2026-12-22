/**
 * @module
 * Link cards through the board actor (#181, ADR-0120): a card added with its address reaches every
 * replica; one added without it, by a command or a raw edit, is refused with `bad_block` naming
 * `href`; taking its address away is refused the same way, by `board.block.link` with null or blank
 * text and by a raw `link` edit, leaving it as it was; another address replaces it in one undo
 * step; a removed card comes back with its address; and a quick add beside one copies it.
 */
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
import { CONNECTORS_REGISTRY } from "#connectors-registry";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board and an agent subscribed, holding the link card c.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: CONNECTORS_REGISTRY });
  const actor = server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const agent = new CollaborationClient(clientEnd);
  const hello = agent.hello({ kind: "agent", name: "Agent 1" });
  await settle();
  await hello;
  const subscribed = agent.subscribe(BOARD);
  await settle();
  await subscribed;
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const made = await send(agent.run(BOARD, [card("c", "HTTPS://Example.com/plan")]));
  assert(made.type === "done");
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, agent, send, clock };
}

/**
 * A call that adds link card `id`, with `href` when given.
 */
function card(id: string, href?: string): CommandCall {
  const block = { id, kind: "linkCard", x: 0, y: 0, w: 320, h: 80 };
  return {
    command: "board.block.add",
    input: { block: href === undefined ? block : { ...block, href } },
  };
}

/**
 * A call that links blocks.
 */
function link(ids: readonly string[], href: unknown): CommandCall {
  return { command: "board.block.link", input: { ids, href } };
}

Deno.test("link card: added with its address, on every replica", async () => {
  const { actor, agent } = await setup();
  assertEquals(actor.board.block("c")?.href, "https://example.com/plan");
  assertEquals(agent.replica(BOARD)?.block("c")?.href, "https://example.com/plan");
  assertEquals(actor.board.block("c")?.kind, "linkCard");
});

Deno.test("hostile: a link card without its address is refused, by command or by edit", async () => {
  const { actor, agent, send } = await setup();
  const command = await send(agent.run(BOARD, [card("d")]));
  assert(command.type === "refused");
  assertEquals(command.code, "bad_block");
  assert(command.message.includes("href"), command.message);
  const raw = await send(agent.command(BOARD, [{
    action: "add",
    block: { id: "d", kind: "linkCard", x: 0, y: 0, w: 320, h: 80 },
  }]));
  assert(raw.type === "refused");
  assertEquals(raw.code, "bad_block");
  assert(raw.message.includes("needs its address"), raw.message);
  assertEquals(actor.board.block("d"), undefined);
});

Deno.test("hostile: a link card keeps its address whatever takes it away", async () => {
  const { actor, agent, send } = await setup();
  for (const href of [null, "", "   "]) {
    const refused = await send(agent.run(BOARD, [link(["c"], href)]));
    assert(refused.type === "refused", JSON.stringify(href));
    assertEquals(refused.code, "invalid");
    assert(refused.message.includes("keeps its address"), refused.message);
  }
  const raw = await send(agent.command(BOARD, [{ action: "link", id: "c", href: null }]));
  assert(raw.type === "refused");
  assertEquals(raw.code, "bad_block");
  assertEquals(actor.board.block("c")?.href, "https://example.com/plan");
});

Deno.test("link card: another address replaces it, one undo brings it back", async () => {
  const { actor, agent, send, clock } = await setup();
  const changed = await send(agent.run(BOARD, [link(["c"], "mailto:sam@example.com")]));
  assert(changed.type === "done");
  assertEquals(actor.board.block("c")?.href, "mailto:sam@example.com");
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.history(BOARD, "undo"));
  assertEquals(actor.board.block("c")?.href, "https://example.com/plan");
  // A removed card comes back with its address.
  clock.advance(EDITING_IDLE_MS + 1);
  const removed = await send(agent.run(BOARD, [{
    command: "board.block.remove",
    input: { id: "c" },
  }]));
  assert(removed.type === "done");
  assertEquals(actor.board.block("c"), undefined);
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.history(BOARD, "undo"));
  assertEquals(actor.board.block("c")?.href, "https://example.com/plan");
});

Deno.test("link card: a quick add beside one stands for the same address", async () => {
  const { actor, agent, send } = await setup();
  const added = await send(agent.run(BOARD, [{
    command: "board.block.add_connected",
    input: { id: "c", side: "right" },
  }]));
  assert(added.type === "done", added.type === "refused" ? added.message : "");
  const copy = present(present(added.created)[0]);
  assertEquals(actor.board.block(copy)?.kind, "linkCard");
  assertEquals(actor.board.block(copy)?.href, "https://example.com/plan");
});
