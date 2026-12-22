/**
 * @module
 * The pool sends each board its vault's plugin floors with its open (#1717, ADR-0408 §1), and the
 * board worker reads them whole: floors it cannot read refuse the open by name and leave the pool
 * and its other boards working. The gate itself is tested through the app's composed board worker
 * (`apps/desktop/tests/kindFloorsThroughWorker.test.ts`), since this package's own worker joins no
 * plugin's model part and so knows no plugin's kinds.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { CollaborationClient } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { newId } from "@notorious/vault";
import { BoardPool, startBoardWorker } from "../src/boardPool.ts";

/**
 * A board holding a frame, as the vault worker hands it over.
 */
function framed(): Uint8Array {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 800, h: 600, title: "Q3" });
  board.commit("a frame");
  return board.document.exportSince(null);
}

/**
 * The vault worker's end of a board's port, as far as a writer's answer needs it: each batch
 * that arrives is told kept (ADR-0317). Answers the board worker's end.
 */
function keepingPort(): MessagePort {
  const channel = new MessageChannel();
  let kept = 0;
  channel.port1.onmessage = (event) => {
    if (event.data instanceof Uint8Array) channel.port1.postMessage({ kept: kept += 1 });
  };
  return channel.port2;
}

/**
 * Connects a writer of `kind` to `board` on `pool`.
 */
async function writer(
  pool: BoardPool,
  board: string,
  kind: "person" | "agent",
): Promise<CollaborationClient> {
  const client = new CollaborationClient(pool.connect(board));
  await client.hello({ kind, name: kind === "agent" ? "Research agent" : "Sam" });
  await client.subscribe(board);
  return client;
}

/**
 * Renames frame `f1` on `board` as `client` with the registered command, answering the refusal.
 */
function renamed(client: CollaborationClient, board: string) {
  return client.run(board, [{ command: "board.block.rename", input: { id: "f1", title: "x" } }]);
}

/**
 * Renames frame `f1` on `board` as `client`, answering the refusal's code or `done`.
 */
async function rename(client: CollaborationClient, board: string): Promise<string> {
  const reply = await renamed(client, board);
  return reply.type === "refused" ? reply.code : reply.type;
}

Deno.test("kind floors: floors the worker cannot read refuse the open, and the pool keeps working", async () => {
  const pool = await BoardPool.start(1, startBoardWorker, { spare: false });
  try {
    await pool.usePlugins(["notes", "frames"]);
    for (
      const floors of [
        new Map([["Frames", 2]]),
        new Map([["frames", -1]]),
        new Map([["__proto__", 1.5]]),
        new Map([["<script>", 2]]),
      ]
    ) {
      const board = newId();
      await assertRejects(
        () => pool.open(board, framed(), keepingPort(), undefined, null, floors),
      );
      assert(!pool.isOpen(board), JSON.stringify([...floors]));
    }
    // Floors it reads open the board, whose writers' edits go through.
    const board = newId();
    await pool.open(board, framed(), keepingPort(), undefined, null, new Map([["frames", 1]]));
    const client = await writer(pool, board, "person");
    assertEquals(await rename(client, board), "done");
    client.close();
  } finally {
    await pool.close();
  }
});
