/**
 * @module
 * The heads of a board's version on disk (`vault.board.saved`, ADR-0719): what a kept place names
 * must still be there after a crash, so the answer waits for the board worker's batches and their
 * save, and a save that fails answers nothing.
 */
import { newBoard } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import { ownField } from "@notorious/validation";
import {
  boardFolder,
  handleVaultMessage,
  newId,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * Sends `message` to the worker and answers its reply.
 */
function ask(
  state: VaultWorkerState,
  message: Record<string, unknown>,
  ports: MessagePort[] = [],
): Promise<VaultReply> {
  return new Promise((resolve) => {
    assert(handleVaultMessage(state, { id: 1, ...message }, ports, resolve));
  });
}

/**
 * Runs `run` with a vault worker's state, one board's id and the vault's folder.
 */
async function withWorker(
  run: (state: VaultWorkerState, board: string, folder: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-saved-" }));
  const folder = join(root, "vault");
  const state = new VaultWorkerState();
  state.service = await VaultService.start(folder, newId(), true);
  try {
    await run(state, present((await newBoard(state.service, "Plan")).board), folder);
  } finally {
    await state.service?.close().catch(() => {});
    await removeWithRetry(root);
  }
}

/**
 * Loads `board` as the core does for a board worker: that worker's port and its own copy.
 */
async function load(
  state: VaultWorkerState,
  board: string,
): Promise<{ port: MessagePort; document: CrdtDocument }> {
  const channel = new MessageChannel();
  const reply = await ask(state, { type: "vault.board.load", board }, [channel.port1]);
  assert(reply.type === "vault.reply", JSON.stringify(reply));
  const bytes = ownField(reply.value, "state");
  assert(bytes instanceof Uint8Array);
  const document = CrdtDocument.create();
  document.import(bytes);
  return { port: channel.port2, document };
}

/**
 * The bytes of a note `id` added to the board worker's copy.
 */
function addNote(document: CrdtDocument, id: string): Uint8Array {
  const before = document.version();
  const board = Board.open(document);
  board.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  board.commit();
  return document.exportSince(before);
}

Deno.test("saved point: it names a batch still on its way when it was asked, and that batch is on disk", async () => {
  await withWorker(async (state, board, folder) => {
    const { port, document } = await load(state, board);
    const late = addNote(document, "late");
    port.onmessage = (event) => {
      const fence = ownField(event.data, "fence");
      if (typeof fence !== "number") return;
      port.postMessage(late);
      port.postMessage({ fenced: fence });
    };
    const reply = await ask(state, { type: "vault.board.saved", board });
    assertEquals(reply, { type: "vault.reply", id: 1, value: document.frontiers() });
    // The folder as a crash at this moment leaves it, opened by another start.
    const copy = `${folder}-crashed`;
    await copyFolder(folder, copy);
    const again = await VaultService.start(copy, newId(), false);
    try {
      const reopened = CrdtDocument.create();
      reopened.import(await again.loadBoard(board));
      assert(reopened.versionOfFrontiers(document.frontiers()) !== null);
    } finally {
      await again.close();
    }
    port.close();
  });
});

Deno.test("saved point: edge: a board that is not loaded has none", async () => {
  await withWorker(async (state, board) => {
    await present(state.service).unload(board);
    const reply = await ask(state, { type: "vault.board.saved", board });
    assertEquals(reply, { type: "vault.reply", id: 1, value: null });
  });
});

Deno.test("saved point: fault injection: a save that fails is refused, never an unsaved place", async () => {
  await withWorker(async (state, board, folder) => {
    const { port, document } = await load(state, board);
    const chunks = join(folder, boardFolder(board), "changes");
    const kept = `${chunks}-kept`;
    await Deno.rename(chunks, kept);
    await Deno.writeTextFile(chunks, "in the way");
    const service = present(state.service);
    service.append(board, addNote(document, "unsaved"));
    const refused = await ask(state, { type: "vault.board.saved", board });
    assertEquals(refused.type, "error");
    await Deno.remove(chunks);
    await Deno.rename(kept, chunks);
    const reply = await ask(state, { type: "vault.board.saved", board });
    assertEquals(reply, { type: "vault.reply", id: 1, value: document.frontiers() });
    port.close();
  });
});

Deno.test("saved point: hostile: a request with no board's id is refused", async () => {
  await withWorker(async (state) => {
    for (const board of ["", "../../etc", 7, null]) {
      const reply = await ask(state, { type: "vault.board.saved", board });
      assertEquals(reply.type, "error", String(board));
    }
  });
});

/**
 * Copies a folder and everything in it.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    if (entry.isDirectory) await copyFolder(source, join(to, entry.name));
    else await Deno.copyFile(source, join(to, entry.name));
  }
}
