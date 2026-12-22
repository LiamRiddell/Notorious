/**
 * @module
 * A duplicate and a paste carry a block's reactions through the board actor (#894, ADR-0184), and
 * the board names who reacted: a duplicate copies the reactions the original holds with their
 * reactors, a paste of a copy does the same while the original is on the board, and a paste whose
 * original is gone, or that a hostile client made up, keeps only the reactions of the one who
 * pastes. No call makes another person or agent react. Adversarial: a forged fragment, a fragment
 * naming a block that exists on another board, `board.block.add` refusing reactions in its input,
 * undo taking a copy and its reactions away together, a locked original, a copy of many reacted
 * blocks as one change, and blocks named like inherited properties.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present } from "#test-kit";
import { Board, fragmentOf, plainFragmentSource } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000CRX";
const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";
const PARTY = "\u{1F389}";

/**
 * A server with one board, the people Ana and Bo and the agent Scout subscribed, and a sticky s1
 * that Ana and Scout reacted to with a thumbs up and Bo with a heart.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["person", "Bo"], ["agent", "Scout"]] as const) {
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
  // A request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  const ana = present(clients[0], "ana");
  const bo = present(clients[1], "bo");
  const scout = present(clients[2], "scout");
  const made = await send(ana.run(BOARD, [
    add("s1", 0),
    add("constructor", 400),
    react("s1", THUMBS_UP),
  ]));
  assert(made.type === "done", JSON.stringify(made));
  await send(scout.run(BOARD, [react("s1", THUMBS_UP)]));
  await send(bo.run(BOARD, [react("s1", HEART)]));
  return { actor, ana, bo, scout, send };
}

/**
 * A call adding a sticky `id` at `x`.
 */
function add(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200 } },
  };
}

/**
 * A call that turns `emoji` on for block `id`.
 */
function react(id: string, emoji: string): CommandCall {
  return { command: "board.block.react", input: { id, emoji, on: true } };
}

/**
 * Who reacted with `emoji` on block `id`, as `kind:name`.
 */
function whoReacted(actor: { board: Board | null }, id: string, emoji: string): string[] {
  const found = actor.board?.block(id)?.reactions?.find((one) => one.emoji === emoji);
  return (found?.by ?? []).map((who) => `${who.kind}:${who.name}`);
}

/**
 * The blocks of the board other than the ones set up, newest ids first.
 */
function copiesOf(actor: { board: Board | null }): string[] {
  return [...(actor.board?.blocks().keys() ?? [])].filter((id) =>
    id !== "s1" && id !== "constructor"
  );
}

/**
 * The paste call for a fragment of block `id` as the board holds it, with its fields set by
 * `alter`.
 */
function pasteOf(
  actor: { board: Board | null },
  id: string,
  alter: (fragment: Record<string, unknown>) => Record<string, unknown> = (same) => same,
): CommandCall {
  const board = actor.board;
  assert(board !== null);
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), [id], BOARD);
  assert(made.ok);
  const fragment: Record<string, unknown> = JSON.parse(JSON.stringify(made.fragment));
  return {
    command: "board.blocks.paste",
    input: { fragment: alter(fragment), at: { x: 900, y: 0 } },
  };
}

Deno.test("carried reactions: a duplicate keeps every reactor of the original, whoever duplicates", async () => {
  const { actor, bo, send } = await setup();
  const done = await send(bo.run(BOARD, [{
    command: "board.block.duplicate",
    input: { blocks: ["s1"] },
  }]));
  assert(done.type === "done", JSON.stringify(done));
  const [copy] = copiesOf(actor);
  assert(copy !== undefined);
  assertEquals(whoReacted(actor, copy, THUMBS_UP), ["agent:Scout", "person:Ana"]);
  assertEquals(whoReacted(actor, copy, HEART), ["person:Bo"]);
  assertEquals(
    actor.board?.block(copy)?.reactions,
    actor.board?.block("s1")?.reactions,
    "the copy reads the same as the original",
  );
});

