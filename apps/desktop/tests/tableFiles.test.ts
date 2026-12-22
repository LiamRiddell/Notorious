/**
 * @module
 * A table row's files through the board actor (#1411, ADR-0331): attaching, moving and taking
 * away files, each planned against the row as the board holds it when it runs, so two people
 * attaching to one row at once both keep theirs, a move never drops a file attached meanwhile,
 * and one undo takes back one attach; a row removed before the attach reaches the board, a table
 * locked in place, a full row and hostile input (a forged blob, a disguised name, a prototype
 * name) are refused without changing anything.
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
 * A call of `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * A file as vault.file.store answers it, its blob made of `digit` and of kind `extension`.
 */
function file(digit: string, extension: string, name: string) {
  return { asset: `${digit.repeat(64)}.${extension}`, name, bytes: 100 };
}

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
  // Each request is sent, batched and answered before the next, its hold left to lapse.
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
  // Table t, and its first row's files as the board holds them.
  await run(agent, [call("board.table.add", { id: "t", x: 0, y: 0, title: "Kit" })]);
  const table = () => actor.board.block("t")?.table;
  const row = table()?.rows[0]?.id ?? "";
  const files = () => table()?.rows.find((each) => each.id === row)?.files ?? [];
  const undo = async (client: CollaborationClient) => {
    await send(client.history(BOARD, "undo"));
    clock.advance(EDITING_IDLE_MS + 1);
  };
  return { actor, agent, other, run, send, row, files, undo, clock };
}

Deno.test("row files: attached in order, moved and taken away, one change each", async () => {
  const { agent, run, row, files } = await setup();
  const attached = await run(agent, [call("board.table.row.attach", {
    id: "t",
    row,
    files: [file("a", "png", "site.png"), file("b", "pdf", "plan.pdf"), file("c", "csv", "a.csv")],
  })]);
  assert(attached.type === "done", attached.type === "refused" ? attached.message : "");
  assertEquals(files().map((each) => each.name), ["site.png", "plan.pdf", "a.csv"]);
  // A file the row holds already stays where it is.
  await run(agent, [call("board.table.row.attach", {
    id: "t",
    row,
    files: [file("b", "pdf", "plan again.pdf"), file("d", "txt", "notes.txt")],
  })]);
  assertEquals(files().map((each) => each.name), ["site.png", "plan.pdf", "a.csv", "notes.txt"]);
  await run(agent, [call("board.table.row.file.move", {
    id: "t",
    row,
    asset: `${"d".repeat(64)}.txt`,
    to: 0,
  })]);
  assertEquals(files().map((each) => each.name), ["notes.txt", "site.png", "plan.pdf", "a.csv"]);
  // Past the last place is the end.
  await run(agent, [call("board.table.row.file.move", {
    id: "t",
    row,
    asset: `${"d".repeat(64)}.txt`,
    to: 19,
  })]);
  assertEquals(files().at(-1)?.name, "notes.txt");
  await run(agent, [
    call("board.table.row.cover", { id: "t", row, asset: `${"a".repeat(64)}.png` }),
  ]);
  await run(agent, [call("board.table.row.file.remove", {
    id: "t",
    row,
    asset: `${"a".repeat(64)}.png`,
  })]);
  // The cover went with its file.
  assertEquals(files().map((each) => each.name), ["plan.pdf", "a.csv", "notes.txt"]);
  assert(files().every((each) => each.cover !== true));
});

