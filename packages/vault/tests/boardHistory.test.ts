/**
 * A board's history read for a replay (vaultService.ts `boardHistory`, #339): a loaded board
 * answers every change it has taken in, saved or not; a board not loaded is read from its
 * files and stays unloaded, with nothing written; and a board the vault does not hold, a
 * removed one, or an id that is not a vault id is refused, the last before the vault is touched.
 */
import { newBoard } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { Board, BoardHistoryReader, CrdtDocument } from "@notorious/model";
import {
  handleVaultMessage,
  newId,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * A fresh vault folder with one board, removed after `run`.
 */
async function withVault(
  run: (vault: VaultService, board: string, folder: string, replica: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-history-" }));
  const folder = join(root, "vault");
  const replica = newId();
  const vault = await VaultService.start(folder, replica, true);
  try {
    const board = present((await newBoard(vault, "Budget")).board);
    await run(vault, board, folder, replica);
  } finally {
    await vault.close().catch(() => {});
    await removeWithRetry(root);
  }
}

/**
 * A change to `board` as the board worker sends it: a note `id` added, with its own note so
 * it stays a change of its own.
 */
async function addNote(vault: VaultService, board: string, id: string): Promise<Uint8Array> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  edited.commit(`add ${id}`);
  return document.exportSince(before);
}

/**
 * How many changes a history holds.
 */
function changesIn(history: Uint8Array): number {
  const reader = BoardHistoryReader.open(history);
  let count = 0;
  while (!reader.done) count += [...reader.read(100)].length;
  reader.free();
  return count;
}

/**
 * Every file under `folder` with its size, to show nothing was written.
 */
function filesUnder(folder: string, prefix = ""): string[] {
  return [...Deno.readDirSync(join(folder, prefix))].flatMap((entry) => {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory) return filesUnder(folder, path);
    return [`${path} ${Deno.statSync(join(folder, path)).size}`];
  }).sort();
}

Deno.test("board history: a loaded board answers every change it took in, saved or not", async () => {
  await withVault(async (vault, board) => {
    const start = changesIn((await vault.boardHistory(board)).state);
    vault.append(board, await addNote(vault, board, "n1"));
    vault.append(board, await addNote(vault, board, "n2"));
    // Not saved yet: the history still holds both changes.
    assertEquals(changesIn((await vault.boardHistory(board)).state), start + 2);
    const document = CrdtDocument.create();
    document.import((await vault.boardHistory(board)).state);
    assert(Board.open(document).hasBlock("n2"));
  });
});

Deno.test("board history: a board is loaded as a snapshot that keeps every change", async () => {
  await withVault(async (vault, board) => {
    vault.append(board, await addNote(vault, board, "n1"));
    const loaded = await vault.loadBoard(board);
    // Update bytes hold the same board and take many times longer to write and to read (ADR-0712).
    assertEquals(CrdtDocument.meta(loaded).kind, "snapshot");
    assertEquals(changesIn(loaded), changesIn((await vault.boardHistory(board)).state));
    const document = CrdtDocument.create();
    document.import(loaded);
    assert(Board.open(document).hasBlock("n1"));
  });
});

Deno.test("board history: a board not loaded is read from its files and nothing is written", async () => {
  await withVault(async (vault, board, folder, replica) => {
    vault.append(board, await addNote(vault, board, "n1"));
    await vault.close();
    const again = await VaultService.start(folder, replica, false);
    try {
      const before = filesUnder(folder);
      const history = await again.boardHistory(board);
      assert(changesIn(history.state) >= 2);
      assertEquals(history.archive, [], "a board that keeps its whole history has no archive");
      // Reading it twice, at once, answers the same and leaves the folder as it was.
      const [left, right] = await Promise.all([
        again.boardHistory(board),
        again.boardHistory(board),
      ]);
      assertEquals(left, right);
      assertEquals(filesUnder(folder), before);
      assertEquals(again.receivedCount(board), 0, "the board was not loaded");
    } finally {
      await again.close();
    }
  });
});

Deno.test("board history: a board removed from the tree, or never in it, is refused", async () => {
  await withVault(async (vault, board) => {
    const entry = present(vault.entries().find((item) => item.documentId === board)).id;
    await vault.remove(entry);
    await assertRejects(() => vault.boardHistory(board), Error, "no board");
    await assertRejects(() => vault.boardHistory(newId()), Error, "no board");
    await expectPrototypeUntouched(async () => {
      for (const word of [...PROTOTYPE_WORDS, "../../etc/passwd", "", board.toLowerCase()]) {
        await assertRejects(() => vault.boardHistory(word), Error);
      }
    });
  });
});

Deno.test("board history message: an id not in its form is refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  const cases = ["../x", "constructor", "", 7, null, "A".repeat(27)];
  for (const board of cases) {
    const message = { id: 1, type: "vault.board.history", board };
    assert(handleVaultMessage(state, message, [], (reply) => replies.push(reply)));
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(replies.length, cases.length);
  for (const reply of replies) {
    assert(reply.type === "error");
    assertEquals(reply.code, "invalid_message", "refused for the input, not for the missing vault");
  }
});
