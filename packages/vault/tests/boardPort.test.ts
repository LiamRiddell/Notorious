/**
 * @module
 *
 * The port a loaded board's changes arrive on (vaultMessages.ts `load` and `unload`): each save
 * confirms how many of the port's batches a chunk holds, counted per port; and unloading a
 * board whose end marker is slow saves what came in and keeps taking the late batches until
 * the marker arrives, so none is lost (#478); and a batch that cannot be taken in is listed in
 * the vault's health and never confirmed, nor is any after it, while the rest still save (#476).
 */
import { newBoard } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { assertFasterThan, present } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import { BOARD_END } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import {
  handleVaultMessage,
  newId,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * A worker state with a vault open in a fresh folder and one board, removed after `run`.
 */
async function withWorker(
  run: (state: VaultWorkerState, board: string, reopen: () => Promise<Board>) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-port-" }));
  const folder = join(root, "vault");
  const replica = newId();
  const state = new VaultWorkerState();
  state.endWaitMs = 50;
  state.service = await VaultService.start(folder, replica, true);
  const board = present((await newBoard(state.service, "Budget")).board);
  // The board as a fresh start of the vault reads it from disk.
  const reopen = async () => {
    await state.service?.close();
    state.service = null;
    const again = await VaultService.start(folder, replica, false);
    try {
      const document = CrdtDocument.create();
      document.import(await again.loadBoard(board));
      return Board.open(document);
    } finally {
      await again.close();
    }
  };
  try {
    await run(state, board, reopen);
  } finally {
    await state.service?.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The board worker's end of a loaded board's port: its own copy of the board, and the
 * confirmations it has heard.
 */
interface BoardEnd {
  readonly port: MessagePort;
  readonly document: CrdtDocument;
  readonly saved: number[];
  /**
   * The `{ kept: n }` counts heard: how many of the port's batches are kept (ADR-0317).
   */
  readonly kept: number[];
}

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
 * Loads `board` over a new port, as the core does for a board worker.
 */
async function load(state: VaultWorkerState, board: string): Promise<BoardEnd> {
  const channel = new MessageChannel();
  const saved: number[] = [];
  const kept: number[] = [];
  channel.port2.onmessage = (event) => {
    const count = ownField(event.data, "saved");
    if (typeof count === "number") saved.push(count);
    const held = ownField(event.data, "kept");
    if (typeof held === "number") kept.push(held);
  };
  const reply = await ask(state, { type: "vault.board.load", board }, [channel.port1]);
  assert(reply.type === "vault.reply", JSON.stringify(reply));
  const value = reply.value;
  assert(typeof value === "object" && value !== null && "state" in value);
  assert(value.state instanceof Uint8Array);
  const document = CrdtDocument.create();
  document.import(value.state);
  return { port: channel.port2, document, saved, kept };
}

/**
 * A change on the board worker's copy, as it sends it: a note `id` added.
 */
function addNote(end: BoardEnd, id: string): Uint8Array {
  const before = end.document.version();
  const edited = Board.open(end.document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  edited.commit();
  return end.document.exportSince(before);
}

/**
 * Waits until `done` holds, or fails after two seconds.
 */
async function until(done: () => boolean, what: string): Promise<void> {
  const stop = Date.now() + 2_000;
  while (!done()) {
    if (Date.now() > stop) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

Deno.test("board port: each save confirms the port's batches a chunk holds", async () => {
  await withWorker(async (state, board) => {
    const end = await load(state, board);
    end.port.postMessage(addNote(end, "n1"));
    end.port.postMessage(addNote(end, "n2"));
    await until(() => state.vault().receivedCount(board) === 2, "both batches");
    await ask(state, { type: "vault.board.flush", board });
    await until(() => end.saved.length > 0, "a confirmation");
    assertEquals(end.saved.at(-1), 2);
    end.port.close();
  });
});

Deno.test("board port: an end marker later than the wait loses no batch (#478)", async () => {
  await withWorker(async (state, board, reopen) => {
    const end = await load(state, board);
    end.port.postMessage(addNote(end, "early"));
    // The board worker is slow: the unload gives up waiting before its last batch is sent.
    const unloaded = await ask(state, { type: "vault.board.unload", board });
    assertEquals(unloaded, { type: "vault.reply", id: 1, value: null });
    // What came in before the wait ran out is saved at once.
    await until(() => end.saved.at(-1) === 1, "the early batch saved");
    end.port.postMessage(addNote(end, "late"));
    end.port.postMessage(BOARD_END);
    await until(() => state.vault().receivedCount(board) === 2, "the late batch taken in");
    // The end marker lets the board go, saving the late batch.
    await until(() => !state.ends.has(board), "the board let go");
    const saved = await reopen();
    assert(saved.hasBlock("early"));
    assert(saved.hasBlock("late"), "the batch sent after the wait ran out is saved");
  });
});

Deno.test("board port: edge: a board loaded again before the late end marker stays loaded", async () => {
  await withWorker(async (state, board, reopen) => {
    const first = await load(state, board);
    await ask(state, { type: "vault.board.unload", board });
    // The core opens the board again while the old port is still finishing.
    const second = await load(state, board);
    first.port.postMessage(addNote(first, "old"));
    second.port.postMessage(addNote(second, "new"));
    first.port.postMessage(BOARD_END);
    await until(() => state.vault().receivedCount(board) === 2, "both ports' batches");
    // The old port's end marker does not let go of the board the new port is using.
    second.port.postMessage(addNote(second, "after"));
    await until(() => state.vault().receivedCount(board) === 3, "the batch after the old end");
    await ask(state, { type: "vault.board.flush", board });
    await until(() => second.saved.length > 0, "a confirmation on the new port");
    // Each port is told only of its own batches.
    assertEquals(second.saved.at(-1), 2);
    second.port.close();
    const saved = await reopen();
    for (const id of ["old", "new", "after"]) assert(saved.hasBlock(id), id);
  });
});

Deno.test("board port: hostile: an end marker that never comes keeps the board and its changes", async () => {
  await withWorker(async (state, board, reopen) => {
    const end = await load(state, board);
    await ask(state, { type: "vault.board.unload", board });
    end.port.postMessage(addNote(end, "orphan"));
    await until(() => state.vault().receivedCount(board) === 1, "the batch");
    end.port.close();
    // Closing the vault saves the board it still holds.
    const saved = await reopen();
    assert(saved.hasBlock("orphan"));
  });
});

Deno.test("board port: hostile: a damaged batch is listed, never confirmed, and loses nothing else (#476)", async () => {
  await withWorker(async (state, board, reopen) => {
    const end = await load(state, board);
    const good = addNote(end, "before");
    // Another writer's copy, from before the damaged batch, so its change does not build on it.
    const other = { ...end, document: CrdtDocument.create() };
    other.document.import(end.document.exportSince(null));
    const cut = addNote(end, "cut");
    end.port.postMessage(good);
    end.port.postMessage(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    end.port.postMessage(cut.slice(0, Math.floor(cut.byteLength / 2)));
    end.port.postMessage(addNote(other, "after"));
    // A batch built on the damaged one waits for it, so it is never confirmed either.
    end.port.postMessage(addNote(end, "built-on-it"));
    await until(() => state.vault().receivedCount(board) === 3, "the batches taken in");
    await ask(state, { type: "vault.board.flush", board });
    await until(() => end.saved.length > 0, "a confirmation");
    // Only the batch before the damaged one is confirmed: the board worker keeps the rest.
    assertEquals(end.saved, [1]);
    const skipped = state.vault().health().skipped;
    assertEquals(skipped.length, 1, "one entry for the board's damaged batches");
    assertEquals(skipped[0]?.problem, "corrupt");
    assert(skipped[0]?.path.includes(board), "the entry names the board's folder");
    end.port.close();
    const saved = await reopen();
    assert(saved.hasBlock("before"));
    assert(saved.hasBlock("after"), "a good batch after the damaged one still saves");
  });
});

Deno.test("board port: hostile: an oversized batch is refused as too large, not taken in", async () => {
  await withWorker(async (state, board) => {
    await load(state, board);
    const vault = state.vault();
    assertEquals(vault.append(board, new Uint8Array(256 * 1024 * 1024 + 1)), false);
    assertEquals(vault.append(board, new Uint8Array(0)), false, "an empty batch is no update");
    assertEquals(vault.receivedCount(board), 0);
    const problems = vault.health().skipped.map((file) => file.problem).sort();
    assertEquals(problems, ["corrupt", "too_large"]);
    // The same problem again adds no entry, however many batches have it.
    for (let index = 0; index < 50; index += 1) vault.append(board, new Uint8Array([index]));
    assertEquals(vault.health().skipped.length, 2);
  });
});

/**
 * The blocks of the history copy the worker answers for `board`.
 */
async function historyBlocks(state: VaultWorkerState, board: string): Promise<string[]> {
  const reply = await ask(state, { type: "vault.board.history", board });
  assert(reply.type === "vault.reply", JSON.stringify(reply));
  const value = reply.value;
  assert(typeof value === "object" && value !== null && "state" in value);
  assert(value.state instanceof Uint8Array);
  const document = CrdtDocument.create();
  document.import(value.state);
  return [...Board.open(document).blocks().keys()].sort();
}

Deno.test("board port: a history copy holds the batches still on their way when it was asked", async () => {
  await withWorker(async (state, board) => {
    const end = await load(state, board);
    end.port.postMessage(addNote(end, "n1"));
    // The board worker's last batch is still on its way when the copy is asked: here it is
    // sent only once the fence arrives, ahead of the answer on the same port.
    const late = addNote(end, "n2");
    end.port.onmessage = (event) => {
      const fence = ownField(event.data, "fence");
      if (typeof fence !== "number") return;
      end.port.postMessage(late);
      end.port.postMessage({ fenced: fence });
    };
    assertEquals(await historyBlocks(state, board), ["n1", "n2"]);
    assertEquals(state.fences.get(board)?.waiting, 0);
    end.port.close();
  });
});

Deno.test("board port: hostile: a board worker that never answers its fence holds a copy only for the wait", async () => {
  await withWorker(async (state, board) => {
    state.fenceWaitMs = 30;
    const end = await load(state, board);
    end.port.postMessage(addNote(end, "n1"));
    await until(() => state.vault().receivedCount(board) === 1, "the batch");
    end.port.onmessage = () => {
      // Answers only with what is no answer.
      end.port.postMessage({ fenced: "all" });
      end.port.postMessage(JSON.parse('{"__proto__": {"fenced": 99}}'));
    };
    const started = performance.now();
    assertEquals(await historyBlocks(state, board), ["n1"]);
    assert(performance.now() - started >= 25, "the copy waited for the fence");
    assertEquals(state.fences.get(board)?.waiting, 0);
    end.port.close();
  });
});

Deno.test("board port: a board whose end marker came copies at once, with no fence", async () => {
  await withWorker(async (state, board) => {
    state.fenceWaitMs = 5_000;
    const end = await load(state, board);
    end.port.postMessage(addNote(end, "n1"));
    end.port.postMessage(BOARD_END);
    await until(() => !state.fences.has(board), "the fence let go");
    const started = performance.now();
    assertEquals(await historyBlocks(state, board), ["n1"]);
    assertFasterThan(performance.now() - started, 2_000, "the time limit");
  });
});

Deno.test("board port: edge: a board loaded again lets go of the old port's fences", async () => {
  await withWorker(async (state, board) => {
    state.fenceWaitMs = 5_000;
    const first = await load(state, board);
    const before = state.fences.get(board);
    const second = await load(state, board);
    assert(before !== undefined && state.fences.get(board) !== before);
    // The old port's fence asks nothing more; the new port's answers.
    assertEquals(before.waiting, 0);
    second.port.onmessage = (event) => {
      const fence = ownField(event.data, "fence");
      if (typeof fence === "number") second.port.postMessage({ fenced: fence });
    };
    assertEquals(await historyBlocks(state, board), []);
    first.port.close();
    second.port.close();
  });
});

Deno.test("board port: each batch is told kept once the vault holds it, before any save (ADR-0317)", async () => {
  await withWorker(async (state, board) => {
    const end = await load(state, board);
    end.port.postMessage(addNote(end, "n1"));
    end.port.postMessage(addNote(end, "n2"));
    await until(() => end.kept.at(-1) === 2, "both batches kept");
    assertEquals(end.saved, [], "kept long before the half-second save");
    assertEquals(end.kept, [1, 2]);
    end.port.close();
  });
});

Deno.test("board port: hostile: a damaged batch is never told kept, nor is any after it", async () => {
  await withWorker(async (state, board) => {
    const end = await load(state, board);
    end.port.postMessage(addNote(end, "before"));
    end.port.postMessage(new Uint8Array([0xde, 0xad]));
    end.port.postMessage(addNote(end, "after"));
    await until(() => state.vault().receivedCount(board) === 2, "the good batches taken in");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(end.kept, [1]);
    end.port.close();
  });
});

Deno.test("board port: adversarial: with a journal that cannot be written, a save is what keeps a batch", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-port-" }));
  const journalFolder = join(root, "journal");
  // A file where the journal folder should be refuses every write, as a full disk would.
  await Deno.writeTextFile(journalFolder, "in the way");
  const state = new VaultWorkerState();
  state.service = await VaultService.start(join(root, "vault"), newId(), true, journalFolder);
  try {
    const board = present((await newBoard(state.service, "Budget")).board);
    const end = await load(state, board);
    end.port.postMessage(addNote(end, "n1"));
    end.port.postMessage(addNote(end, "n2"));
    await until(() => state.vault().receivedCount(board) === 2, "both batches");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(end.kept, [], "a batch only in memory is not kept");
    await ask(state, { type: "vault.board.flush", board });
    await until(() => end.kept.at(-1) === 2, "kept once saved");
    assertEquals(end.saved.at(-1), 2);
    end.port.close();
  } finally {
    await state.service?.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
  }
});

/**
 * What the core does after the board's worker failed: the vault worker retires the board's
 * ports, then the board is loaded again over a new port.
 */
async function reload(state: VaultWorkerState, board: string): Promise<BoardEnd> {
  const retired = await ask(state, { type: "vault.board.retire", board });
  assertEquals(retired, { type: "vault.reply", id: 1, value: null });
  return await load(state, board);
}

Deno.test("board port: a failed worker's late batch is not taken in once the board is reloaded (#3900)", async () => {
  await withWorker(async (state, board, reopen) => {
    const failed = await load(state, board);
    failed.port.postMessage(addNote(failed, "before"));
    await until(() => state.vault().receivedCount(board) === 1, "the batch before the failure");
    // The core reloads the board: the state it hands the new worker is what the vault keeps.
    const fresh = await reload(state, board);
    assert(Board.open(fresh.document).hasBlock("before"));
    // The failed worker's last batch arrives after the reload read the vault.
    failed.port.postMessage(addNote(failed, "late"));
    fresh.port.postMessage(addNote(fresh, "new"));
    await until(() => state.vault().receivedCount(board) === 2, "the new worker's batch");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(state.vault().receivedCount(board), 2, "the late batch was not taken in");
    fresh.port.close();
    // The vault keeps what the view was given and what the new worker added, and not the late one.
    const saved = await reopen();
    assert(saved.hasBlock("before") && saved.hasBlock("new"));
    assert(!saved.hasBlock("late"), "the replaced worker's batch never reached the vault");
  });
});

Deno.test("board port: hostile: retiring a board with no earlier port, or twice, changes nothing", async () => {
  await withWorker(async (state, board, reopen) => {
    const first = await reload(state, board);
    const second = await reload(state, board);
    first.port.postMessage(addNote(first, "stale"));
    second.port.postMessage(addNote(second, "kept"));
    await until(() => state.vault().receivedCount(board) === 1, "the live port's batch");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(state.vault().receivedCount(board), 1);
    second.port.close();
    const saved = await reopen();
    assert(saved.hasBlock("kept") && !saved.hasBlock("stale"));
  });
});

Deno.test("board port: fault injection: a retired port's end marker does not let go of the new port", async () => {
  await withWorker(async (state, board) => {
    const failed = await load(state, board);
    const fresh = await reload(state, board);
    failed.port.postMessage(BOARD_END);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert(state.ends.has(board), "the new port still holds the board");
    assert(state.retirements.has(board));
    fresh.port.postMessage(addNote(fresh, "after"));
    await until(() => state.vault().receivedCount(board) === 1, "the new port still takes batches");
    fresh.port.close();
  });
});
