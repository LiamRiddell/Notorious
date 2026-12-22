/**
 * @module
 * `board.text.replace` through the board actor (#1252): one change and one undo step across every
 * family of content, the answer a writer gets (`replaced` and `skipped`), a block locked in place,
 * on a locked layer or held by another writer left alone and named while the rest changes, formatting
 * kept where the words were, the other writer's replica following the change, and a run refused
 * whole when the replacement is hidden text. Hostile: prototype words, hidden characters and look-alike
 * letters.
 * The shape and the table are their plugins' kinds (ADR-0368), joined here as the app joins them
 * in every process.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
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

const BOARD = "01JB8Q00000000000000000RPC";

/**
 * A call of command `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * The team's table, as `board.block.add` takes a table a read gave: a Team name column, a Cost
 * column of numbers and two rows.
 */
const TEAM_TABLE = {
  id: "table",
  kind: "table",
  x: 1_200,
  y: 0,
  w: 480,
  h: 200,
  title: "Team table",
  table: {
    columns: [
      { id: "name", name: "Team name", type: "text", order: "V1" },
      { id: "cost", name: "Cost", type: "number", order: "V2" },
    ],
    rows: [
      { id: "r1", order: "V1", cells: { name: "Red team", cost: "12" } },
      { id: "r2", order: "V2", cells: { name: "Blue", cost: "7" } },
    ],
  },
};