Deno.test("carried reactions: a paste of a copy keeps them while the original is on the board", async () => {
  const { actor, scout, send } = await setup();
  const done = await send(scout.run(BOARD, [pasteOf(actor, "s1")]));
  assert(done.type === "done", JSON.stringify(done));
  const [copy] = copiesOf(actor);
  assert(copy !== undefined);
  assertEquals(whoReacted(actor, copy, THUMBS_UP), ["agent:Scout", "person:Ana"]);
  assertEquals(whoReacted(actor, copy, HEART), ["person:Bo"]);
});

Deno.test("carried reactions: a paste whose original is gone keeps only the paster's own", async () => {
  const { actor, ana, bo, send } = await setup();
  const call = pasteOf(actor, "s1");
  await send(ana.run(BOARD, [{ command: "board.block.remove", input: { id: "s1" } }]));
  const done = await send(bo.run(BOARD, [call]));
  assert(done.type === "done", JSON.stringify(done));
  const [copy] = copiesOf(actor);
  assert(copy !== undefined);
  assertEquals(whoReacted(actor, copy, HEART), ["person:Bo"], "Bo's own heart");
  assertEquals(whoReacted(actor, copy, THUMBS_UP), [], "Ana's and Scout's are not made for them");
});

Deno.test("carried reactions: a fragment made up to name Ana makes no reaction for her", async () => {
  const { actor, scout, send } = await setup();
  const forged = pasteOf(actor, "s1", (fragment) => {
    const blocks = fragment["blocks"];
    assert(Array.isArray(blocks));
    return {
      ...fragment,
      blocks: blocks.map((block) => ({
        ...block,
        id: "made-up",
        reactions: [
          { emoji: PARTY, by: [{ kind: "person", name: "Ana" }, { kind: "person", name: "Bo" }] },
          { emoji: HEART, by: [{ kind: "agent", name: "Scout" }, { kind: "person", name: "Ana" }] },
        ],
      })),
    };
  });
  const done = await send(scout.run(BOARD, [forged]));
  assert(done.type === "done", JSON.stringify(done));
  const [copy] = copiesOf(actor);
  assert(copy !== undefined);
  assertEquals(whoReacted(actor, copy, PARTY), [], "neither Ana's nor Bo's");
  assertEquals(whoReacted(actor, copy, HEART), ["agent:Scout"], "only Scout's own");
});

Deno.test("carried reactions: a fragment may name a block that is there, which vouches only for what it holds", async () => {
  const { actor, scout, send } = await setup();
  const claims = pasteOf(actor, "s1", (fragment) => {
    const blocks = fragment["blocks"];
    assert(Array.isArray(blocks));
    // The id of the real sticky, with a reaction Ana never made to it.
    return {
      ...fragment,
      blocks: blocks.map((block) => ({
        ...block,
        reactions: [{ emoji: PARTY, by: [{ kind: "person", name: "Ana" }] }, ...block.reactions],
      })),
    };
  });
  await send(scout.run(BOARD, [claims]));
  const [copy] = copiesOf(actor);
  assert(copy !== undefined);
  assertEquals(whoReacted(actor, copy, PARTY), []);
  assertEquals(whoReacted(actor, copy, THUMBS_UP), ["agent:Scout", "person:Ana"]);
});

Deno.test("carried reactions: board.block.add takes no reactions in its input", async () => {
  const { actor, scout, send } = await setup();
  const claimed = [{ emoji: THUMBS_UP, by: [{ kind: "person", name: "Ana" }] }];
  const block = { id: "sneaky", kind: "sticky", x: 0, y: 400, w: 100, h: 100 };
  const refused = await send(scout.run(BOARD, [{
    command: "board.block.add",
    input: { block: { ...block, reactions: claimed, reactionsOf: "s1" } },
  }]));
  assert(refused.type === "refused", JSON.stringify(refused));
  assertEquals(actor.board?.block("sneaky"), undefined);
});

Deno.test("carried reactions: an undo takes the copy and its reactions away together, a redo brings them back", async () => {
  const { actor, ana, send } = await setup();
  await send(ana.run(BOARD, [{ command: "board.block.duplicate", input: { blocks: ["s1"] } }]));
  assertEquals(copiesOf(actor).length, 1);
  await send(ana.history(BOARD, "undo"));
  assertEquals(copiesOf(actor), []);
  assertEquals(whoReacted(actor, "s1", THUMBS_UP), ["agent:Scout", "person:Ana"], "the original");
  await send(ana.history(BOARD, "redo"));
  const [copy] = copiesOf(actor);
  assert(copy !== undefined);
  assertEquals(whoReacted(actor, copy, HEART), ["person:Bo"]);
});

