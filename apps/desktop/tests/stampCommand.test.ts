/**
 * @module
 * Stamps through the board actor (#1310, ADR-0330): `board.block.add` with `kind: "stamp"` is the
 * MCP tool that places one, on every replica, with who placed it written by the server; a stamp
 * of a name no build knows, a look-alike name, an emoji given as a name or a prototype word is
 * refused with `bad_style` naming the field, by a command or a raw edit, and adds nothing; a turn
 * is refused by name; `board.block.style` changes which stamp it is in one undo step; and Select
 * similar finds the stamps of the same stamp only. The stamp's definition is the stamps plugin's
 * model part (ADR-0368), joined here as the app joins it in every board worker.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { stampOf } from "@notorious/plugin-stamps/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board and an agent subscribed, holding a thumbs up a and a heart h.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const agent = new CollaborationClient(clientEnd);
  const hello = agent.hello({ kind: "agent", name: "Scout" });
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
  const made = await send(agent.run(BOARD, [stamp("a", 0), stamp("h", 60, "heart")]));
  assert(made.type === "done", made.type === "refused" ? made.message : "");
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, agent, send, clock };
}

/**
 * A call that places stamp `id` at `x`, of `name` when given.
 */
function stamp(id: string, x: number, name?: unknown): CommandCall {
  const block = { id, kind: "stamp", x, y: 0, w: 48, h: 48 };
  return {
    command: "board.block.add",
    input: { block: name === undefined ? block : { ...block, style: { stamp: name } } },
  };
}

Deno.test("stamp: placed by board.block.add on every replica, with who placed it", async () => {
  const { actor, agent } = await setup();
  assertEquals(actor.board.block("a")?.kind, "stamp");
  assertEquals(stampOf(actor.board.block("a") ?? { style: {} }), "thumbs_up");
  assertEquals(stampOf(agent.replica(BOARD)?.block("h") ?? { style: {} }), "heart");
  const created = actor.board.block("h")?.created;
  assertEquals([created?.kind, created?.name], ["agent", "Scout"]);
});

Deno.test("hostile: a stamp no build knows is refused by name and adds nothing", async () => {
  const { actor, agent, send } = await setup();
  // A Cyrillic e in heart, an emoji as a name, capitals, a number and prototype words, by command.
  const lookAlike = `h${String.fromCodePoint(0x435)}art`;
  const emoji = String.fromCodePoint(0x2764, 0xfe0f);
  for (const name of ["unicorn", lookAlike, emoji, "HEART", 7, ...PROTOTYPE_WORDS]) {
    const refused = await send(agent.run(BOARD, [stamp("x", 120, name)]));
    assert(refused.type === "refused", String(name));
    assert(["bad_style", "invalid"].includes(refused.code), `${String(name)}: ${refused.code}`);
    assert(refused.message.includes("stamp"), refused.message);
    assertEquals(actor.board.block("x"), undefined);
  }
  // The same by a raw edit, which the board refuses by the kind's declaration.
  const raw = await send(agent.command(BOARD, [{
    action: "add",
    block: {
      id: "x",
      kind: "stamp",
      x: 0,
      y: 0,
      w: 48,
      h: 48,
      style: JSON.parse('{"stamp":"unicorn"}'),
    },
  }]));
  assert(raw.type === "refused");
  assertEquals(actor.board.block("x"), undefined);
});

Deno.test("hostile: a stamp never turns, and takes no fill", async () => {
  const { actor, agent, send } = await setup();
  const turned = await send(agent.command(BOARD, [{ action: "rotate", id: "a", rotation: 30 }]));
  assert(turned.type === "refused");
  assert(turned.message.includes("stamp"), turned.message);
  const filled = await send(agent.run(BOARD, [{
    command: "board.block.style",
    input: { ids: ["a"], patch: { fill: "red" } },
  }]));
  assert(filled.type === "refused");
  assertEquals(actor.board.block("a")?.rotation, undefined);
  assertEquals(actor.board.block("a")?.style.fill, undefined);
});

Deno.test("stamp: board.block.style changes which stamp it is, one undo brings it back", async () => {
  const { actor, agent, send, clock } = await setup();
  const changed = await send(agent.run(BOARD, [{
    command: "board.block.style",
    input: { ids: ["a"], patch: { stamp: "number_3" } },
  }]));
  assert(changed.type === "done", changed.type === "refused" ? changed.message : "");
  assertEquals(stampOf(actor.board.block("a") ?? { style: {} }), "number_3");
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.history(BOARD, "undo"));
  assertEquals(stampOf(actor.board.block("a") ?? { style: {} }), "thumbs_up");
});

Deno.test("stamp: Select similar finds the stamps of the same stamp only", async () => {
  const { agent, send } = await setup();
  const more = await send(agent.run(BOARD, [stamp("b", 120), stamp("c", 180, "heart")]));
  assert(more.type === "done");
  const picked = await send(agent.select(BOARD, "board.selection.set", { ids: ["a"] }));
  assert(picked.type === "selected", JSON.stringify(picked));
  const similar = await send(agent.select(BOARD, "board.selection.similar", {}));
  assert(similar.type === "selected", JSON.stringify(similar));
  assertEquals([...similar.selection].sort(), ["a", "b"]);
});
