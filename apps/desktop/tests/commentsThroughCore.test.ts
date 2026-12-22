/**
 * Comments end to end (#208, ADR-0192): a thread started through the bridge reaches the page as a
 * patch carrying that thread, a reply sends only the thread that changed, a removed thread is
 * named in `commentsRemoved`, the threads are in the board's snapshot after the vault is opened
 * again, and the board's JSON Canvas export carries them under `notoriousComments`. The core is
 * composed as the app composes it (ADR-0364): the comments plugin's commands in its registry and
 * the app's board worker planning their edits; the patches, the snapshot and the export are the
 * core's readers of the stored threads.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { exportBoard } from "@notorious/model";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, boardForExport, PageBridge } from "@notorious/core";
import { present } from "#test-kit";
import type { BoardPatchView } from "@notorious/protocol";
import {
  ask,
  askBoard,
  command,
  follow,
  patchOf,
  scanEvents,
  treeChangeOf,
} from "@notorious/core/testing";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

/**
 * The first patch after `cursor` for which `wanted` holds.
 */
async function patchWhere(
  bridge: PageBridge,
  cursor: number,
  wanted: (patch: BoardPatchView) => boolean,
): Promise<BoardPatchView> {
  const found = await scanEvents(bridge, cursor, (event) => {
    if (event.name !== "board.patch") return undefined;
    const patch = patchOf(event);
    return wanted(patch) ? patch : undefined;
  }, "a matching patch");
  return found.value;
}

/**
 * Runs one command on `board` through the bridge, as the page does.
 */
async function run(bridge: PageBridge, board: string, name: string, input: unknown): Promise<void> {
  const answer = await ask(bridge, {
    type: "board.run",
    board,
    commands: [{ command: name, input }],
    note: null,
  });
  assertEquals(answer["ok"], true, JSON.stringify(answer));
}

Deno.test("comments: sent to the page as patches, saved, and exported", async () => {
  // Start a thread, reply, remove it and start another, watching the patches the page gets.
  const root = await Deno.makeTempDir({ prefix: "notorious-comments-" });
  const appState = new MemoryAppState();
  let board = "";
  const start = () =>
    AppCore.start(
      {
        appState,
        person: "Sam",
        defaultLocation: join(root, "Documents"),
        pluginCommands: CORE_PLUGIN_PACKAGES,
        boardWorker: BOARD_WORKER_URL,
      },
      () => newId(),
    );
  const core = await start();
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const tree = await askBoard(bridge, { name: "Plan" });
    board = present(treeChangeOf(tree).board, "the new board");
    await core.openBoard(board);
    await follow(bridge, `board/${board}`);
    const { cursor } = await bridge.next(-1);
    await run(bridge, board, "board.comment.add", {
      id: "t1",
      anchor: { type: "board", x: 10, y: 20 },
      text: "Is this right?",
    });
    const added = await patchWhere(bridge, cursor, (patch) => patch.comments !== undefined);
    assertEquals(added.comments?.map((thread) => thread.id), ["t1"]);
    assertEquals(added.comments?.[0]?.messages[0]?.text, "Is this right?");
    const { cursor: next } = await bridge.next(-1);
    await run(bridge, board, "board.comment.reply", { thread: "t1", text: "Yes" });
    const replied = await patchWhere(bridge, next, (patch) => patch.comments !== undefined);
    assertEquals(replied.comments?.[0]?.messages.length, 2);
    const { cursor: last } = await bridge.next(-1);
    await run(bridge, board, "board.comment.remove", { thread: "t1" });
    const removed = await patchWhere(bridge, last, (patch) => patch.commentsRemoved !== undefined);
    assertEquals(removed.commentsRemoved, ["t1"]);
    await run(bridge, board, "board.comment.add", {
      id: "t2",
      anchor: { type: "board", x: 1, y: 2 },
      text: "Kept",
    });
  } finally {
    bridge.close();
    await core.close();
  }
  const again = await start();
  try {
    await again.reopenLast();
    const snapshot = await again.openBoard(board);
    assertEquals(snapshot.comments.map((thread) => thread.id), ["t2"]);
    const canvas = exportBoard(boardForExport("Plan", snapshot), "canvas")[0]?.text ?? "";
    const comments: unknown = Reflect.get(JSON.parse(canvas), "notoriousComments");
    assert(Array.isArray(comments));
    assertEquals(comments.length, 1);
  } finally {
    await again.close();
  }
  await Deno.remove(root, { recursive: true });
});

Deno.test("comments (#209): a resolution and a read point reach the page, and survive a reopen", async () => {
  // Resolve a thread and read it, watching the patches, then open the vault again.
  const root = await Deno.makeTempDir({ prefix: "notorious-comment-reads-" });
  const appState = new MemoryAppState();
  let board = "";
  const start = () =>
    AppCore.start(
      {
        appState,
        person: "Sam",
        defaultLocation: join(root, "Documents"),
        pluginCommands: CORE_PLUGIN_PACKAGES,
        boardWorker: BOARD_WORKER_URL,
      },
      () => newId(),
    );
  const core = await start();
  const bridge = new PageBridge(core);
  try {
    await ask(
      bridge,
      command("app.vault.create", {
        name: "Trip",
        location: join(root, "Trip"),
      }),
    );
    const tree = await askBoard(bridge, { name: "Plan" });
    board = present(treeChangeOf(tree).board, "the new board");
    await core.openBoard(board);
    await follow(bridge, `board/${board}`);
    await run(bridge, board, "board.comment.add", {
      id: "t1",
      anchor: { type: "board", x: 1, y: 2 },
      text: "Open question",
    });
    const { cursor } = await bridge.next(-1);
    await run(bridge, board, "board.comment.resolve", { thread: "t1" });
    const resolved = await patchWhere(
      bridge,
      cursor,
      (patch) =>
        patch.comments?.some((thread) => thread.resolved !== undefined) ===
          true,
    );
    assertEquals(resolved.comments?.[0]?.resolved?.by, {
      kind: "person",
      name: "Sam",
    });
    assertEquals(
      resolved.commentReads,
      undefined,
      "a resolution carries no read points",
    );
    const { cursor: next } = await bridge.next(-1);
    await run(bridge, board, "board.comment.mark_read", { thread: "t1" });
    const read = await patchWhere(
      bridge,
      next,
      (patch) => patch.commentReads !== undefined,
    );
    assertEquals(read.commentReads?.map((point) => point.thread), ["t1"]);
    assertEquals(read.comments, undefined, "a read sends no thread");
  } finally {
    bridge.close();
    await core.close();
  }
  const again = await start();
  try {
    await again.reopenLast();
    const snapshot = await again.openBoard(board);
    assert(snapshot.comments[0]?.resolved !== undefined);
    assertEquals(snapshot.commentReads.map((point) => point.thread), ["t1"]);
  } finally {
    await again.close();
  }
  await Deno.remove(root, { recursive: true });
});
