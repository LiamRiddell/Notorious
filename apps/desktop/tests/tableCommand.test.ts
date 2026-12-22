/**
 * @module
 * Tables through the board actor (#1250, ADR-0331): every `board.table.*` command from an agent,
 * each reaching every replica; cells read as their column's type and refused whole by name when
 * one cannot be; one undo step for each command, a cell someone else changed since left as they
 * left it; two writers adding rows at once both kept; a table locked in place refusing every
 * change; and hostile input (prototype names, a table edit on another kind, a forged cover)
 * refused without changing anything.
 *
 * The table's commands are the tables plugin's (ADR-0389), so the server here is made with them,
 * as the app's board worker is.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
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
import { TABLES_COMMANDS } from "@notorious/plugin-tables/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board and two agents subscribed; the first has added table t.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry([TABLES_COMMANDS]) });
  const actor = server.openBoard(BOARD, Board.create());
  // Each agent says hello and subscribes, as the MCP gateway does.
  const join = async (name: string) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: "agent", name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    return client;
  };
  const agent = await join("Agent 1");
  const other = await join("Agent 2");
  // Each request is sent, batched and answered before the next, and its hold left to lapse.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const run = async (client: CollaborationClient, calls: CommandCall[]) => {
    const reply = await send(client.run(BOARD, calls));
    clock.advance(EDITING_IDLE_MS + 1);
    return reply;
  };
  const made = await run(agent, [call("board.table.add", { id: "t", x: 0, y: 0, title: "Kit" })]);
  assert(made.type === "done", made.type === "refused" ? made.message : "");
  const table = () => actor.board.block("t")?.table;
  const undo = async (client: CollaborationClient) => {
    await send(client.history(BOARD, "undo"));
    clock.advance(EDITING_IDLE_MS + 1);
  };
  return { actor, agent, other, run, table, undo };
}

/**
 * A call of `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

Deno.test("table: added with three columns and three rows, sized to fit, on every replica", async () => {
  const { actor, agent, table } = await setup();
  assertEquals(table()?.columns.map((column) => [column.name, column.type]), [
    ["Name", "text"],
    ["Status", "choice"],
    ["Due", "date"],
  ]);
  assertEquals(table()?.columns[1]?.choices?.map((choice) => choice.name), [
    "To do",
    "Doing",
    "Done",
  ]);
  assertEquals(table()?.rows.length, 3);
  assertEquals(actor.board.block("t")?.h, 44 + 36 + 3 * 36 + 32);
  assertEquals(agent.replica(BOARD)?.block("t")?.table, table());
});

Deno.test("table: an agent adds a table of values, each read as its column's type", async () => {
  const { actor, agent, run } = await setup();
  const added = await run(agent, [call("board.table.add", {
    id: "b",
    x: 600,
    y: 0,
    columns: [
      { name: "Item" },
      { name: "Cost", type: "number" },
      { name: "State", type: "choice", choices: [{ name: "Open" }] },
    ],
    rows: [["Rent", "1,200", "Open"], ["Food", "300", "closed"]],
  })]);
  assert(added.type === "done", added.type === "refused" ? added.message : "");
  const made = actor.board.block("b")?.table;
  assertEquals(made?.rows.map((row) => row.cells["c2"]), ["1200", "300"]);
  // A value the choice column did not offer becomes a choice of it.
  assertEquals(made?.columns[2]?.choices?.map((choice) => choice.name), ["Open", "closed"]);
  const refused = await run(agent, [call("board.table.add", {
    id: "c",
    x: 0,
    y: 900,
    columns: [{ name: "Cost", type: "number" }],
    rows: [["a lot"]],
  })]);
  assert(refused.type === "refused");
  assertEquals(refused.code, "bad_block");
  assert(refused.message.includes("Cost"), refused.message);
  assertEquals(actor.board.block("c"), undefined);
});

Deno.test("table: columns are added, changed, moved and removed, each one undo step", async () => {
  const { actor, agent, run, table, undo } = await setup();
  const w = actor.board.block("t")?.w ?? 0;
  assert(
    (await run(agent, [call("board.table.column.add", {
      id: "t",
      column: { name: "Cost", type: "number" },
    })])).type === "done",
  );
  assertEquals(actor.board.block("t")?.w, w + 160);
  const cost = table()?.columns.find((column) => column.name === "Cost")?.id ?? "";
  const first = table()?.rows[0]?.id ?? "";
  assert(
    (await run(agent, [call("board.table.cells.set", {
      id: "t",
      cells: [{ row: first, column: "Name", value: "12" }, {
        row: first,
        column: "cost",
        value: "7",
      }],
    })])).type === "done",
  );
  // The Name column made a number keeps its "12" as a number; Status made text keeps its words.
  assert(
    (await run(agent, [call("board.table.column.update", {
      id: "t",
      column: "Name",
      type: "number",
      name: "Count",
    })])).type === "done",
  );
  const count = table()?.columns.find((column) => column.name === "Count");
  assertEquals([count?.type, table()?.rows[0]?.cells[count?.id ?? ""]], ["number", "12"]);
  assert(
    (await run(agent, [call("board.table.column.move", {
      id: "t",
      column: cost,
      before: "Count",
    })])).type === "done",
  );
  assertEquals(table()?.columns[0]?.name, "Cost");
  assert(
    (await run(agent, [call("board.table.column.remove", { id: "t", column: cost })])).type ===
      "done",
  );
  assertEquals(table()?.columns.some((column) => column.id === cost), false);
  // Undo puts the column back with its cell, then back in its place.
  await undo(agent);
  assertEquals(table()?.rows[0]?.cells[cost], "7");
  await undo(agent);
  await undo(agent);
  assertEquals(table()?.columns[0]?.name, "Name");
});

Deno.test("table: rows are added, moved, removed and their cells set, refused whole by name", async () => {
  const { actor, agent, run, table, undo } = await setup();
  const before = actor.board.block("t")?.h ?? 0;
  assert(
    (await run(agent, [call("board.table.row.add", {
      id: "t",
      cells: [{ column: "name", value: "Tent" }, { column: "Status", value: "done" }],
    })])).type === "done",
  );
  // A row takes no hold of the table, so it is not resized: its card grows to hold the row.
  assertEquals(actor.board.block("t")?.h, before);
  const added = table()?.rows.at(-1);
  assertEquals(added?.cells["c1"], "Tent");
  assertEquals(
    table()?.columns[1]?.choices?.find((choice) => choice.id === added?.cells["c2"])?.name,
    "Done",
  );
  const refused = await run(agent, [call("board.table.cells.set", {
    id: "t",
    cells: [
      { row: added?.id ?? "", column: "Name", value: "Stove" },
      { row: added?.id ?? "", column: "Due", value: "next week" },
    ],
  })]);
  assert(refused.type === "refused");
  assertEquals(refused.code, "bad_block");
  assertEquals(table()?.rows.at(-1)?.cells["c1"], "Tent");
  assert(
    (await run(agent, [call("board.table.row.move", {
      id: "t",
      row: added?.id ?? "",
      before: table()?.rows[0]?.id ?? "",
    })])).type === "done",
  );
  assertEquals(table()?.rows[0]?.id, added?.id);
  assert(
    (await run(agent, [call("board.table.row.remove", { id: "t", rows: [added?.id ?? ""] })]))
      .type === "done",
  );
  assertEquals(table()?.rows.length, 3);
  await undo(agent);
  assertEquals(table()?.rows[0]?.cells["c1"], "Tent");
  for (const row of ["__proto__", "constructor", "r\u0430"]) {
    const ghost = await run(agent, [call("board.table.row.remove", { id: "t", rows: [row] })]);
    assert(ghost.type === "refused", row);
  }
});

Deno.test("table: sort, filter, group and layout are shown the same to everyone", async () => {
  const { actor, agent, other, run, table } = await setup();
  // Two rows named and one done, then sorted and grouped by one agent and filtered by the other.
  const [r1, r2] = table()?.rows.map((row) => row.id) ?? [];
  assert(
    (await run(agent, [call("board.table.cells.set", {
      id: "t",
      cells: [
        { row: r1 ?? "", column: "Name", value: "Tent" },
        { row: r2 ?? "", column: "Name", value: "Axe" },
        { row: r1 ?? "", column: "Status", value: "Done" },
      ],
    })])).type === "done",
  );
  assert(
    (await run(agent, [call("board.table.sort", { id: "t", column: "Name" })])).type === "done",
  );
  assert(
    (await run(agent, [call("board.table.group", { id: "t", column: "Status" })])).type ===
      "done",
  );
  const tall = actor.board.block("t")?.h ?? 0;
  assert(
    (await run(other, [call("board.table.filter", {
      id: "t",
      filters: [{ column: "Name", test: "notEmpty" }],
    })])).type === "done",
  );
  assert((actor.board.block("t")?.h ?? 0) < tall);
  // Shown as cards, the view reads the same on every replica, and a null sort takes it away.
  assert(
    (await run(agent, [call("board.table.layout", { id: "t", layout: "cards" })])).type ===
      "done",
  );
  assertEquals(table()?.view, {
    sort: { column: "c1", direction: "ascending" },
    filters: [{ column: "c1", test: "notEmpty" }],
    group: "c2",
    layout: "cards",
  });
  assertEquals(other.replica(BOARD)?.block("t")?.table?.view, table()?.view);
  assert((await run(agent, [call("board.table.sort", { id: "t", column: null })])).type === "done");
  assertEquals(table()?.view?.sort, undefined);
});

Deno.test("table: a column the view names, removed, leaves every later view change free (#1410)", async () => {
  const { actor, agent, other, run, table, undo } = await setup();
  // Sorted, grouped and filtered by Due; then someone removes Due.
  for (
    const each of [
      call("board.table.sort", { id: "t", column: "Due", direction: "descending" }),
      call("board.table.group", { id: "t", column: "Due" }),
      call("board.table.filter", { id: "t", filters: [{ column: "Due", test: "empty" }] }),
    ]
  ) {
    assert((await run(agent, [each])).type === "done", each.command);
  }
  assert(
    (await run(other, [call("board.table.column.remove", { id: "t", column: "Due" })]))
      .type === "done",
  );
  // A copy of the table keeps no part of the view naming a column it lacks, so it pastes.
  const copied = await run(agent, [call("board.block.duplicate", { blocks: ["t"] })]);
  assert(copied.type === "done", copied.type === "refused" ? copied.message : "");
  const copy = [...actor.board.blocks().values()].find((block) =>
    block.id !== "t" && block.table !== undefined
  );
  assertEquals(copy?.table?.view, undefined);
  // A sort, a group, a layout and a filter that do not name Due each run, leaving Due out.
  const later = [
    call("board.table.sort", { id: "t", column: "Name" }),
    call("board.table.group", { id: "t", column: "Status" }),
    call("board.table.layout", { id: "t", layout: "cards" }),
    call("board.table.filter", { id: "t", filters: [{ column: "Name", test: "notEmpty" }] }),
  ];
  for (const each of later) {
    const reply = await run(agent, [each]);
    assert(reply.type === "done", reply.type === "refused" ? reply.message : each.command);
  }
  assertEquals(table()?.view, {
    sort: { column: "c1", direction: "ascending" },
    group: "c2",
    layout: "cards",
    filters: [{ column: "c1", test: "notEmpty" }],
  });
  // Each undoes as one step, back to the view as it read with Due gone.
  await undo(agent);
  assertEquals(table()?.view?.filters, undefined);
  await undo(agent);
  assertEquals(table()?.view?.layout, undefined);
  assertEquals(agent.replica(BOARD)?.block("t")?.table?.view, table()?.view);
});

Deno.test("table: a row holds files in order, one of its pictures its cover", async () => {
  const { agent, run, table } = await setup();
  const row = table()?.rows[0]?.id ?? "";
  const picture = `${"c".repeat(64)}.png`;
  const paper = `${"d".repeat(64)}.pdf`;
  assert(
    (await run(agent, [call("board.table.row.files", {
      id: "t",
      row,
      files: [
        { asset: paper, name: "plan.pdf", bytes: 2000 },
        { asset: picture, name: "site.png", bytes: 1000, width: 640, height: 480 },
      ],
    })])).type === "done",
  );
  assert(
    (await run(agent, [call("board.table.row.cover", { id: "t", row, asset: picture })])).type ===
      "done",
  );
  assertEquals(table()?.rows[0]?.files?.map((file) => [file.name, file.cover === true]), [
    ["plan.pdf", false],
    ["site.png", true],
  ]);
  // A PDF is no cover, and a blob the row does not hold is not one either.
  const pdf = await run(agent, [call("board.table.row.cover", { id: "t", row, asset: paper })]);
  assert(pdf.type === "refused");
  const forged = await run(agent, [call("board.table.row.cover", {
    id: "t",
    row,
    asset: `${"e".repeat(64)}.png`,
  })]);
  assert(forged.type === "refused");
  assertEquals(forged.code, "missing");
  const escaping = await run(agent, [call("board.table.row.files", {
    id: "t",
    row,
    files: [{ asset: "../../secrets.png", name: "x", bytes: 1 }],
  })]);
  assert(escaping.type === "refused");
});

Deno.test("table: an undo of a cell leaves a value another writer typed since", async () => {
  const { agent, other, run, table, undo } = await setup();
  const row = table()?.rows[0]?.id ?? "";
  const set = (value: string) =>
    call("board.table.cells.set", { id: "t", cells: [{ row, column: "Name", value }] });
  assert((await run(agent, [set("Mine")])).type === "done");
  assert((await run(other, [set("Theirs")])).type === "done");
  await undo(agent);
  assertEquals(table()?.rows[0]?.cells["c1"], "Theirs");
});

Deno.test("table: two writers adding rows at once both keep them", async () => {
  const { agent, other, run, table } = await setup();
  const [one, two] = await Promise.all([
    run(agent, [call("board.table.row.add", { id: "t", cells: [{ column: "Name", value: "A" }] })]),
    run(other, [call("board.table.row.add", { id: "t", cells: [{ column: "Name", value: "B" }] })]),
  ]);
  assert(one.type === "done" && two.type === "done", JSON.stringify([one, two]));
  assertEquals(table()?.rows.map((row) => row.cells["c1"]).filter((name) => name !== undefined), [
    "A",
    "B",
  ]);
});

Deno.test("hostile: a table locked in place, or a block that is no table, takes no table edit", async () => {
  const { actor, agent, run, table } = await setup();
  assert((await run(agent, [call("board.block.lock", { ids: ["t"] })])).type === "done");
  const locked = await run(agent, [call("board.table.row.add", { id: "t" })]);
  assert(locked.type === "refused");
  assertEquals(locked.code, "locked_block");
  assertEquals(table()?.rows.length, 3);
  assert(
    (await run(agent, [call("board.block.add", {
      block: { id: "s", kind: "sticky", x: 0, y: 600, w: 200, h: 200 },
    })])).type === "done",
  );
  const command = await run(agent, [call("board.table.row.add", { id: "s" })]);
  assert(command.type === "refused");
  assertEquals(command.code, "bad_block");
  const raw = await agent.command(BOARD, [{
    action: "tableEdit",
    id: "s",
    edit: { change: "rowRemove", row: "r1" },
  }]);
  assert(raw.type === "refused");
  assertEquals(raw.code, "bad_block");
  assertEquals(actor.board.block("s")?.table, undefined);
});
