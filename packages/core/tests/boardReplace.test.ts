/**
 * Find and replace end to end (#1252): `board.text.replace` set through the bridge as the page
 * sends it replaces the words across the board's families, answers how much it changed and which
 * block it left because it is locked, reaches the page in a patch, and one undo puts it all back.
 * A replacement that is hidden text is refused and the board keeps its words.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { present } from "#test-kit";
import { ask, askBoard, command, cursorNow, follow, nextEvent, treeChangeOf } from "../testing.ts";

Deno.test("replace: through the core, the answer names what changed and what was left, and undo restores", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-replace-" });
  const core = await AppCore.start(
    {
      ...STICKY_CORE,
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const tree = await askBoard(bridge, { name: "Plan" });
    const board = present(treeChangeOf(tree).board, "the new board");
    await follow(bridge, `board/${board}`);
    const add = (id: string, kind: string, text: string) => ({
      command: "board.block.add",
      input: { block: { id, kind, x: 0, y: 0, w: 320, h: 120, text } },
    });
    const setup = [
      add("n1", "note", "the team plan"),
      add("n2", "note", "team notes"),
      add("n3", "sticky", "no match here"),
      { command: "board.block.lock", input: { ids: ["n2"] } },
    ];
    assertEquals(
      (await ask(bridge, { type: "board.run", board, commands: setup, note: null }))["ok"],
      true,
    );
    // The page sends the replace as it sends every command.
    const replace = {
      command: "board.text.replace",
      input: { find: "team", replace: "crew" },
    };
    const sent = await cursorNow(bridge);
    const done = await ask(bridge, { type: "board.run", board, commands: [replace], note: null });
    assertEquals(done["ok"], true);
    await nextEvent(bridge, sent, "board.patch");
    assertEquals(done["replaced"], { occurrences: 1, items: 1, skipped: 1 });
    const skipped = done["skipped"];
    assert(Array.isArray(skipped) && skipped.length === 1);
    assertEquals(skipped[0], {
      id: "n2",
      kind: "note",
      reason: "locked",
      by: { kind: "person", name: "Sam" },
    });
    const after = await core.openBoard(board);
    assertEquals(after.blocks.find((block) => block.id === "n1")?.text, "the crew plan");
    assertEquals(after.blocks.find((block) => block.id === "n2")?.text, "team notes");
    // One undo takes the whole replace back.
    const before = await cursorNow(bridge);
    assertEquals((await ask(bridge, { type: "board.history", board, step: "undo" }))["ok"], true);
    await nextEvent(bridge, before, "board.patch");
    const undone = await core.openBoard(board);
    assertEquals(undone.blocks.find((block) => block.id === "n1")?.text, "the team plan");
    // A replacement that is hidden text is refused whole, and nothing changes.
    const hidden = { command: "board.text.replace", input: { find: "team", replace: "a\u202Eb" } };
    const refused = await ask(bridge, { type: "board.run", board, commands: [hidden], note: null });
    assertEquals(refused["ok"], false);
    assertEquals(
      (await core.openBoard(board)).blocks.find((block) => block.id === "n1")?.text,
      "the team plan",
    );
  } finally {
    bridge.close();
    await core.close();
  }
});
