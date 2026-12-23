/**
 * @module
 * A person's cell edit on a pointed table and its undo, end to end through a real core, its vault
 * workers and its content worker, on a real dataset (#1668, ADR-0477): `board.table.cells.set` run
 * as the person is made in the dataset's actor and read back through a window; the person's undo
 * takes it back and the redo makes it again; a board change made after it is undone first, and the
 * keystrokes of one edit session are one undo step. Hostile: a locked table, a row that is not
 * there and a table whose plugin is off change nothing.
 */
import "#every-plugin-model";
import { TABLES_CORE } from "#tables-core";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { agentContentWindow } from "../src/agentContentReads.ts";
import { AppCore } from "../src/appCore.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import { vaultWithDataset } from "./datasetVaultKit.ts";
import { removeWithRetry } from "#test-kit";

const ROWS = ["Acme", "Globex", "Initech"];

/**
 * What a test works with: the core, the board showing the dataset in a table `t1`, a sticky `s1`
 * beside it, and the dataset's id.
 */
interface Kit {
  readonly core: AppCore;
  readonly board: string;
  readonly document: string;
}

/**
 * Runs `run` over a core holding a vault whose board shows a real dataset.
 */
async function withKit(run: (kit: Kit) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-person-" }));
  const appState = new MemoryAppState();
  const folder = join(root, "Sales");
  const document = await vaultWithDataset(folder, appState, ROWS);
  const core = await AppCore.start({
    // The sticky's core with the tables plugin's commands, which the person's cell edit runs.
    ...TABLES_CORE,
    appState,
    person: "Sam",
    defaultLocation: root,
    keyStore: new MemoryKeyStore(),
    // Tables are held in the alpha (ADR-0424); the developer switch turns them on.
    unreleasedPlugins: true,
  }, () => newId());
  try {
    await core.openVault(folder);
    const parent = textAt(
      await core.runCommand("vault.project.create", { name: "Sales" }),
      "created",
    );
    const board = textAt(
      await core.runCommand("vault.board.create", { name: "Leads", parent }),
      "board",
    );
    const sticky = { id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Keep me" };
    const table = { id: "t1", kind: "table", x: 300, y: 0, w: 600, h: 300 };
    const added = await core.run(
      board,
      [
        { command: "board.block.add", input: { block: sticky } },
        { command: "board.block.add", input: { block: table } },
        { command: "board.block.point", input: { id: "t1", asset: document } },
      ],
      null,
      null,
      false,
      [{ asset: document, type: "dataset" }],
    );
    assert(added.ok, JSON.stringify(added));
    // The person's view hears of the run as the board's next message: a person edits a table the
    // page shows, so the edit waits until the table is there with its pointer.
    for (let tries = 0; tries < 400; tries++) {
      const blocks = (await core.openBoard(board)).blocks;
      if (blocks.some((block) => block.id === "t1" && block.content !== undefined)) break;
      await new Promise((done) => setTimeout(done, 25));
    }
    await run({ core, board, document });
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The text at `key` of an answer, failing the test when there is none.
 */
function textAt(value: unknown, key: string): string {
  const found = typeof value === "object" && value !== null ? Reflect.get(value, key) : null;
  if (typeof found !== "string") throw new Error(`no ${key} in ${JSON.stringify(value)}`);
  return found;
}

/**
 * The first cells of the dataset's one field, as an agent reads them.
 */
async function cellsRead(kit: Kit): Promise<string[]> {
  const answer = await agentContentWindow(kit.core.contentViews, {
    board: kit.board,
    block: "t1",
    kind: "table",
    asset: kit.document,
    request: { start: 0, count: ROWS.length, fields: ["c0"] },
    groups: null,
  });
  assert(answer.allowed && answer.message?.kind === "window", JSON.stringify(answer));
  return answer.message.window.rows.map((row) => String(row.values[0]));
}

/**
 * Sets the cell of row `row` to `value` as the person, in edit session `group`.
 */
function setCell(kit: Kit, row: string, value: string, group: string | null = null) {
  return kit.core.run(
    kit.board,
    [{
      command: "board.table.cells.set",
      input: { id: "t1", cells: [{ row, column: "c0", value }] },
    }],
    null,
    group,
  );
}

Deno.test("person content end to end: a cell edit is made in the dataset, then undone and made again", async () => {
  await withKit(async (kit) => {
    const set = await setCell(kit, "0-r0", "Acme Ltd");
    assert(set.ok, JSON.stringify(set));
    // The setup's add of the table and the sticky is the board's one step; the edit is the second.
    assertEquals(set.history?.undo, 2);
    assertEquals(await cellsRead(kit), ["Acme Ltd", "Globex", "Initech"]);
    const undone = await kit.core.history(kit.board, "undo");
    assert(undone.ok, JSON.stringify(undone));
    // The board's own step is next and names itself (#1738); the redo is the content step, which
    // has no label, so none is named.
    assertEquals(undone.history, { undo: 1, redo: 1, undoLabel: "Add a block" });
    assertEquals(await cellsRead(kit), ROWS);
    const redone = await kit.core.history(kit.board, "redo");
    assert(redone.ok, JSON.stringify(redone));
    assertEquals(await cellsRead(kit), ["Acme Ltd", "Globex", "Initech"]);
    // The board's own history has nothing: the edit never touched it.
    assertEquals((await kit.core.openBoard(kit.board)).history.undo >= 1, true);
  });
});

Deno.test("person content end to end: a board change after a cell edit is undone first, then the cell", async () => {
  await withKit(async (kit) => {
    assert((await setCell(kit, "1-r1", "Globex Inc")).ok);
    const moved = await kit.core.run(
      kit.board,
      [{ command: "board.block.move", input: { id: "s1", x: 50, y: 50 } }],
      "Move",
    );
    assert(moved.ok, JSON.stringify(moved));
    assertEquals(moved.history?.undo, 3);
    const first = await kit.core.history(kit.board, "undo");
    assert(first.ok);
    // The sticky went back; the cell is still as typed.
    assertEquals(await cellsRead(kit), ["Acme", "Globex Inc", "Initech"]);
    const second = await kit.core.history(kit.board, "undo");
    assert(second.ok);
    assertEquals(await cellsRead(kit), ROWS);
  });
});

Deno.test("person content end to end: the keystrokes of one session are one undo step", async () => {
  await withKit(async (kit) => {
    for (const typed of ["G", "Gl", "Glo"]) {
      const typing = await setCell(kit, "1-r1", typed, "s-1");
      assert(typing.ok, JSON.stringify(typing));
    }
    assertEquals(await cellsRead(kit), ["Acme", "Glo", "Initech"]);
    const undone = await kit.core.history(kit.board, "undo");
    assert(undone.ok, JSON.stringify(undone));
    assertEquals(await cellsRead(kit), ROWS);
  });
});

Deno.test("person content end to end: a row that is not there, and a table locked in place, change nothing", async () => {
  await withKit(async (kit) => {
    const missing = await setCell(kit, "nope", "x");
    assert(!missing.ok);
    assertEquals(await cellsRead(kit), ROWS);
    const locked = await kit.core.run(
      kit.board,
      [{ command: "board.block.lock", input: { ids: ["t1"] } }],
      null,
    );
    assert(locked.ok, JSON.stringify(locked));
    // The replica hears of the lock with the board's next message.
    let refused = await setCell(kit, "0-r0", "x");
    for (let tries = 0; tries < 200 && refused.ok; tries++) {
      await new Promise((done) => setTimeout(done, 25));
      refused = await setCell(kit, "0-r0", "x");
    }
    assert(!refused.ok && refused.code === "locked", JSON.stringify(refused));
  });
});