Deno.test("row files: two people attaching to one row at once both keep their files", async () => {
  const { agent, other, send, row, files, clock } = await setup();
  // Both are sent before either is answered, as two people dropping files at the same moment.
  const first = agent.run(BOARD, [call("board.table.row.attach", {
    id: "t",
    row,
    files: [file("a", "png", "mine.png")],
  })]);
  const second = other.run(BOARD, [call("board.table.row.attach", {
    id: "t",
    row,
    files: [file("b", "pdf", "theirs.pdf")],
  })]);
  const [one, two] = [await send(first), await send(second)];
  clock.advance(EDITING_IDLE_MS + 1);
  // The board answers the sender first and tells every other replica after, in later microtasks;
  // reading a replica before they run is a race a loaded machine loses.
  await settle();
  assertEquals([one.type, two.type], ["done", "done"]);
  assertEquals(files().map((each) => each.name).sort(), ["mine.png", "theirs.pdf"]);
  // Every replica holds both.
  assertEquals(
    agent.replica(BOARD)?.block("t")?.table?.rows.find((each) => each.id === row)?.files?.length,
    2,
  );
  assertEquals(
    other.replica(BOARD)?.block("t")?.table?.rows.find((each) => each.id === row)?.files?.length,
    2,
  );
});

Deno.test("row files: one undo takes back one attach, leaving a file attached by another since", async () => {
  const { agent, other, run, row, files, undo } = await setup();
  await run(agent, [call("board.table.row.attach", {
    id: "t",
    row,
    files: [file("a", "png", "one.png"), file("b", "pdf", "two.pdf")],
  })]);
  await run(other, [call("board.table.row.attach", {
    id: "t",
    row,
    files: [file("c", "csv", "theirs.csv")],
  })]);
  await undo(other);
  assertEquals(files().map((each) => each.name), ["one.png", "two.pdf"]);
  await undo(agent);
  assertEquals(files(), []);
});

Deno.test("hostile: a row removed, a locked table, a full row and forged files attach nothing", async () => {
  const { agent, run, row, files } = await setup();
  // A full row: 20 files, then one more refused naming the limit.
  const twenty = Array.from({ length: 20 }, (_, at) => ({
    asset: `${at.toString(16).padStart(2, "0").repeat(32)}.bin`,
    name: `part ${at}.bin`,
    bytes: 1,
  }));
  assert(
    (await run(agent, [call("board.table.row.attach", { id: "t", row, files: twenty })]))
      .type === "done",
  );
  const full = await run(agent, [call("board.table.row.attach", {
    id: "t",
    row,
    files: [file("f", "txt", "one more.txt")],
  })]);
  assert(full.type === "refused");
  assertEquals(full.code, "bad_block");
  assertEquals(files().length, 20);
  for (
    const forged of [
      [{ asset: "../../etc/passwd.png", name: "x", bytes: 1 }],
      [{ ...file("e", "pdf", "photo‮gnp.exe"), name: "photo‮gnp.exe" }],
      [{ ...file("e", "pdf", "x"), name: "..\\..\\x.pdf" }],
      [{ ...file("e", "pdf", "x"), width: 10, height: 10 }],
      [file("e", "exe", "setup.exe")],
    ]
  ) {
    const refused = await run(agent, [call("board.table.row.attach", {
      id: "t",
      row,
      files: forged,
    })]);
    assert(refused.type === "refused", JSON.stringify(forged));
  }
  // A row that is gone, or named by a prototype name, refuses the attach.
  for (const gone of ["gone", "__proto__", "constructor"]) {
    const refused = await run(agent, [call("board.table.row.attach", {
      id: "t",
      row: gone,
      files: [file("e", "pdf", "late.pdf")],
    })]);
    assert(refused.type === "refused", gone);
  }
  await run(agent, [call("board.block.lock", { ids: ["t"] })]);
  const locked = await run(agent, [call("board.table.row.file.remove", {
    id: "t",
    row,
    asset: twenty[0]?.asset ?? "",
  })]);
  assert(locked.type === "refused");
  assertEquals(files().length, 20);
});

Deno.test("row files: a row removed before the attach reaches the board refuses it", async () => {
  const { agent, other, run, row, files, actor } = await setup();
  await run(other, [call("board.table.row.remove", { id: "t", rows: [row] })]);
  const late = await run(agent, [call("board.table.row.attach", {
    id: "t",
    row,
    files: [file("a", "png", "late.png")],
  })]);
  assert(late.type === "refused");
  assertEquals(late.code, "missing");
  assertEquals(files(), []);
  assert(actor.board.block("t")?.table?.rows.every((each) => each.id !== row));
});
