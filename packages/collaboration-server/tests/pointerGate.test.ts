/**
 * @module
 * A heavy block's pointer at its content document (ADR-0404 §2, the reviews' A3 and S2, #1663):
 * `content: { asset }` on the board index, read leniently and never rewritten by a read, written
 * only through the server's pointer check on every path (a point, an add, an undo), so an agent
 * cannot widen its reach by pointing a block at an asset it was never given, a kind is pointed only
 * at a type it accepts, and a refusal never says whether the asset exists.
 */
import "#sticky-kind";
import "./tableStandIn.ts";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardError, readContentPointer } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { FRAGMENT_VERSION } from "@notorious/model/fragment";
import { POINTER_REFUSAL, pointersByAsset, pointerVerdict } from "../src/pointerGate.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const DATASET = "01JB8Q6Z3V4K5M6N7P8Q9R0S1A";
const OTHER = "01JB8Q6Z3V4K5M6N7P8Q9R0S1B";
const NOWHERE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1C";

/**
 * A call that points block `id` at `asset`, or takes its pointer away for null.
 */
function point(id: string, asset: unknown): CommandCall {
  return { command: "board.block.point", input: { id, asset } };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * A server with one board holding a table `t1`, a second table `t2` and a sticky `s`, with a
 * person and an agent subscribed; requests are sent, batched and answered one at a time.
 */
async function setup() {
  // A server and one board, a person and an agent each connected and subscribed.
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
  // Each run is its own change: blocks are made, then left so anyone may change them.
  const table = { kind: "table", x: 0, y: 0, w: 400, h: 200, title: "Costs" };
  await send(person.run(BOARD, [
    add({ id: "t1", ...table }),
    add({ id: "t2", ...table, x: 600 }),
    add({ id: "s", kind: "sticky", x: 0, y: 600, w: 200, h: 200, text: "Ask" }),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  const pointer = (id: string) => actor.board.block(id)?.content?.asset ?? null;
  const settleWrites = () => clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, pointer, settleWrites };
}

/**
 * What a reply says: done, or the code and message it was refused with.
 */
function outcome(reply: unknown): { type: unknown; code?: unknown; message?: unknown } {
  const value = Object(reply);
  return { type: value.type, code: value.code, message: value.message };
}

const GRANT: PointerGrant = { asset: DATASET, type: "dataset" };

Deno.test("pointer gate: only a vouched asset, or one a block of the kind already points at here, of an accepted type", () => {
  const none = () => new Set<string>();
  const write = { kind: "table", accepted: ["dataset"], asset: DATASET, pointedBy: none };
  const person = { kind: "person" } as const;
  const agent = { kind: "agent" } as const;
  assertEquals(pointerVerdict({ ...write, writer: { ...person, grants: [GRANT] } }).allowed, true);
  // A vouched asset of a type the kind does not take, a kind that takes none, and no grant.
  const document = { ...person, grants: [{ asset: DATASET, type: "document" }] };
  assertFalse(pointerVerdict({ ...write, writer: document }).allowed);
  assertFalse(
    pointerVerdict({ ...write, accepted: [], writer: { ...person, grants: [GRANT] } }).allowed,
  );
  assertFalse(pointerVerdict({ ...write, writer: person }).allowed);
  assertFalse(pointerVerdict({ ...write, writer: agent }).allowed);
  // A grant for another asset vouches for nothing else.
  const elsewhere = { ...person, grants: [{ asset: OTHER, type: "dataset" }] };
  assertFalse(pointerVerdict({ ...write, writer: elsewhere }).allowed);
  // Already pointed at here by the same kind: allowed for anyone; by another kind: not.
  const tables = () => new Set(["table"]);
  assert(pointerVerdict({ ...write, writer: agent, pointedBy: tables }).allowed);
  assertFalse(
    pointerVerdict({
      ...write,
      kind: "dashboard",
      accepted: ["document"],
      writer: agent,
      pointedBy: tables,
    })
      .allowed,
  );
  // A person's own undo puts back what the board held; an agent's does not reach further.
  assert(pointerVerdict({ ...write, writer: { ...person, restoring: true } }).allowed);
  assertFalse(pointerVerdict({ ...write, writer: { ...agent, restoring: true } }).allowed);
  // Every refusal is the same words, so none says whether the asset exists.
  const refused = pointerVerdict({ ...write, writer: agent });
  assert(!refused.allowed && refused.message === POINTER_REFUSAL && refused.code === "not_allowed");
});

Deno.test("pointer gate: the board's pointers are counted by asset and kind, and blocks with none are left out", () => {
  const byAsset = pointersByAsset([
    { kind: "table", content: { asset: DATASET } },
    { kind: "table", content: { asset: DATASET } },
    { kind: "image" },
    { kind: "dashboard", content: { asset: OTHER } },
  ]);
  assertEquals([...byAsset.keys()].sort(), [DATASET, OTHER]);
  assertEquals([...byAsset.get(DATASET) ?? []], ["table"]);
});

Deno.test("pointer on the index: read only for a kind that takes content, and anything but { asset } reads as none", () => {
  assertEquals(readContentPointer("table", { asset: DATASET }), { content: { asset: DATASET } });
  assertEquals(readContentPointer("sticky", { asset: DATASET }), {});
  const hostile: unknown[] = [
    null,
    "01JB8Q6Z3V4K5M6N7P8Q9R0S1A",
    { asset: "../../01JB8Q6Z3V4K5M6N7P8Q9R0S1A" },
    { asset: "docs/01JB8Q6Z3V4K5M6N7P8Q9R0S1A" },
    { asset: DATASET.toLowerCase() },
    { asset: "01JB8Q6Z3V4K5M6N7P8Q9R0S1I" },
    { asset: "０1JB8Q6Z3V4K5M6N7P8Q9R0S1A" },
    { asset: DATASET, pin: "x" },
    { asset: [DATASET] },
    { asset: { asset: DATASET } },
    [DATASET],
    ...PROTOTYPE_WORDS.map((word) => ({ asset: word })),
    ...PROTOTYPE_WORDS.map((word) => JSON.parse(`{"${word}": {"asset": "${DATASET}"}}`)),
  ];
  for (const value of hostile) {
    assertEquals(readContentPointer("table", value), {}, JSON.stringify(value));
  }
});

Deno.test("pointer on the board: set whole, taken away, and refused on a kind that takes none", () => {
  // A table made with its pointer, and a sticky beside it.
  const board = Board.create();
  board.addBlock({
    id: "t",
    kind: "table",
    x: 0,
    y: 0,
    w: 400,
    h: 200,
    content: { asset: DATASET },
  });
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  assertEquals(board.block("t")?.content, { asset: DATASET });
  board.setContent("t", { asset: OTHER });
  assertEquals(board.block("t")?.content, { asset: OTHER });
  board.setContent("t", null);
  assertEquals(board.block("t")?.content, undefined);
  let refused = false;
  try {
    board.setContent("s", { asset: DATASET });
  } catch (error) {
    refused = error instanceof BoardError && error.problem === "bad_block";
  }
  assert(refused, "a sticky holds no content document");
  assertEquals(board.block("s")?.content, undefined);
});

Deno.test("pointer through the server: the core's vouched run points a table, for a person and for an agent's reach", async () => {
  const { person, agent, send, pointer, settleWrites } = await setup();
  // The core creates a dataset and points the table at it in one run, vouching for the asset.
  const done = await send(person.run(BOARD, [point("t1", DATASET)], null, null, null, [GRANT]));
  assertEquals(outcome(done).type, "done");
  assertEquals(pointer("t1"), DATASET);
  settleWrites();
  // An agent's run reaches what the core found on another board of its scope (agentReach.ts):
  // the core strips what the agent sent and vouches for what it checked, so the server reads it.
  const reached = await send(agent.run(BOARD, [point("t2", OTHER)], null, null, null, [
    { asset: OTHER, type: "dataset" },
  ]));
  assertEquals(outcome(reached).type, "done");
  assertEquals(pointer("t2"), OTHER);
});

Deno.test("pointer through the server: an agent's reach of the wrong type, or of nothing, is refused in the same words and writes nothing", async () => {
  const { actor, agent, send, pointer, settleWrites } = await setup();
  settleWrites();
  const before = actor.board.document.version();
  // Reached but of a type a table does not take, and not reached at all (no grant: the asset is
  // nowhere, outside the scope, or trashed): one refusal, word for word.
  const wrongType = await send(agent.run(BOARD, [point("t2", OTHER)], null, null, null, [
    { asset: OTHER, type: "document" },
  ]));
  const nowhere = await send(agent.run(BOARD, [point("t2", NOWHERE)]));
  const refusal = { type: "refused", code: "not_allowed", message: `edit 1: ${POINTER_REFUSAL}` };
  assertEquals(outcome(wrongType), refusal);
  assertEquals(outcome(nowhere), refusal);
  assertEquals(pointer("t2"), null);
  assertEquals(actor.board.document.version(), before);
});

Deno.test("pointer through the server: a table added and pointed in one run is one change; a block that is nowhere is refused missing", async () => {
  const { actor, person, send, pointer, settleWrites } = await setup();
  // The core makes a table with its dataset: the add and the point in one vouched run (#1668).
  const table = { id: "t3", kind: "table", x: 0, y: 900, w: 400, h: 200 };
  const made = await send(person.run(BOARD, [add(table), point("t3", DATASET)], null, null, null, [
    GRANT,
  ]));
  assertEquals(outcome(made).type, "done");
  assertEquals(pointer("t3"), DATASET);
  settleWrites();
  // A point of a block neither on the board nor added by the run writes nothing.
  const before = actor.board.document.version();
  const nowhere = await send(person.run(BOARD, [point("t9", DATASET)], null, null, null, [GRANT]));
  assertEquals(outcome(nowhere), {
    type: "refused",
    code: "missing",
    message: "edit 1: no block t9",
  });
  // Pointed before it is added: the run is refused whole and the block is not made.
  const backwards = await send(
    person.run(BOARD, [point("t4", DATASET), add({ ...table, id: "t4" })], null, null, null, [
      GRANT,
    ]),
  );
  assertEquals(outcome(backwards).type, "refused");
  assertEquals(actor.board.block("t4"), undefined);
  assertEquals(actor.board.document.version(), before);
});

Deno.test("pointer through the server: an agent may point a table at what a table on its board shows, never at anything else", async () => {
  const { person, agent, send, pointer, settleWrites } = await setup();
  await send(person.run(BOARD, [point("t1", DATASET)], null, null, null, [GRANT]));
  settleWrites();
  assertEquals(outcome(await send(agent.run(BOARD, [point("t2", DATASET)]))).type, "done");
  assertEquals(pointer("t2"), DATASET);
  settleWrites();
  // An asset nobody on this board points at, whether or not it exists, is refused the same way.
  const unknown = outcome(await send(agent.run(BOARD, [point("t2", NOWHERE)])));
  const other = outcome(await send(agent.run(BOARD, [point("t2", OTHER)])));
  assertEquals(unknown, other);
  assertEquals(unknown.code, "not_allowed");
  assertEquals(pointer("t2"), DATASET);
  // A sticky takes no content, and a hostile asset never reaches the board.
  assertEquals(outcome(await send(agent.run(BOARD, [point("s", DATASET)]))).code, "not_allowed");
  for (
    const asset of ["../" + DATASET, DATASET.toLowerCase(), "__proto__", 7, { asset: DATASET }]
  ) {
    assertEquals(outcome(await send(agent.run(BOARD, [point("t2", asset)]))).type, "refused");
  }
  assertEquals(pointer("t2"), DATASET);
  // Taking a pointer away is always a writer's to do.
  assertEquals(outcome(await send(agent.run(BOARD, [point("t2", null)]))).type, "done");
  assertEquals(pointer("t2"), null);
});

Deno.test("pointer through the server: a table may not be pointed at a type it does not take, even when vouched for", async () => {
  const { person, send, pointer } = await setup();
  const wrongType = await send(person.run(BOARD, [point("t1", OTHER)], null, null, null, [
    { asset: OTHER, type: "document" },
  ]));
  assertEquals(outcome(wrongType).code, "not_allowed");
  assertEquals(pointer("t1"), null);
});

Deno.test("pointer through the server: a person's undo and redo put the pointer back as it was", async () => {
  const { person, send, pointer, settleWrites } = await setup();
  await send(person.run(BOARD, [point("t1", DATASET)], null, null, null, [GRANT]));
  settleWrites();
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "t1" } }]));
  settleWrites();
  assertEquals(pointer("t1"), null);
  assertEquals(outcome(await send(person.history(BOARD, "undo"))).type, "done");
  assertEquals(pointer("t1"), DATASET);
  settleWrites();
  assertEquals(outcome(await send(person.history(BOARD, "redo"))).type, "done");
  assertEquals(pointer("t1"), null);
});

