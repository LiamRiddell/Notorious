/**
 * @module
 * Pictures come back when a plan puts a board back, through a real core and the app's workers
 * (#4286, ADR-0404, ADR-0486): a restore brings back more pictures than one run may vouch for, with
 * the blocks beside them; a discard brings back a picture an agent deleted while the agent still
 * holds a lock; a replaced picture and one in the trash come back too. An agent still can't point a
 * block at a file its board never held, whatever it sends.
 */
import { allowSlowThreadStart, ask } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { encodeBase64 } from "@std/encoding";
import { join } from "@std/path";
import { eventually, present, removeWithRetry } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { type BlockView, type CommandCall, THREAD_DISCARDED } from "@notorious/protocol";
import { MAX_POINTER_GRANTS } from "@notorious/protocol/contentPointer";
import { ownField } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries, PageBridge } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

const THREAD = "t-research";

/**
 * A PNG's signature and header for a picture `width` pixels wide, so each width is another file.
 */
function png(width: number): Uint8Array {
  return new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
    ...[0, 0, width >>> 8, width & 255, 0, 0, 0, 30, 8, 6, 0, 0, 0, 1],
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
  }, () => newId());
}

/**
 * Makes a board in a project of its own in the vault on screen.
 */
async function makeBoard(core: AppCore, name: string): Promise<string> {
  const project = ownField(await core.createProject(`${name} project`, null, null), "created");
  assert(typeof project === "string");
  return present((await core.createBoard(name, project, null)).board, "the board");
}

/**
 * Runs `run` against a core with an open vault and an empty board, then closes and removes both.
 */
