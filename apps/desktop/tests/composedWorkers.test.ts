/**
 * @module
 * The board-reading workers the app composes with the plugin packages' model parts (#1590,
 * ADR-0368). Each composed worker starts from its app entry in exactly the fence of its package's
 * module: the permissions it is given and the ones it reports holding are the same with or without
 * the composition. A worker composed with the stamps plugin's model part adds a stamp; a worker
 * started without it (its package's own module) refuses one by name and keeps a stamp already on
 * the board byte for byte while another block is edited and merged. Hostile: an entry from the
 * network, a file that is no module, a second composition and a stamp with prototype names.
 */
import "../workers/composedModel.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import { blockDefinition } from "@notorious/model/blocks";
import {
  BOARD_WORKER_URL as PACKAGE_BOARD_WORKER,
  CollaborationClient,
  portTransport,
} from "@notorious/collaboration-server";
import {
  COMPOSED_ROLES,
  composeWorkerEntries,
  CONTENT_THREAD,
  EXPORT_THREAD,
  HISTORY_THREAD,
  startThread,
  THREAD_SPECIFICATIONS,
  threadPermissions,
  type ThreadSpecification,
  workerEntryOf,
  workerOptions,
} from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

const BOARD = "01JB8Q00000000000000000STP";

/**
 * The specification of each composed role, as the core starts it.
 */
function specificationOf(role: string): ThreadSpecification {
  const listed = [...THREAD_SPECIFICATIONS, EXPORT_THREAD, HISTORY_THREAD, CONTENT_THREAD];
  const found = listed.find((thread) => thread.role === role);
  assert(found !== undefined, role);
  return found;
}

/**
 * The folders a thread is given, in a new temporary folder.
 */
async function paths() {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-composed-" }));
  return { vault: root, searchIndex: root, exportFolder: root, journal: root };
}

Deno.test("a composed worker's entry is refused unless it is a module on this computer", () => {
  const good = { ...APP_WORKER_ENTRIES };
  for (
    const entry of [
      new URL("https://example.com/vaultWorker.ts"),
      new URL("data:text/javascript,postMessage(1)"),
      new URL("file:///C:/notorious/vaultWorker.js"),
      "file:///C:/notorious/vaultWorker.ts",
    ]
  ) {
    const entries = { ...good, "vault-io": entry };
    assertThrows(() => Reflect.apply(composeWorkerEntries, undefined, [entries]), Error);
  }
  for (const word of PROTOTYPE_WORDS) {
    const entries = { ...good };
    Reflect.deleteProperty(entries, "search");
    Reflect.set(entries, word, APP_WORKER_ENTRIES.search);
    assertThrows(() => Reflect.apply(composeWorkerEntries, undefined, [entries]), Error, "", word);
  }
  // Nothing refused was composed: every thread still starts from its package's module.
  for (const role of COMPOSED_ROLES) {
    const module = specificationOf(role).module;
    assertEquals(workerEntryOf(module).href, module.href, role);
  }
});

Deno.test("each composed worker starts from its app entry in exactly its package module's fence", async () => {
  const given = await paths();
  try {
    const before = new Map<string, unknown>();
    for (const role of COMPOSED_ROLES) {
      const specification = specificationOf(role);
      const thread = await startThread(specification, given);
      const held = (await thread.channel.ping()).permissions;
      before.set(role, [threadPermissions(specification, given), held]);
      thread.channel.close();
    }
    composeWorkerEntries(APP_WORKER_ENTRIES);
    // The same entries again change nothing; other entries are refused.
    composeWorkerEntries(APP_WORKER_ENTRIES);
    const other = { ...APP_WORKER_ENTRIES, history: APP_WORKER_ENTRIES.search };
    assertThrows(() => composeWorkerEntries(other), Error, "composed already");
    for (const role of COMPOSED_ROLES) {
      const specification = specificationOf(role);
      assertEquals(workerEntryOf(specification.module).href, APP_WORKER_ENTRIES[role].href, role);
      const thread = await startThread(specification, given);
      const after = [
        threadPermissions(specification, given),
        (await thread.channel.ping()).permissions,
      ];
      thread.channel.close();
      assertEquals(after, before.get(role), `${role}: the same fence, given and held`);
      assertEquals(workerOptions(specification, given).deno, {
        permissions: threadPermissions(specification, given),
      });
    }
    // A specification naming any other module starts from it as it is.
    const impostor = new URL("./impostor.ts", import.meta.url);
    assertEquals(workerEntryOf(impostor).href, impostor.href);
  } finally {
    await Deno.remove(given.vault, { recursive: true });
  }
});