Deno.test("pointer through the server: an agent's undo of its own removal is checked again and refused once nothing here points at it", async () => {
  const { person, agent, send, pointer, settleWrites } = await setup();
  await send(person.run(BOARD, [point("t1", DATASET)], null, null, null, [GRANT]));
  settleWrites();
  await send(agent.run(BOARD, [{ command: "board.block.remove", input: { id: "t1" } }]));
  settleWrites();
  const undone = outcome(await send(agent.history(BOARD, "undo")));
  assertEquals(undone.code, "not_allowed");
  assertEquals(pointer("t1"), null);
});

Deno.test("pointer through the server: a block added earlier in the run may be pointed, a missing one is refused", async () => {
  const { person, send, pointer } = await setup();
  const table = { id: "t9", kind: "table", x: 0, y: 900, w: 400, h: 200, title: "New" };
  const made = await send(person.run(BOARD, [add(table), point("t9", DATASET)], null, null, null, [
    GRANT,
  ]));
  assertEquals(outcome(made).type, "done");
  assertEquals(pointer("t9"), DATASET);
  // A block that is on neither the board nor earlier in the run is refused by name.
  for (const id of ["gone", ...PROTOTYPE_WORDS]) {
    const refused = outcome(
      await send(person.run(BOARD, [point(id, DATASET)], null, null, null, [
        GRANT,
      ])),
    );
    assertEquals([refused.type, refused.code], ["refused", "missing"], id);
  }
});

