/**
 * An agent's `vault.content.add` through a real core (#1677, ADR-0435, ADR-0486): the run the core
 * makes for it vouches only for the new document and the assets the agent's scope reaches, where the
 * person's run vouches for every asset of the vault. A scoped agent still makes its block with its
 * content; one that names an asset nothing in its scope shows (one that is nowhere, here) is refused
 * as any unvouched pointer is, and the board is left as it was. The person's own add of an asset it
 * stored goes through as before. The reach itself, across boards, trashed assets and look-alike
 * names, is `agentAddVouch.test.ts`.
 */
import "#every-plugin-model";
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { join } from "@std/path";
import { ownField } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import { runBoardCommand } from "./projectKit.ts";
import { OPEN_TICKET } from "./ticketStandIn.ts";

/**
 * A core with the plugins on and one vault with one board: the vault's id and the board's.
 */
async function withBoard(run: (core: AppCore, vault: string, board: string) => Promise<void>) {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-reach-" }));
  const core = await AppCore.start({
    ...STICKY_CORE,
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    keyStore: new MemoryKeyStore(),
    // Tables are held in the alpha (ADR-0424); the developer switch turns them on.
    unreleasedPlugins: true,
  }, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "Reach", location: root });
    const vault = ownField(ownField(made, "vault"), "id");
    const board = ownField(await runBoardCommand(core, { name: "Plan" }), "board");
    assert(typeof vault === "string" && typeof board === "string");
    await run(core, vault, board);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * An add of a table block `id` on `board` with the first content of a dataset, its table naming
 * `files` (the row's files).
 */
function add(board: string, id: string, files: readonly unknown[] = []) {
  const table = { columns: [], rows: [{ id: "r1", order: "a", cells: {}, files }] };
  const named = files.length === 0 ? {} : { table };
  const block = { id, kind: "table", x: 0, y: 0, w: 400, h: 200, ...named };
  const edits = [{ operation: "set", root: "columns", key: "c1", value: "Name" }];
  return { board, block, type: "dataset", edits };
}

const blocksOf = async (core: AppCore, board: string) =>
  (await core.openBoard(board)).blocks.map((block) => block.id);

/**
 * Waits until the board the page reads shows block `id`: an answer can come before the board does.
 */
const shows = (core: AppCore, board: string, id: string) =>
  eventually(async () => (await blocksOf(core, board)).includes(id), `board shows ${id}`);

const NOWHERE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1D";

Deno.test("agent content add: a scoped agent makes its block and its content, and the block shows it", async () => {
  await withBoard(async (core, vault, board) => {
    const scope = {
      groups: null,
      boards: [board],
      name: "Planner",
      thread: "t-plan-1",
      ticket: OPEN_TICKET,
    };
    const answer = await core.agentVaultRunner(
      "vault.content.add",
      add(board, "t9"),
      vault,
      null,
      scope,
    );
    assertEquals(ownField(answer, "ok"), true, JSON.stringify(answer));
    await shows(core, board, "t9");
  });
});

Deno.test("agent content add: a block that names an asset nothing in the scope shows is refused, and the board is as it was", async () => {
  await withBoard(async (core, vault, board) => {
    const scope = {
      groups: null,
      boards: [board],
      name: "Planner",
      thread: "t-plan-1",
      ticket: OPEN_TICKET,
    };
    const file = { asset: `${NOWHERE}.png`, name: "a.png", bytes: 3 };
    const answer = await core.agentVaultRunner(
      "vault.content.add",
      add(board, "t10", [file]),
      vault,
      null,
      scope,
    );
    assertEquals(ownField(answer, "ok"), false, JSON.stringify(answer));
    assertEquals(ownField(answer, "code"), "not_allowed");
    // Told apart by a block made after it, which the board shows while the refused one never comes.
    const later = await core.agentVaultRunner(
      "vault.content.add",
      add(board, "t11"),
      vault,
      null,
      scope,
    );
    assertEquals(ownField(later, "ok"), true, JSON.stringify(later));
    await shows(core, board, "t11");
    assertEquals(await blocksOf(core, board), ["t11"]);
  });
});

/**
 * A core as `withBoard` starts one, over `root` and the app state of this device, which another run
 * of the app keeps (the device is the one the vault admitted).
 */
function startCore(root: string, appState: MemoryAppState): Promise<AppCore> {
  return AppCore.start({
    ...STICKY_CORE,
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    keyStore: new MemoryKeyStore(),
    unreleasedPlugins: true,
  }, () => newId());
}

Deno.test("agent content add: a file of the vault that no board of the scope shows is the person's to attach and not the agent's", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-reach-" }));
  try {
    // One run of the app stores the file; the core remembers only what it stored in its own run
    // (storedAssets.ts), so in the next the file is in the registry and shown by no block.
    const appState = new MemoryAppState();
    const first = await startCore(root, appState);
    let path: string;
    let file: unknown;
    try {
      const made = await first.runCommand("app.vault.create", { name: "Reach", location: root });
      path = String(ownField(ownField(made, "vault"), "path"));
      file = ownField(
        await first.runCommand("vault.file.store", { data: "aGk=", name: "hi.txt" }),
        "file",
      );
    } finally {
      await first.close();
    }
    assert(typeof file === "object" && file !== null);
    const core = await startCore(root, appState);
    try {
      const opened = await core.runCommand("app.vault.open", { path });
      const vault = String(ownField(ownField(opened, "vault"), "id"));
      const board = ownField(await runBoardCommand(core, { name: "Plan" }), "board");
      assert(typeof board === "string");
      // An agent whose scope reaches no other board is vouched for none of the vault's assets.
      const answer = await core.agentVaultRunner(
        "vault.content.add",
        add(board, "t2", [file]),
        vault,
        null,
        {
          groups: null,
          boards: [board],
          name: "Planner",
          thread: "t-plan-1",
          ticket: OPEN_TICKET,
        },
      );
      assertEquals(ownField(answer, "ok"), false, JSON.stringify(answer));
      assertEquals(ownField(answer, "code"), "not_allowed");
      // Told apart by a block made after it: the refused one never reaches the board.
      const later = await core.agentVaultRunner(
        "vault.content.add",
        add(board, "t3"),
        vault,
        null,
        {
          groups: null,
          boards: [board],
          name: "Planner",
          thread: "t-plan-1",
          ticket: OPEN_TICKET,
        },
      );
      assertEquals(ownField(later, "ok"), true, JSON.stringify(later));
      await shows(core, board, "t3");
      assertEquals((await blocksOf(core, board)).includes("t2"), false);
      // The person reads the whole vault, so the file is theirs to attach: the control.
      const person = await core.runCommand("vault.content.add", add(board, "t1", [file]), vault);
      assertEquals(ownField(person, "ok"), true, JSON.stringify(person));
      await shows(core, board, "t1");
    } finally {
      await core.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
