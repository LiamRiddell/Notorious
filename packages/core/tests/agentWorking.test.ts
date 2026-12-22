/**
 * A board an agent is changing shows it on its card (#251): the core notices an agent's edits
 * through its connection, tells the page, and lets it go once the agent goes quiet or the vault
 * closes.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { WORKING_MS } from "../src/attachedVault.ts";
import { present } from "#test-kit";
import { treeChangeOf } from "../testing.ts";

Deno.test("working: an agent's edit marks its board, and closing the vault lets it go", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-working-" }));
  const options = {
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  };
  const core = await AppCore.start(options, () => newId());
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const created = await runBoardCommand(core, { name: "Budget" });
    const board = present(treeChangeOf(created).board, "the new board");
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(board);
    // Reading is not working: only an edit marks the board.
    assertEquals((await core.snapshot()).working, []);
    await agent.run(board, [{
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 } },
    }]);
    assertEquals((await core.snapshot()).working, [board]);
    const told = events.filter((event) => event.type === "boards.working");
    assertEquals(told.length, 1);
    assert(told[0]?.type === "boards.working" && told[0].boards.includes(board));
    // A second edit while still working tells the page nothing new.
    await agent.run(board, [{ command: "board.block.move", input: { id: "n1", x: 10, y: 10 } }]);
    assertEquals(events.filter((event) => event.type === "boards.working").length, 1);
    agent.close();
    stop();
    await core.runCommand("app.vault.create", { name: "Other", location: root });
    assertEquals((await core.snapshot()).working, []);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("working: a board stays marked for fifteen seconds after the last edit", () => {
  assertEquals(WORKING_MS, 15_000);
});