/**
 * A fragment of one table `t1` that pointed at DATASET where it was copied (#1674).
 */
function pointedCopy(): Record<string, unknown> {
  const block = { kind: "table", x: 0, y: 0, w: 400, h: 200, title: "Costs" };
  return {
    format: "notorious.fragment",
    vault: 3,
    version: FRAGMENT_VERSION,
    origin: { board: BOARD, bounds: { x: 0, y: 0, w: 400, h: 200 } },
    blocks: [{
      id: "t1",
      ...block,
      text: "",
      parent: null,
      collapsed: false,
      style: {},
      content: { asset: DATASET },
    }],
    connectors: [],
  };
}

/**
 * A call that pastes `fragment`, pointing its pointed blocks at `pointers`.
 */
function paste(fragment: unknown, pointers?: unknown): CommandCall {
  return {
    command: "board.blocks.paste",
    input: { fragment, at: { x: 900, y: 900 }, ...(pointers === undefined ? {} : { pointers }) },
  };
}

/**
 * The top-level blocks a write answered it added.
 */
function createdBy(reply: unknown): string[] {
  const created: unknown = Object(reply).created;
  assert(Array.isArray(created));
  return created.map(String);
}

/**
 * The assets the blocks of the board point at, in the order of their ids.
 */
function pointedAssets(actor: { board: Board }): (string | null)[] {
  return [...actor.board.blocks().values()].map((block) => block.content?.asset ?? null);
}

