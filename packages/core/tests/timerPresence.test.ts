/**
 * A board timer goes from the page through the core to everyone on the board (#993, ADR-0240):
 * the page's `board.presence` carries `timer`, the core passes it to the collaboration client,
 * and an agent on the board reads it in the person's presence entry as sent. A timer the Core API
 * refuses never reaches the board.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { present } from "#test-kit";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, askBoard, command, send, treeChangeOf } from "../testing.ts";

/**
 * A core on a fresh temporary folder with a vault and one board open, and a bridge to it,
 * closed after `run`.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-timer-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const tree = await askBoard(bridge, { name: "Plan" });
    const board = present(treeChangeOf(tree).board, "the board");
    await ask(bridge, { type: "board.open", board });
    await run(core, bridge, board);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Waits until `ready` answers true, up to two seconds.
 */
async function waitFor(ready: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !ready(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

Deno.test("timer presence: the page's timer reaches an agent on the board as sent (#993)", async () => {
  await withBoard(async (core, bridge, board) => {
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(board);
    const timerOf = () => agent.presenceOf(board).find((entry) => entry.name === "Sam")?.timer;
    const timer = { left: 120_000, length: 180_000, paused: false };
    await ask(bridge, { type: "board.presence", board, cursor: null, selection: [], timer });
    await waitFor(() => timerOf() !== undefined);
    assertEquals(timerOf(), timer);
    // Stopping is presence without it.
    await ask(bridge, { type: "board.presence", board, cursor: null, selection: [] });
    await waitFor(() => timerOf() === undefined);
    assertEquals(timerOf(), undefined);
    agent.close();
  });
});

Deno.test("timer presence: hostile: the Core API refuses a timer the protocol would (#993)", async () => {
  await withBoard(async (_core, bridge, board) => {
    const refused = [
      { left: 2, length: 1, paused: false },
      { left: 0, length: 21_600_001, paused: false },
      { left: -5, length: 10, paused: true },
      { left: 0, length: 10, paused: false, constructor: {} },
      "10:00",
    ];
    for (const timer of refused) {
      const reply = await send(bridge, {
        type: "board.presence",
        board,
        cursor: null,
        selection: [],
        timer,
      });
      assert(!reply.ok, JSON.stringify(timer));
    }
  });
});
