/**
 * The person's own cursor is never sent back to them as someone else's (#620): on a board opened
 * directly (one with no parent board) and on a sub board opened from a board link, neither the
 * board's snapshot nor its presence events name the person's own session, while an agent on the
 * board is still named.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { present } from "#test-kit";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, askBoard, command, cursorNow, follow, recordOf, treeChangeOf } from "../testing.ts";

/**
 * A core on a fresh temporary folder with a vault open, and a bridge to it, closed after `run`.
 */
async function withVault(run: (core: AppCore, bridge: PageBridge) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-cursor-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    await run(core, bridge);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The sessions each presence event after `cursor` names, waiting until one names `until`.
 */
async function presenceUntil(
  bridge: PageBridge,
  cursor: number,
  until: (sessions: readonly string[]) => boolean,
): Promise<string[][]> {
  const seen: string[][] = [];
  for (let tries = 0; tries < 40; tries++) {
    const { events, cursor: next } = await bridge.next(cursor);
    cursor = next;
    for (const event of events) {
      if (event.name !== "board.presence") continue;
      const presence = recordOf(event.data)["presence"];
      const sessions = Array.isArray(presence)
        ? presence.map((entry) => String(recordOf(entry)["session"]))
        : [];
      seen.push(sessions);
      if (until(sessions)) return seen;
    }
  }
  return seen;
}

/**
 * Opens `board` as the page does, points at it, has an agent point too, and checks the person's
 * own session is never named while the agent's is.
 */
async function ownCursorHidden(core: AppCore, bridge: PageBridge, board: string): Promise<void> {
  const snapshot = recordOf(await ask(bridge, { type: "board.open", board }));
  const session = String(snapshot["session"]);
  assert(session !== "", "the page is told its own session");
  await follow(bridge, `board/${board}`);
  const cursor = await cursorNow(bridge);
  // The person points; an agent arrives and points too.
  await ask(bridge, { type: "board.presence", board, cursor: { x: 10, y: 20 }, selection: [] });
  const agent = new CollaborationClient(await core.connectAgent(board));
  await agent.hello({ kind: "agent", name: "Research agent" });
  await agent.subscribe(board);
  const agentSession = present(agent.peer?.session, "the agent's session");
  agent.presence(board, { x: 5, y: 5 }, []);
  await ask(bridge, { type: "board.presence", board, cursor: { x: 30, y: 40 }, selection: [] });
  const seen = await presenceUntil(bridge, cursor, (sessions) => sessions.includes(agentSession));
  assert(seen.some((sessions) => sessions.includes(agentSession)), "the agent is named");
  assertEquals(seen.flat().includes(session), false, "the person's own session never is");
  const again = recordOf(await ask(bridge, { type: "board.open", board }));
  const named = Array.isArray(again["presence"])
    ? again["presence"].map((entry) => recordOf(entry)["session"])
    : [];
  assertEquals(named.includes(session), false, "nor in the board's snapshot");
  agent.close();
}

Deno.test("own cursor: never named on a board with no parent board", async () => {
  await withVault(async (core, bridge) => {
    const tree = await askBoard(bridge, { name: "Plan" });
    await ownCursorHidden(core, bridge, present(treeChangeOf(tree).board, "the board"));
  });
});

Deno.test("own cursor: never named on a sub board opened from a board link", async () => {
  await withVault(async (core, bridge) => {
    const parent = present(
      treeChangeOf(await askBoard(bridge, { name: "Plan" })).board,
      "the parent board",
    );
    const child = present(
      treeChangeOf(await askBoard(bridge, { name: "Detail" })).board,
      "the sub board",
    );
    // The parent links to the sub board, as New sub board leaves it.
    const link = {
      command: "board.block.add",
      input: {
        block: { id: "l1", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target: child },
      },
    };
    await ask(bridge, { type: "board.open", board: parent });
    await ask(bridge, { type: "board.run", board: parent, commands: [link], note: null });
    await ownCursorHidden(core, bridge, parent);
    await ownCursorHidden(core, bridge, child);
  });
});