/**
 * A board worker started from `module` in the board thread's fence, with a board holding one
 * stamp and one note opened in it, a client subscribed, and every batch it sends the vault kept.
 */
async function openStampBoard(module: URL) {
  const specification = specificationOf("board");
  const given = await paths();
  const worker = new Worker(module, workerOptions({ ...specification, module }, given));
  // A board with a note and a stamp, made here, where the stamps plugin is composed.
  const board = Board.create();
  board.addBlock({ id: "note-1", kind: "note", x: 0, y: 0, w: 320, h: 180, text: "kept" });
  board.addBlock({ id: "stamp-1", kind: "stamp", x: 400, y: 0, w: 48, h: 48 });
  board.commit("a note and a stamp");
  const state = board.document.exportSnapshot();
  // As the vault worker does, each batch is kept and told kept.
  const vault = new MessageChannel();
  const appended: Uint8Array[] = [];
  vault.port1.onmessage = (event) => {
    appended.push(event.data);
    vault.port1.postMessage({ kept: appended.length });
  };
  const opened = new Promise((done) => {
    worker.addEventListener("message", (event) => {
      if (event.data?.type === "collaboration.opened") done(event.data);
    });
  });
  worker.postMessage({ type: "collaboration.open", id: 1, board: BOARD, state }, [vault.port2]);
  await opened;
  // One agent connected and subscribed, the way the core connects a client.
  const channel = new MessageChannel();
  worker.postMessage({ type: "collaboration.connect" }, [channel.port2]);
  const client = new CollaborationClient(portTransport(channel.port1));
  await client.hello({ kind: "agent", name: "Scout" });
  await client.subscribe(BOARD);
  const close = async () => {
    client.close();
    vault.port1.close();
    worker.terminate();
    await Deno.remove(given.vault, { recursive: true });
  };
  return { client, state, appended, close };
}

/**
 * The board read from `state` with every kept batch after it, in this process, which is
 * composed with the stamps plugin and so reads the stamp whole.
 */
function replayed(state: Uint8Array, appended: readonly Uint8Array[]): Board {
  const replay = CrdtDocument.create();
  replay.import(state);
  for (const update of appended) replay.import(update);
  return Board.open(replay);
}

Deno.test("the app's board worker knows the stamp; a worker without the plugin keeps it as stored", async () => {
  assert(blockDefinition("stamp") !== undefined, "this process is composed with the stamps plugin");
  const stamp = { id: "stamp-2", kind: "stamp", x: 500, y: 0, w: 48, h: 48 } as const;
  const composed = await openStampBoard(BOARD_WORKER_URL);
  try {
    const added = await composed.client.command(BOARD, [{ action: "add", block: stamp }]);
    assertEquals(added.type, "done", JSON.stringify(added));
  } finally {
    await composed.close();
  }
  const bare = await openStampBoard(PACKAGE_BOARD_WORKER);
  try {
    // The stamp's definition is not in this worker: adding one is refused by name.
    const refused = await bare.client.command(BOARD, [{ action: "add", block: stamp }]);
    assertEquals(refused.type, "refused", JSON.stringify(refused));
    assert(refused.type === "refused" && !refused.message.includes("stamp"), refused.type);
    // An edit of the note is planned, kept and merged, and the stored stamp comes through it
    // byte for byte.
    const before = replayed(bare.state, []).block("stamp-1");
    assert(before !== undefined, "the stamp is on the board");
    const moved = await bare.client.command(BOARD, [{ action: "move", id: "note-1", x: 9, y: 9 }]);
    assertEquals(moved.type, "done", JSON.stringify(moved));
    await new Promise((done) => setTimeout(done, 200));
    assert(bare.appended.length > 0, "the move reached the vault");
    const merged = replayed(bare.state, bare.appended);
    assertEquals(merged.block("note-1")?.x, 9);
    assertEquals(merged.block("stamp-1"), before, "every field of the stamp as it was stored");
  } finally {
    await bare.close();
  }
});

Deno.test("a stamp named like an inherited property is refused by the composed worker", async () => {
  const composed = await openStampBoard(BOARD_WORKER_URL);
  try {
    for (const word of PROTOTYPE_WORDS) {
      const style = JSON.parse(JSON.stringify({ stamp: word }));
      const block = { id: "stamp-3", kind: "stamp", x: 0, y: 0, w: 48, h: 48, style } as const;
      const answer = await composed.client.command(BOARD, [{ action: "add", block }]);
      assertEquals(answer.type, "refused", word);
    }
  } finally {
    await composed.close();
  }
});
