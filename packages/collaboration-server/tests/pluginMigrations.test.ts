/**
 * @module
 * Each plugin's own migrations in the board worker (#1562, ADR-0358), with a fixture plugin that
 * has two steps: a board opened with the plugin on is brought forward, a plugin that is off is
 * never migrated and its blocks stay byte for byte, turning it on migrates every open board as one
 * batch every client hears and the vault keeps, two clients agree, and a newer stored version, a
 * missing step and a step that throws leave the board untouched and usable. Hostile plugin lists
 * are refused whole.
 */
import "./tableStandIn.ts";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  CrdtDocument,
  type PluginMigrationOptions,
  type PluginStep,
  pluginVersionOf,
} from "@notorious/model";
import type { ServerMessage } from "@notorious/protocol";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { leftReports, migrateDocumentPlugins, readPluginNames } from "../src/pluginMigrations.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The fixture plugin's two steps: tables from 1 to 3, each adding a field to every block.
 */
const STEPS: readonly PluginStep[] = [1, 2].map((from): PluginStep => ({
  plugin: "tables",
  from,
  describe: `tables ${from} to ${from + 1}`,
  migrate: (view) => {
    for (const block of view.items("blocks")) block.setDefault(`tables.step${from}`, true);
  },
}));

/**
 * A plugin's id, as the model's steps name it.
 */
type PluginId = PluginStep["plugin"];

const THREE: ReadonlyMap<PluginId, number> = new Map<PluginId, number>([["tables", 3]]);
const TO_THREE: PluginMigrationOptions = { steps: STEPS, targets: THREE };
const TABLES_ON = new Set(["tables"]);

/**
 * A board with a table and a note, committed.
 */
function tableBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "t1", kind: "table", x: 0, y: 0, w: 480, h: 220, title: "Costs" });
  board.addBlock({ id: "n1", kind: "note", x: 600, y: 0, w: 320, h: 180, text: "a" });
  board.commit("a table");
  return board;
}

/**
 * A document read back from `bytes`, as the next open reads the stored board.
 */
function reopenedFrom(bytes: Uint8Array): CrdtDocument {
  const document = CrdtDocument.create();
  document.import(bytes);
  return document;
}

/**
 * A server with the board open, its batches kept as the vault would keep them, and two clients
 * subscribed, each hearing every message and holding a replica.
 */
