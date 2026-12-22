/**
 * @module
 * A content window through the page bridge (#1754): the page opens one by board and block, is
 * answered its subscription number, and hears the window's messages on the board's topic. Until
 * blocks carry their pointer (#1663) every block points at nothing, so the window is refused as
 * unreadable, never left waiting. Hostile: a board the window's vault does not hold, a block id
 * that is no id, and a close of a window that is not open.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { present } from "#test-kit";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, askBoard, command, follow, nextEvent, send, treeChangeOf } from "../testing.ts";

/**
 * A core with a vault and one board, its bridge following the board.
 */
async function withBoard(
  run: (bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-content-window-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const board = present(treeChangeOf(await askBoard(bridge, { name: "Plan" })).board, "board");
    await follow(bridge, `board/${board}`);
    await run(bridge, board);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

const REQUEST = { start: 0, count: 60, fields: ["name"] };

Deno.test("content window bridge: a block that points at nothing is refused on the board's topic", async () => {
  await withBoard(async (bridge, board) => {
    const { cursor } = await bridge.next(-1);
    const reply = await send(bridge, {
      type: "content.window.open",
      board,
      block: "t1",
      request: REQUEST,
    });
    assert(reply.ok);
    const subscription = reply.value;
    assert(typeof subscription === "number" && subscription >= 1);
    const event = await nextEvent(bridge, cursor, "board.content.window");
    assertEquals(event.data, {
      board,
      subscription,
      message: { kind: "refused", reason: "unreadable" },
    });
    const closed = await send(bridge, { type: "content.window.close", board, subscription: 999 });
    assert(closed.ok, "closing a window that is not open does nothing");
  });
});

Deno.test("content window bridge: a board not in the vault and a block that is no id are refused", async () => {
  await withBoard(async (bridge, board) => {
    const missing = await send(bridge, {
      type: "content.window.open",
      board: "01JB8Q00000000000000000XYZ",
      block: "t1",
      request: REQUEST,
    });
    assert(!missing.ok);
    for (const block of ["../t1", "__proto__/x", "", "a".repeat(65)]) {
      const bad = await send(bridge, {
        type: "content.window.open",
        board,
        block,
        request: REQUEST,
      });
      assert(!bad.ok, block);
    }
  });
});
