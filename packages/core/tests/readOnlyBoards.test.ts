/**
 * A board whose vault can't be reached or written is read-only (#237, ADR-0109): the core
 * refuses the person's and every agent's edits by name, and takes them again once the vault is
 * back. A board made by a newer Notorious is refused with the `newer_format` problem, which the
 * page opens read-only.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { ProtocolError } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { READ_ONLY_MESSAGES } from "../src/boardReadOnly.ts";
import { refusalOf } from "../src/pageBridge.ts";
import { recordOf } from "../testing.ts";
import { removeWithRetry, renameWithRetry } from "#test-kit";

/**
 * A core with one vault holding one board, its folder's path and the board's id.
 */
async function withBoard(
  run: (core: AppCore, root: string, path: string, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-read-only-" }));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  }, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "Trip", location: root });
    const path = recordOf(recordOf(made)["vault"])["path"];
    const board = recordOf(await runBoardCommand(core, { name: "Plan" }))["board"];
    assert(typeof path === "string" && typeof board === "string");
    await run(core, root, path, board);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * A note with id `id`.
 */
function note(id: string) {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: id } },
  };
}

/**
 * Waits up to ten seconds for the open vault's reach to be `reach`, asking the core to check.
 */
async function reachIs(core: AppCore, reach: string): Promise<boolean> {
  for (let tries = 0; tries < 200; tries++) {
    await core.runCommand("app.vault.save", {}).catch(() => {});
    if ((await core.snapshot()).health.reach === reach) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

Deno.test("read-only: a vault moved away refuses the person's and an agent's edits by name, then takes them again", async () => {
  await withBoard(async (core, root, path, board) => {
    assertEquals((await core.run(board, [note("before")], null)).ok, true);
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(board);
    const away = join(root, "Away");
    await renameWithRetry(path, away);
    assert(await reachIs(core, "moved"), "the core sees the vault moved");
    assertEquals(core.readOnlyReason(board), "vault_moved");
    const refused = await core.run(board, [note("during")], null);
    assertEquals(refused, {
      ok: false,
      code: "not_allowed",
      message: READ_ONLY_MESSAGES.vault_moved,
    });
    const undo = await core.history(board, "undo");
    assertEquals(undo.ok, false);
    const answer = await agent.run(board, [note("agent")]);
    assert(answer.type === "refused", "the agent's edit is refused");
    assertEquals(answer.code, "not_allowed");
    assertEquals(answer.message, READ_ONLY_MESSAGES.vault_moved);
    // Reading the board still works.
    const read = await agent.read(board, ["before"]);
    assert(read.type !== "refused", "the agent can still read");
    // The folder comes back: edits go through again, and nothing refused was made.
    await renameWithRetry(away, path);
    assert(await reachIs(core, "ok"), "the core sees the vault back");
    assertEquals(core.readOnlyReason(board), null);
    assertEquals((await core.run(board, [note("after")], null)).ok, true);
    // The change reaches the person's view from the board worker a moment after it is made.
    let blocks: string[] = [];
    for (let tries = 0; tries < 200 && blocks.length < 2; tries++) {
      blocks = (await core.openBoard(board)).blocks.map((block) => block.id).sort();
      if (blocks.length < 2) await new Promise((done) => setTimeout(done, 25));
    }
    assertEquals(blocks, ["after", "before"]);
    agent.close();
  });
});

Deno.test("read-only: a board no vault holds is not read-only, and hostile ids are not either", async () => {
  await withBoard((core) => {
    for (
      const id of ["", "__proto__", "constructor", "01JB8Q00000000000000000XXX", "x".repeat(10_000)]
    ) {
      assertEquals(core.readOnlyReason(id), null, id);
    }
    return Promise.resolve();
  });
});

Deno.test("read-only: a board made by a newer Notorious is refused with the newer_format problem", () => {
  // The vault worker answers a newer board with `newer_format`, which the page bridge names.
  assertEquals(refusalOf(7, new ProtocolError("newer_format", "this board uses schema 99")), {
    type: "reply",
    id: 7,
    ok: false,
    error: {
      code: "refused",
      message: "this board uses schema 99",
      problem: "newer_format",
      retryAfter: null,
    },
  });
  const other = refusalOf(8, new ProtocolError("handler_failed", "broken"));
  assert(!other.ok && other.error.problem === null);
});