async function withBoard(run: (core: AppCore, board: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-pictures-back-" }));
  try {
    const core = await startCore(root, new MemoryAppState());
    try {
      await core.createVault("Pictures", join(root, "Documents"));
      await run(core, await makeBoard(core, "Trip"));
    } finally {
      await core.close();
    }
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * The call that adds a sticky `id`.
 */
function sticky(id: string): CommandCall {
  const block = { id, kind: "sticky", x: 0, y: 300, w: 200, h: 200 };
  return { command: "board.block.add", input: { block } };
}

/**
 * Stores a picture `width` pixels wide and answers the call that shows it as the block `id`.
 */
async function picture(core: AppCore, id: string, width: number): Promise<CommandCall> {
  const image = await core.storeImage(encodeBase64(png(width)));
  return { command: "board.image.add", input: { id, image, x: 0, y: 0 } };
}

/**
 * The call that removes the block `id`.
 */
function remove(id: string): CommandCall {
  return { command: "board.block.remove", input: { id } };
}

/**
 * Runs `commands` on `board` as the person and waits until the core holds the change.
 */
async function asPerson(core: AppCore, board: string, commands: CommandCall[]): Promise<void> {
  const { seq } = await core.openBoard(board);
  const done = await core.run(board, commands, null, null);
  assertEquals(done.ok, true, JSON.stringify(done));
  await eventually(async () => (await core.openBoard(board)).seq > seq, "the change in the core");
}

/**
 * The board's blocks as the core holds them.
 */
async function blocksOf(core: AppCore, board: string): Promise<readonly BlockView[]> {
  return (await core.openBoard(board)).blocks;
}

/**
 * The file each picture on the board shows, by its block's id.
 */
async function filesOf(core: AppCore, board: string): Promise<Record<string, string>> {
  const shown = (await blocksOf(core, board)).flatMap((block) =>
    block.image === undefined ? [] : [[block.id, block.image.asset] as const]
  );
  return Object.fromEntries(shown.sort(([a], [b]) => a < b ? -1 : 1));
}

/**
 * The number of the board's last change, once its history holds everything on the board.
 */
async function lastChange(core: AppCore, board: string): Promise<number> {
  const plan = await eventually(async () => {
    const made = await core.runCommand("vault.board.restore.plan", { board, index: 1_000_000 });
    return ownField(made, "nothing") === true ? made : null;
  }, "the history to hold the board as it is");
  const point = ownField(plan, "point");
  assert(typeof point === "number");
  return point;
}

/**
 * Restores the board to the change numbered `index` and asserts that it was.
 */
async function restore(core: AppCore, board: string, index: number): Promise<void> {
  await eventually(async () => {
    const plan = await core.runCommand("vault.board.restore.plan", { board, index });
    return ownField(plan, "nothing") === false;
  }, "the history to hold what changed since");
  const answer = await core.runCommand("vault.board.restore", { board, index });
  assertEquals(ownField(answer, "refused"), null, JSON.stringify(answer));
  assertEquals(ownField(answer, "restored"), true);
}

/**
 * A writer connected straight to `board`: the person, or an agent working in `thread`.
 */
async function writer(core: AppCore, board: string, thread?: string): Promise<CollaborationClient> {
  const client = new CollaborationClient(await core.connectAgent(board));
  if (thread === undefined) await client.hello({ kind: "person", name: "Sam" });
  else await client.hello({ kind: "agent", name: "Research" }, thread);
  await client.subscribe(board);
  return client;
}

/**
 * Runs `commands` as `client` and waits until the core and its activity stream hold the change.
 */
async function by(
  core: AppCore,
  client: CollaborationClient,
  board: string,
  commands: CommandCall[],
): Promise<void> {
  const reply = await client.run(board, commands);
  assert(reply.type === "done", reply.type === "refused" ? reply.message : reply.type);
  const seq = reply.seq ?? 0;
  const vault = (await core.snapshot()).vault?.id ?? "";
  const filter = { board, thread: null, writer: null, name: null, before: null, limit: 500 };
  await eventually(async () => {
    const listed = await core.activityList(vault, filter);
    return listed?.entries.some((entry) => entry.seq >= seq) === true;
  }, "the change reported to the activity stream");
  await eventually(async () => (await core.openBoard(board)).seq >= seq, "the change in the core");
}

Deno.test("pictures come back: a restore brings back more pictures than one run vouches for, and the stickies", async () => {
  await withBoard(async (core, board) => {
    const count = MAX_POINTER_GRANTS + 6;
    const shown = await Promise.all(
      Array.from({ length: count }, (_, at) => picture(core, `p${at}`, at + 1)),
    );
    await asPerson(core, board, [sticky("a"), sticky("b"), ...shown.slice(0, 40)]);
    await asPerson(core, board, shown.slice(40));
    const before = await filesOf(core, board);
    assertEquals(new Set(Object.values(before)).size, count);
    const point = await lastChange(core, board);
    const ids = (await blocksOf(core, board)).map((block) => block.id);
    await asPerson(core, board, ids.map(remove));
    assertEquals(await blocksOf(core, board), []);

    await restore(core, board, point);

    assertEquals(await filesOf(core, board), before);
    assertEquals((await blocksOf(core, board)).map((block) => block.id).sort(), ids.sort());
  });
});

Deno.test("pictures come back: a discard brings back a picture an agent deleted, while the agent holds a lock", async () => {
  await withBoard(async (core, board) => {
    const person = await writer(core, board);
    const agent = await writer(core, board, THREAD);
    const bridge = new PageBridge(core);
    try {
      await by(core, person, board, [sticky("a"), await picture(core, "shot", 40)]);
      const before = await filesOf(core, board);
      await person.unlock(board, ["a", "shot"]);
      // The move leaves the agent holding "a", so the discard is refused once and runs again.
      await by(core, agent, board, [
        remove("shot"),
        { command: "board.block.move", input: { id: "a", x: 500, y: 500 } },
      ]);
      const { locks } = await core.openBoard(board);
      assertEquals(locks.map((lock) => lock.block), ["a"], "the agent holds the sticky it moved");

      const answer = await ask(bridge, {
        type: "command.run",
        command: "vault.thread.discard",
        input: { thread: THREAD },
      });

      const { boards } = THREAD_DISCARDED.read(answer, "discarded");
      assertEquals(boards.map((each) => each.refused), [null]);
      assertEquals(await filesOf(core, board), before);
      assertEquals((await blocksOf(core, board)).find((block) => block.id === "a")?.x, 0);
    } finally {
      bridge.close();
      agent.close();
      person.close();
    }
  });
});

Deno.test("pictures come back: a block still on the board gets back the picture it had before a replacement", async () => {
  await withBoard(async (core, board) => {
    await asPerson(core, board, [await picture(core, "shot", 40)]);
    const before = await filesOf(core, board);
    const point = await lastChange(core, board);
    const image = await core.storeImage(encodeBase64(png(50)));
    await asPerson(core, board, [{
      command: "board.image.replace",
      input: { id: "shot", image },
    }]);
    assertEquals(await filesOf(core, board), { shot: image.asset });

    await restore(core, board, point);

    assertEquals(await filesOf(core, board), before);
  });
});

Deno.test("pictures come back: a picture whose file was moved to the trash comes back", async () => {
  await withBoard(async (core, board) => {
    await asPerson(core, board, [sticky("a"), await picture(core, "shot", 40)]);
    const before = await filesOf(core, board);
    const point = await lastChange(core, board);
    await asPerson(core, board, [remove("shot"), remove("a")]);
    const asset = present(before["shot"]).slice(0, 26);
    const trashed = await core.runCommand("vault.asset.trash", { assets: [asset] });
    assertEquals(ownField(ownField(ownField(trashed, "assets"), "0"), "trashed"), true);

    await restore(core, board, point);

    assertEquals(await filesOf(core, board), before);
  });
});

Deno.test("pictures come back: an agent still can't point at a file its board never held", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-pictures-back-" }));
  try {
    const appState = new MemoryAppState();
    // One run of the app stores a picture no board shows. The core lets an agent place what it
    // stored lately (storedAssets.ts), so the attempt is made in the next run.
    const first = await startCore(root, appState);
    let path: string;
    let board: string;
    let unseen: CommandCall;
    try {
      const made = await first.runCommand("app.vault.create", { name: "Pictures", location: root });
      path = String(ownField(ownField(made, "vault"), "path"));
      board = await makeBoard(first, "Trip");
      await asPerson(first, board, [sticky("a"), await picture(first, "shot", 40)]);
      unseen = await picture(first, "unseen", 50);
    } finally {
      await first.close();
    }
    const core = await startCore(root, appState);
    try {
      await core.runCommand("app.vault.open", { path });
      const point = await lastChange(core, board);
      const before = await filesOf(core, board);
      await asPerson(core, board, [remove("shot"), remove("a")]);
      await restore(core, board, point);
      assertEquals(await filesOf(core, board), before);

      const agent = await writer(core, board, THREAD);
      try {
        const file = String(ownField(ownField(unseen.input, "image"), "asset"));
        const grants = [{ asset: file.slice(0, 26), type: "image/png" }];
        const plain = await agent.run(board, [unseen]);
        const vouching = await agent.run(board, [unseen], null, null, null, grants);
        for (const reply of [plain, vouching]) {
          assert(reply.type === "refused", reply.type);
          assertEquals(reply.code, "not_allowed");
          assertEquals(
            reply.message.endsWith(
              "this block can't point at that: it is not something this writer can show here",
            ),
            true,
            reply.message,
          );
        }
      } finally {
        agent.close();
      }
      assertEquals(await filesOf(core, board), before);
    } finally {
      await core.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});