Deno.test("carried reactions: an undo of a removal brings back every reactor, since the board is the witness", async () => {
  const { actor, bo, send } = await setup();
  const before = JSON.stringify(actor.board?.block("s1")?.reactions);
  await send(bo.run(BOARD, [{ command: "board.block.remove", input: { id: "s1" } }]));
  assertEquals(actor.board?.block("s1"), undefined);
  const undone = await send(bo.history(BOARD, "undo"));
  assert(undone.type === "done", JSON.stringify(undone));
  assertEquals(JSON.stringify(actor.board?.block("s1")?.reactions), before);
  // Taking Bo's heart back after the undo touches only Bo's.
  await send(bo.run(BOARD, [{
    command: "board.block.react",
    input: { id: "s1", emoji: HEART, on: false },
  }]));
  assertEquals(whoReacted(actor, "s1", THUMBS_UP), ["agent:Scout", "person:Ana"]);
});

Deno.test("carried reactions: a locked original is copied with its reactions, and the copy is unlocked", async () => {
  const { actor, bo, send } = await setup();
  await send(bo.run(BOARD, [{ command: "board.block.lock", input: { ids: ["s1"] } }]));
  await send(bo.run(BOARD, [{ command: "board.block.duplicate", input: { blocks: ["s1"] } }]));
  const [copy] = copiesOf(actor);
  assert(copy !== undefined);
  assertEquals(actor.board?.block(copy)?.locked, false);
  assertEquals(whoReacted(actor, copy, THUMBS_UP), ["agent:Scout", "person:Ana"]);
});

Deno.test("carried reactions: the original is unchanged by being copied, and a copy then reacts alone", async () => {
  const { actor, bo, send } = await setup();
  const before = JSON.stringify(actor.board?.block("s1")?.reactions);
  await send(bo.run(BOARD, [{ command: "board.block.duplicate", input: { blocks: ["s1"] } }]));
  assertEquals(JSON.stringify(actor.board?.block("s1")?.reactions), before);
  const [copy] = copiesOf(actor);
  assert(copy !== undefined);
  // Taking back Ana's reaction from the original leaves the copy's as it was, and the reverse.
  const taken = await send(bo.run(BOARD, [{
    command: "board.block.react",
    input: { id: copy, emoji: HEART, on: false },
  }]));
  assert(taken.type === "done", JSON.stringify(taken));
  assertEquals(whoReacted(actor, copy, HEART), []);
  assertEquals(whoReacted(actor, "s1", HEART), ["person:Bo"]);
});

Deno.test("carried reactions: a copy of two hundred reacted blocks is one change", async () => {
  const { actor, ana, bo, send } = await setup();
  const ids = Array.from({ length: 200 }, (_, at) => `m${at}`);
  await send(ana.run(
    BOARD,
    ids.flatMap((id, at) => [add(id, 1_000 + at * 10), react(id, THUMBS_UP)]),
  ));
  const before = (await send(bo.run(BOARD, [{
    command: "board.block.duplicate",
    input: { blocks: ["s1"] },
  }]))).type;
  assertEquals(before, "done");
  const done = await send(bo.run(BOARD, [{
    command: "board.block.duplicate",
    input: { blocks: ids },
  }]));
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  const reacted = copiesOf(actor).filter((id) =>
    !ids.includes(id) && whoReacted(actor, id, THUMBS_UP).join() === "person:Ana"
  );
  assertEquals(reacted.length, 200);
});

Deno.test("carried reactions: a block named like an inherited property is copied with its reactions", async () => {
  await expectPrototypeUntouched(async () => {
    const { actor, bo, send } = await setup();
    await send(bo.run(BOARD, [react("constructor", PARTY)]));
    const done = await send(bo.run(BOARD, [{
      command: "board.block.duplicate",
      input: { blocks: ["constructor"] },
    }]));
    assert(done.type === "done", JSON.stringify(done));
    const [copy] = copiesOf(actor);
    assert(copy !== undefined);
    assertEquals(whoReacted(actor, copy, PARTY), ["person:Bo"]);
  });
});
