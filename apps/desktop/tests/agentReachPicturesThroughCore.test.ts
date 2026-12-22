/**
 * An agent's reach across the boards of its scope, through a real core and the app's workers
 * (#2712, ADR-0435, ADR-0486): a picture another board of the agent's scope shows can be attached to
 * its own block, in the block's table or in the edits of its dataset, and one that only a board
 * outside the scope shows is refused, in both places, with the one set of words every unvouched
 * pointer gets. The picture is stored by an earlier run of the app, so it is in the registry and
 * shown by a block, and the core does not remember storing it (storedAssets.ts).
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { encodeBase64 } from "@std/encoding";
import { join } from "@std/path";
import { eventually } from "#test-kit";
import { ownField } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * A PNG's signature and header for a picture `width` by `height`.
 */
function png(width: number, height: number): Uint8Array {
  const side = (
    value: number,
  ) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  return new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
    ...side(width),
    ...side(height),
    ...[8, 6, 0, 0, 0, 1],
  ]);
}

/**
 * A core as the app starts one, over `root` and the device's app state.
 */
function startCore(root: string, appState: MemoryAppState): Promise<AppCore> {
  return AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    pluginCommands: CORE_PLUGIN_PACKAGES,
    boardWorker: BOARD_WORKER_URL,
    // Tables are held in the alpha (ADR-0424); the developer switch turns them on.
    unreleasedPlugins: true,
  }, () => newId());
}

/**
 * The id of the board called `name` in the vault on screen.
 */
async function boardNamed(core: AppCore, name: string): Promise<string> {
  const entry = (await core.snapshot()).entries.find((each) => each.name === name);
  assert(entry?.documentId !== undefined && entry.documentId !== null, name);
  return entry.documentId;
}

/**
 * An add of a table block `id` on `board` with a dataset's first content; the picture goes into
 * the block's table rows (`where` "block") or into the dataset's files (`where` "edits").
 */
function add(board: string, id: string, picture: { asset: string }, where: "block" | "edits") {
  const file = { asset: picture.asset, name: "p.png", bytes: 3 };
  const rows = [{ id: "r1", order: "a", cells: {}, files: [file] }];
  const table = where === "block" ? { table: { columns: [], rows } } : {};
  const block = { id, kind: "table", x: 0, y: 0, w: 400, h: 200, ...table };
  const filed = where === "edits"
    ? [{
      operation: "set",
      root: "files",
      key: `r1.${picture.asset.slice(0, 26)}`,
      value: { asset: picture.asset.slice(0, 26) },
    }]
    : [];
  const edits = [{ operation: "set", root: "columns", key: "c1", value: "Name" }, ...filed];
  return { board, block, type: "dataset", edits };
}

Deno.test("agent reach through the core: a picture another board of the scope shows is attachable, one only an outside board shows is not", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-reach-pictures-" }));
  try {
    const appState = new MemoryAppState();
    // One run of the app: a picture stored, and shown by a block on the board "Photos".
    const first = await startCore(root, appState);
    let path: string;
    let picture: { asset: string };
    try {
      const made = await first.runCommand("app.vault.create", { name: "Reach", location: root });
      path = String(ownField(ownField(made, "vault"), "path"));
      await runBoardCommand(first, { name: "Work" });
      await runBoardCommand(first, { name: "Photos" });
      await runBoardCommand(first, { name: "Elsewhere" });
      const photos = await boardNamed(first, "Photos");
      const stored = await first.storeImage(encodeBase64(png(40, 30)));
      picture = { asset: stored.asset };
      const placed = await first.run(
        photos,
        [{ command: "board.image.add", input: { id: "shot", image: stored, x: 0, y: 0 } }],
        null,
        null,
      );
      assertEquals(placed.ok, true, JSON.stringify(placed));
    } finally {
      await first.close();
    }
    // The next run: the core remembers nothing it stored, and the picture is shown by one block.
    const core = await startCore(root, appState);
    try {
      const opened = await core.runCommand("app.vault.open", { path });
      const vault = String(ownField(ownField(opened, "vault"), "id"));
      const work = await boardNamed(core, "Work");
      const photos = await boardNamed(core, "Photos");
      const elsewhere = await boardNamed(core, "Elsewhere");
      const agent = (scope: readonly string[], input: unknown) =>
        core.agentVaultRunner("vault.content.add", input, vault, null, {
          groups: null,
          boards: scope,
          name: "Planner",
          thread: "t-plan-1",
          ticket: { check: () => null, landed: () => {}, holder: () => Promise.resolve(null) },
        });
      // A scope that reaches the board showing it: attachable, in the block and in the edits (once
      // the search worker has the pointer table of the boards, which is read as the vault opens).
      const sent = { block: 0, edits: 0 };
      for (const where of ["block", "edits"] as const) {
        const answer = await eventually(
          async () => {
            const id = `b${where}${++sent[where]}`;
            const made = await agent([work, photos], add(work, id, picture, where));
            return ownField(made, "ok") === true ? made : null;
          },
          `the picture is attachable in the ${where}`,
          60_000,
          250,
        );
        assertEquals(ownField(answer, "ok"), true);
      }
      // A scope that does not reach it, on a board that does not show it (one that does is covered
      // by the board's own rule, as the adds above now are): refused in both places, in the words
      // of any unvouched pointer.
      for (const where of ["block", "edits"] as const) {
        const refused = await agent([elsewhere], add(elsewhere, `out${where}`, picture, where));
        assertEquals(ownField(refused, "ok"), false, `${where}: ${JSON.stringify(refused)}`);
        assertEquals(ownField(refused, "code"), "not_allowed");
      }
    } finally {
      await core.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