Deno.test("paste of a pointed block: the copy points at the new document the core vouched for, never at its source", async () => {
  const { actor, person, send, pointer } = await setup();
  // The source table points at DATASET; its copy is pointed at the document the core made.
  await send(person.run(BOARD, [point("t1", DATASET)], null, null, null, [GRANT]));
  const copy = { asset: OTHER, type: "dataset" };
  const done = await send(
    person.run(BOARD, [paste(pointedCopy(), [{ block: "t1", asset: OTHER }])], null, null, null, [
      copy,
    ]),
  );
  assertEquals(outcome(done).type, "done");
  const created = createdBy(done);
  assertEquals(created.length, 1);
  assertEquals(pointer(created[0] ?? ""), OTHER);
  assertEquals(pointer("t1"), DATASET);
  assertEquals(pointedAssets(actor).filter((asset) => asset === DATASET).length, 1);
});

Deno.test("paste of a pointed block: a reference with no new document pastes a block pointing at nothing, even where the source is shown", async () => {
  const { actor, person, agent, send, pointer } = await setup();
  await send(person.run(BOARD, [point("t1", DATASET)], null, null, null, [GRANT]));
  // A table on this board already shows DATASET, so a kept pointer would pass the gate: it is not kept.
  for (const writer of [person, agent]) {
    const done = await send(writer.run(BOARD, [paste(pointedCopy())]));
    assertEquals(outcome(done).type, "done");
    const created = createdBy(done);
    assertEquals(pointer(created[0] ?? ""), null);
  }
  assertEquals(pointedAssets(actor).filter((asset) => asset === DATASET).length, 1);
});

Deno.test("paste of a pointed block: an agent naming an asset nobody vouched for is refused in the gate's words and nothing is written", async () => {
  const { actor, agent, send } = await setup();
  const before = actor.board.document.version();
  const refused = await send(
    agent.run(BOARD, [paste(pointedCopy(), [{ block: "t1", asset: NOWHERE }])]),
  );
  assertEquals(outcome(refused).code, "not_allowed");
  assertEquals(actor.board.document.version(), before);
});

Deno.test("paste of a pointed block: hostile pointer lists are refused or point nothing", async () => {
  const { actor, person, send } = await setup();
  const before = actor.board.document.version();
  const hostile: unknown[] = [
    [{ block: "t1", asset: "../escape" }],
    [{ block: "t1", asset: DATASET, extra: 1 }],
    [{ block: "../x", asset: DATASET }],
    "t1",
    ...PROTOTYPE_WORDS.map((word) => [{ block: "t1", asset: word }]),
  ];
  for (const pointers of hostile) {
    const refused = await send(
      person.run(BOARD, [paste(pointedCopy(), pointers)], null, null, null, [GRANT]),
    );
    assertEquals(outcome(refused).type, "refused", JSON.stringify(pointers));
  }
  assertEquals(actor.board.document.version(), before);
});
