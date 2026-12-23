/**
 * @module
 * A gesture on a whole board through the page bridge (#1324): the page sends one call per block,
 * and a drag of 10,000 blocks goes from the bridge through the core to the board as one change,
 * which one undo takes back whole, where more than 500 calls were refused before. One call past
 * what a run holds is refused at the bridge by name, with nothing changed. Hostile: a run whose
 * calls name prototype words or a look-alike id is refused whole by the board.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { MAX_RUN_OPERATIONS } from "@notorious/protocol";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, askBoard, boardOf, command, refusalOf, send } from "../testing.ts";

/**
 * How many blocks the board holds: the board the budgets name.
 */
const WHOLE = 10_000;

/**
 * Where the `index`-th sticky starts: a hundred to a row, 120 units apart.
 */
function startOf(index: number): { readonly x: number; readonly y: number } {
  return { x: (index % 100) * 120, y: Math.floor(index / 100) * 120 };
}

/**
 * The calls that add WHOLE stickies, 100 by 100, at their starting places.
 */
function addCalls() {
  return Array.from({ length: WHOLE }, (_, index) => ({
    command: "board.block.add",
    input: { block: { id: `s${index}`, kind: "sticky", ...startOf(index), w: 100, h: 100 } },
  }));
}

/**
 * A core with a vault and a board holding WHOLE stickies, added in one run, closed after `run`.
 */
async function withWholeBoard(
  run: (bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-whole-" });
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
    await ask(bridge, command("app.vault.create", { name: "V", location: join(root, "Docs") }));
    const board = String((await askBoard(bridge, { name: "Wall" }))["board"]);
    const added = await ask(bridge, { type: "board.run", board, commands: addCalls(), note: null });
    assertEquals(added["ok"], true, JSON.stringify(added));
    await settled(bridge, board, 0, 0, "the added stickies reaching the core");
    await run(bridge, board);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * How many stickies of the board sit `dx`, `dy` from where they started.
 */
async function movedBy(bridge: PageBridge, board: string, dx: number, dy: number) {
  const snapshot = boardOf(await ask(bridge, { type: "board.open", board }));
  return snapshot.blocks.filter((block) => {
    const index = Number(block.id.slice(1));
    const start = startOf(index);
    return block.x === start.x + dx && block.y === start.y + dy;
  }).length;
}

/**
 * Waits until every sticky of the board sits `dx`, `dy` from where it started. The core hears a
 * change after the writer's reply, later still on a busy machine (#1260), so a read made at once
 * may see the board before it.
 */
async function settled(bridge: PageBridge, board: string, dx: number, dy: number, what: string) {
  await eventually(async () => (await movedBy(bridge, board, dx, dy)) === WHOLE, what);
}

/**
 * The drag of every sticky by `dx`, `dy`: one move each, as the page sends it.
 */
function dragCalls(dx: number, dy: number) {
  return Array.from({ length: WHOLE }, (_, index) => {
    const start = startOf(index);
    return {
      command: "board.block.move",
      input: { id: `s${index}`, x: start.x + dx, y: start.y + dy },
    };
  });
}

Deno.test("whole board: a drag of 10,000 blocks through the bridge is one change, and one undo", async () => {
  await withWholeBoard(async (bridge, board) => {
    const dragged = await ask(bridge, {
      type: "board.run",
      board,
      commands: dragCalls(40, 25),
      note: null,
    });
    assertEquals(dragged["ok"], true, JSON.stringify(dragged));
    await settled(bridge, board, 40, 25, "the whole drag reaching the core");
    const undone = await ask(bridge, { type: "board.history", board, step: "undo" });
    assertEquals(undone["ok"], true, JSON.stringify(undone));
    await settled(bridge, board, 0, 0, "one undo taking the whole drag back");
    // The step before it is the add, still there to undo: the drag was one step.
    const history = undone["history"];
    assertEquals(Reflect.get(Object(history), "undo"), 1);
  });
});

Deno.test("whole board: one call past what a run holds is refused at the bridge, nothing changed", async () => {
  await withWholeBoard(async (bridge, board) => {
    const calls = [...dragCalls(1, 1), ...dragCalls(2, 2), ...dragCalls(3, 3)];
    assertEquals(calls.length, MAX_RUN_OPERATIONS);
    calls.push(...dragCalls(4, 4).slice(0, 1));
    const reply = await send(bridge, { type: "board.run", board, commands: calls, note: null });
    assert(!reply.ok);
    assert(refusalOf(reply).includes(`at most ${MAX_RUN_OPERATIONS} items`), refusalOf(reply));
    assertEquals(await movedBy(bridge, board, 0, 0), WHOLE);
  });
});

Deno.test("hostile: a whole-board drag naming a prototype word or a look-alike id is refused whole", async () => {
  await withWholeBoard(async (bridge, board) => {
    const lookAlike = `${String.fromCodePoint(0x455)}1`;
    await expectPrototypeUntouched(async () => {
      for (const id of [...PROTOTYPE_WORDS, lookAlike]) {
        const calls = dragCalls(9, 9);
        calls[WHOLE - 1] = { command: "board.block.move", input: { id, x: 0, y: 0 } };
        const reply = await ask(bridge, { type: "board.run", board, commands: calls, note: null });
        assertEquals(reply["ok"], false, id);
      }
    });
    assertEquals(await movedBy(bridge, board, 0, 0), WHOLE);
  });
});