async function setup(board: Board = tableBoard()) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  // The vault's end: every batch handed to it is kept and told kept.
  const kept: Uint8Array[] = [];
  server.openBoard(BOARD, board, (update) => {
    kept.push(update);
    return Promise.resolve();
  });
  // Two people on their own connections, each hearing every message and holding a replica.
  const heard: ServerMessage[][] = [];
  const replicas: Board[] = [];
  const clients: CollaborationClient[] = [];
  for (const name of ["Ana", "Ben"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    clients.push(client);
    const messages: ServerMessage[] = [];
    client.listen((message) => messages.push(message));
    heard.push(messages);
    const hello = client.hello({ kind: "person", name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    replicas.push(await subscribed);
  }
  const step = async () => {
    await settle();
    clock.advance(20);
    await settle();
  };
  return { server, board, kept, heard, replicas, clients, step };
}

Deno.test("opening a board with the plugin on brings its data forward; with it off, byte for byte", () => {
  const on = tableBoard();
  const result = migrateDocumentPlugins(BOARD, on.document, TABLES_ON, TO_THREE);
  assertEquals(result.migrated, [{ plugin: "tables", from: 1, to: 3 }]);
  assertEquals(pluginVersionOf(on.document, "tables"), 3);
  const off = tableBoard();
  const before = off.document.exportCanonicalSnapshot();
  assertEquals(migrateDocumentPlugins(BOARD, off.document, new Set(), TO_THREE).migrated, []);
  assertEquals(off.document.exportCanonicalSnapshot(), before, "a plugin that is off is untouched");
});

Deno.test("turning the plugin on migrates an open board as one batch both clients hear and the vault keeps", async () => {
  const { server, board, kept, heard, replicas, step } = await setup();
  const keptBefore = kept.length;
  server.migratePlugins(TABLES_ON, TO_THREE);
  await step();
  assertEquals(pluginVersionOf(board.document, "tables"), 3);
  for (const messages of heard) {
    const batch = messages.find((message) => message.type === "changes");
    assert(batch !== undefined && batch.type === "changes", "each client hears the batch");
    assertEquals(batch.commits.map((commit) => commit.session), ["board"]);
  }
  assert(kept.length > keptBefore, "the vault is handed the change");
  for (const replica of replicas) {
    assertEquals(pluginVersionOf(replica.document, "tables"), 3, "every replica agrees");
    assertEquals(
      replica.document.exportCanonicalSnapshot(),
      board.document.exportCanonicalSnapshot(),
    );
  }
  // Told again, nothing is behind, so nothing more is sent.
  const batches = heard[0]?.length ?? 0;
  server.migratePlugins(TABLES_ON, TO_THREE);
  await step();
  assertEquals(heard[0]?.length ?? 0, batches);
});

Deno.test("a plugin that is off is never migrated on an open board, and its blocks stay byte for byte", async () => {
  const { server, board, heard, step } = await setup();
  const before = board.document.exportCanonicalSnapshot();
  server.migratePlugins(new Set(["frames", "stickies"]), TO_THREE);
  await step();
  assertEquals(board.document.exportCanonicalSnapshot(), before);
  assertFalse(heard.some((messages) => messages.some((message) => message.type === "changes")));
});

Deno.test("a step that throws, a missing step and a newer version leave the board untouched and usable", async () => {
  const throwing: PluginStep = {
    plugin: "tables",
    from: 2,
    describe: "breaks",
    migrate: () => {
      throw new RangeError("a step that breaks");
    },
  };
  const broken: PluginMigrationOptions = {
    steps: [STEPS[0] ?? throwing, throwing],
    targets: THREE,
  };
  const missing: PluginMigrationOptions = { steps: [], targets: THREE };
  for (const options of [broken, missing]) {
    const { server, board, heard, step } = await setup();
    const before = board.block("t1");
    server.migratePlugins(TABLES_ON, options);
    await step();
    // A step that throws is put back as it was; a missing one runs nothing.
    assertEquals(board.block("t1"), before, "the block holds what it held");
    assertEquals(pluginVersionOf(board.document, "tables"), 1);
    assertFalse(heard.some((messages) => messages.some((message) => message.type === "changes")));
    assertEquals(board.block("t1")?.title, "Costs", "the board is still read");
  }
  const meta = tableBoard().document;
  migrateDocumentPlugins(BOARD, meta, TABLES_ON, TO_THREE);
  const before = meta.exportCanonicalSnapshot();
  const result = migrateDocumentPlugins(BOARD, meta, TABLES_ON, {
    steps: STEPS,
    targets: new Map<PluginId, number>([["tables", 2]]),
  });
  assertEquals(result.left.map((left) => left.reason), ["newer"]);
  assertEquals(meta.exportCanonicalSnapshot(), before);
});

Deno.test("a plugin left as it was is answered with the board, for the person to be told (#1572)", async () => {
  const throwing: PluginStep = {
    plugin: "tables",
    from: 1,
    describe: "breaks",
    migrate: () => {
      throw new RangeError("a step that breaks");
    },
  };
  const { server, board, step } = await setup();
  const before = board.block("t1");
  const left = server.migratePlugins(TABLES_ON, {
    steps: [throwing, ...STEPS.slice(1)],
    targets: THREE,
  });
  await step();
  assertEquals(left, [{ board: BOARD, plugin: "tables", reason: "failed" }]);
  assertEquals(board.block("t1"), before, "the board holds what it held");
  // What threw stays in the log: the answer names only the board, the plugin and why.
  assertFalse(JSON.stringify(left).includes("breaks"));
  assertEquals(server.migratePlugins(new Set(), TO_THREE), [], "a plugin that is off is not left");
  assertEquals(leftReports(BOARD, []), []);
});
Deno.test("quitting mid-migration keeps the board as it was: a run is one change or none", () => {
  // A run commits once, after every step: a quit before that commit leaves the stored board as it
  // was, and the next open runs the steps again from the version it finds.
  const board = tableBoard();
  const saved = board.document.exportSnapshot();
  const halfway: PluginMigrationOptions = { steps: STEPS.slice(0, 1), targets: THREE };
  const stopped = migrateDocumentPlugins(BOARD, board.document, TABLES_ON, halfway);
  assertEquals(stopped.left.map((left) => left.reason), ["missing"]);
  assertEquals(
    board.document.exportCanonicalSnapshot(),
    Board.open(reopenedFrom(saved)).document.exportCanonicalSnapshot(),
    "the first step was not kept alone",
  );
  const reopened = CrdtDocument.create();
  reopened.import(saved);
  assertEquals(pluginVersionOf(reopened, "tables"), 1, "the version it was stored at");
  const result = migrateDocumentPlugins(BOARD, reopened, TABLES_ON, TO_THREE);
  assertEquals(result.migrated, [{ plugin: "tables", from: 1, to: 3 }]);
});

Deno.test("two replicas migrating the same board at once agree", () => {
  const board = tableBoard();
  const one = CrdtDocument.create();
  one.import(board.document.exportSnapshot());
  const other = CrdtDocument.create();
  other.import(board.document.exportSnapshot());
  migrateDocumentPlugins(BOARD, one, TABLES_ON, TO_THREE);
  migrateDocumentPlugins(BOARD, other, TABLES_ON, TO_THREE);
  one.import(other.exportSince(null));
  other.import(one.exportSince(null));
  assertEquals(one.exportCanonicalSnapshot(), other.exportCanonicalSnapshot());
  assertEquals(pluginVersionOf(one, "tables"), 3);
  assertEquals(Board.open(one).block("t1")?.title, "Costs");
});

Deno.test("a full disk: a batch the vault cannot keep yet leaves the migrated board open and usable", async () => {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = tableBoard();
  // The vault worker keeps trying while the disk is full, so the batch is never confirmed.
  server.openBoard(BOARD, board, () => new Promise<void>(() => {}));
  server.migratePlugins(TABLES_ON, TO_THREE);
  await settle();
  clock.advance(20);
  await settle();
  assertEquals(pluginVersionOf(board.document, "tables"), 3);
  assertEquals(board.block("t1")?.title, "Costs", "the board is still read");
  server.closeBoard(BOARD);
});

Deno.test("a plugin list is read whole: prototype words are names, anything else is refused", () => {
  assertEquals(readPluginNames(["tables", "frames"]), new Set(["tables", "frames"]));
  assertEquals(readPluginNames([]), new Set());
  for (const word of PROTOTYPE_WORDS) {
    const read = readPluginNames([word]);
    // A name of letters is read and matches no plugin; one with other characters is refused.
    assertEquals(read === null, !/^[A-Za-z]{1,32}$/.test(word), word);
  }
  for (const hostile of ["tables", null, 7, { length: 1 }, ["<script>"], ["a".repeat(33)]]) {
    if (hostile === "tables") continue;
    assertEquals(readPluginNames(hostile), null, JSON.stringify(hostile));
  }
  assertEquals(readPluginNames(Array.from({ length: 65 }, () => "tables")), null, "too many");
});

Deno.test("an undo planned before a plugin's step ran on the board is refused across it", async () => {
  const { server, clients, step } = await setup();
  const ana = clients[0];
  assert(ana !== undefined);
  const set = { command: "board.background.set", input: { name: "dark_gray" } };
  const ran = ana.run(BOARD, [set]);
  await step();
  assertEquals((await ran).type, "done");
  server.migratePlugins(TABLES_ON, TO_THREE);
  await step();
  const undo = ana.history(BOARD, "undo");
  await step();
  const reply = await undo;
  assertEquals(reply.type, "refused");
  assert(
    reply.type === "refused" && reply.message.includes("across an update"),
    JSON.stringify(reply),
  );
  // A change made after the step undoes as before.
  const again = ana.run(BOARD, [{ command: "board.background.set", input: { name: null } }]);
  await step();
  assertEquals((await again).type, "done");
  const later = ana.history(BOARD, "undo");
  await step();
  assertEquals((await later).type, "done");
});