/**
 * A server with one board and the person Ana and the agent Research subscribed, holding a note
 * (heading and text), a sticky, a shape, a frame, a table and two connectors with labels, all
 * about a "team".
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["agent", "Research"]] as const) {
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
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const blocks = [
    {
      id: "note",
      kind: "note",
      x: 0,
      y: 0,
      w: 300,
      h: 200,
      title: "Team plan",
      text: "the team and the Team",
    },
    { id: "sticky", kind: "sticky", x: 400, y: 0, w: 200, h: 200, text: "team notes" },
    { id: "shape", kind: "shape", x: 0, y: 500, w: 100, h: 100, text: "Team" },
    { id: "frame", kind: "frame", x: 400, y: 500, w: 600, h: 400, title: "Team space" },
  ];
  await send(person.run(BOARD, [
    ...blocks.map((block) => call("board.block.add", { block })),
    call("board.connector.add", { id: "c1", from: "note", to: "sticky", label: "team link" }),
    // A table as a read gives it; its own commands are the tables plugin's (ADR-0389).
    call("board.block.add", { block: TEAM_TABLE }),
  ]));
  // The person's editing locks on what they added end, so the agent may change it.
  clock.advance(EDITING_IDLE_MS + 1);
  const replace = (input: Record<string, unknown>) =>
    send(person.run(BOARD, [call("board.text.replace", input)]));
  return { actor, person, agent, send, clock, replace };
}

Deno.test("replace: every family changes as one change, and one undo puts them all back", async () => {
  const { actor, replace } = await setup();
  const before = actor.board.document.changeCount();
  const done = await replace({ find: "team", replace: "crew" });
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(done.replaced, { occurrences: 10, items: 6, skipped: 0 });
  assertEquals(done.skipped, undefined);
  const board = actor.board;
  assertEquals(board.block("note")?.title, "crew plan");
  assertEquals(board.block("note")?.text, "the crew and the crew");
  assertEquals(board.block("sticky")?.text, "crew notes");
  assertEquals(board.block("shape")?.text, "crew");
  assertEquals(board.block("frame")?.title, "crew space");
  assertEquals(board.block("table")?.title, "crew table");
  assertEquals(board.connector("c1")?.label, "crew link");
  const table = board.block("table")?.table;
  assertEquals(table?.columns.map((column) => column.name), ["crew name", "Cost"]);
  const nameColumn = table?.columns[0]?.id ?? "";
  assertEquals(table?.rows.map((row) => row.cells[nameColumn]), ["Red crew", "Blue"]);
  assert(board.document.changeCount() > before);
  // Nothing is left that reads as team in any case, so a second run changes nothing and says so.
  const second = await replace({ find: "team", replace: "crew" });
  assert(second.type === "done");
  assertEquals(second.seq, null);
  assertEquals(second.replaced, { occurrences: 0, items: 0, skipped: 0 });
});

Deno.test("replace: with and without match case, the same words change different text", async () => {
  const { actor, replace } = await setup();
  const exact = await replace({ find: "Team", replace: "Crew", matchCase: true });
  assert(exact.type === "done");
  assertEquals(actor.board.block("note")?.title, "Crew plan");
  assertEquals(actor.board.block("note")?.text, "the team and the Crew");
  assertEquals(actor.board.block("sticky")?.text, "team notes", "lower case was left");
  const loose = await replace({ find: "team", replace: "crew" });
  assert(loose.type === "done");
  assertEquals(actor.board.block("sticky")?.text, "crew notes");
});

Deno.test("replace: it is one undo step and one redo step", async () => {
  const { actor, person, send, replace } = await setup();
  const done = await replace({ find: "team", replace: "crew" });
  assert(done.type === "done");
  const undone = await send(person.history(BOARD, "undo"));
  assert(undone.type === "done", JSON.stringify(undone));
  assertEquals(actor.board.block("note")?.title, "Team plan");
  assertEquals(actor.board.block("note")?.text, "the team and the Team");
  assertEquals(actor.board.block("sticky")?.text, "team notes");
  assertEquals(actor.board.connector("c1")?.label, "team link");
  assertEquals(actor.board.block("table")?.table?.columns.map((column) => column.name), [
    "Team name",
    "Cost",
  ]);
  const redone = await send(person.history(BOARD, "redo"));
  assert(redone.type === "done");
  assertEquals(actor.board.block("note")?.title, "crew plan");
  assertEquals(actor.board.block("sticky")?.text, "crew notes");
  const table = actor.board.block("table")?.table;
  assertEquals(table?.rows[0]?.cells[table.columns[0]?.id ?? ""], "Red crew");
});

Deno.test("replace: the other writer's replica follows the change", async () => {
  const { agent, send, clock, replace } = await setup();
  await replace({ find: "team", replace: "crew", types: ["stickies"] });
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(agent.replica(BOARD)?.block("sticky")?.text, "crew notes");
  const read = await send(agent.read(BOARD, ["sticky"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks[0]?.text, "crew notes");
});

Deno.test("replace: a block locked in place is left, named with who locked it, and the rest changes", async () => {
  const { actor, person, send, clock, replace } = await setup();
  await send(person.run(BOARD, [call("board.block.lock", { ids: ["note"] })]));
  clock.advance(EDITING_IDLE_MS + 1);
  const done = await replace({ find: "team", replace: "crew" });
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(done.replaced, { occurrences: 7, items: 5, skipped: 1 });
  assertEquals(done.skipped, [
    { id: "note", kind: "note", reason: "locked", by: { kind: "person", name: "Ana" } },
  ]);
  assertEquals(actor.board.block("note")?.text, "the team and the Team");
  assertEquals(actor.board.block("sticky")?.text, "crew notes");
});

Deno.test("replace: a block on a locked layer is left and named", async () => {
  const { actor, person, send, replace } = await setup();
  // The layer is made and locked by raw edits: its commands are the layers plugin's (ADR-0377).
  const shut = { id: "shut", name: "Shut", z: "V1", hidden: false, locked: false };
  await send(person.command(BOARD, [
    { action: "layer", layer: shut },
    { action: "blockLayer", id: "sticky", layer: "shut" },
  ]));
  await send(person.command(BOARD, [{ action: "layer", layer: { ...shut, locked: true } }]));
  const done = await replace({ find: "team", replace: "crew", types: ["stickies", "notes"] });
  assert(done.type === "done", JSON.stringify(done));
  assertEquals(done.skipped, [{ id: "sticky", kind: "sticky", reason: "locked" }]);
  assertEquals(actor.board.block("sticky")?.text, "team notes");
  assertEquals(actor.board.block("note")?.title, "crew plan");
});

Deno.test("replace: a block another writer holds is left and named as held, and is changed once released", async () => {
  const { actor, person, agent, send, replace } = await setup();
  assertEquals((await send(agent.lock(BOARD, ["sticky"]))).type, "done");
  const done = await replace({ find: "team", replace: "crew" });
  assert(done.type === "done", JSON.stringify(done));
  assertEquals(done.skipped, [
    { id: "sticky", kind: "sticky", reason: "held", by: { kind: "agent", name: "Research" } },
  ]);
  assertEquals(actor.board.block("sticky")?.text, "team notes");
  assertEquals(actor.board.block("note")?.title, "crew plan");
  await send(agent.unlock(BOARD, ["sticky"]));
  const again = await replace({ find: "team", replace: "crew" });
  assert(again.type === "done");
  assertEquals(actor.board.block("sticky")?.text, "crew notes");
  assertEquals(again.skipped, undefined);
  void person;
});

Deno.test("replace: when everything is locked nothing changes, no change is made, and every block is named", async () => {
  const { actor, person, send, replace } = await setup();
  await send(person.run(BOARD, [call("board.block.lock", { ids: ["note", "sticky"] })]));
  const done = await replace({ find: "team", replace: "crew", types: ["notes", "stickies"] });
  assert(done.type === "done", JSON.stringify(done));
  assertEquals(done.seq, null);
  assertEquals(done.replaced, { occurrences: 0, items: 0, skipped: 2 });
  assertEquals(done.skipped?.map((item) => item.id).sort(), ["note", "sticky"]);
  assertEquals(actor.board.block("sticky")?.text, "team notes");
});

Deno.test("replace: a word in bold stays bold when it is replaced", async () => {
  const { actor, person, send, replace } = await setup();
  await send(person.command(BOARD, [
    { action: "mark", id: "sticky", from: 0, to: 4, mark: "bold", value: true },
  ]));
  await replace({ find: "team", replace: "crew", ids: ["sticky"] });
  const sticky = actor.board.block("sticky");
  assertEquals(sticky?.text, "crew notes");
  assertEquals(sticky?.marks?.map((mark) => [mark.from, mark.to, mark.mark]), [[0, 4, "bold"]]);
  void person;
});

Deno.test("replace: first changes one occurrence, which is how the find bar's Replace works", async () => {
  const { actor, replace } = await setup();
  const done = await replace({ find: "team", replace: "crew", first: true, ids: ["note"] });
  assert(done.type === "done");
  assertEquals(done.replaced, { occurrences: 1, items: 1, skipped: 0 });
  assertEquals(actor.board.block("note")?.text, "the crew and the Team");
  assertEquals(actor.board.block("note")?.title, "Team plan", "only one occurrence in all");
});

Deno.test("replace: a replacement that is hidden text refuses the whole run and changes nothing", async () => {
  const { actor, replace } = await setup();
  for (const hidden of ["\u202E", "a\u200Bb", "\u0007"]) {
    const refused = await replace({ find: "team", replace: hidden });
    assert(refused.type === "refused", JSON.stringify(refused));
    assertEquals(refused.code, "invalid");
  }
  assertEquals(actor.board.block("sticky")?.text, "team notes");
});

Deno.test("hostile: look-alike letters, prototype words and patterns change only what they equal", async () => {
  await expectPrototypeUntouched(async () => {
    const { actor, person, send, replace } = await setup();
    await send(person.run(BOARD, [
      call("board.block.add", {
        block: {
          id: "odd",
          kind: "sticky",
          x: 3_000,
          y: 0,
          w: 200,
          h: 200,
          text: "tеam team .* __proto__",
        },
      }),
    ]));
    const done = await replace({ find: "team", replace: "crew", ids: ["odd"] });
    assert(done.type === "done");
    // The first word has a Cyrillic e, so only the second is changed.
    assertEquals(actor.board.block("odd")?.text, "tеam crew .* __proto__");
    for (const word of [...PROTOTYPE_WORDS, ".*"]) {
      const changed = await replace({ find: word, replace: "x", ids: ["odd"] });
      assert(changed.type === "done", word);
    }
    assertEquals(actor.board.block("odd")?.text.includes("__proto__"), false);
  });
});
