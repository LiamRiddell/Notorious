/**
 * @module
 * The replay timeline's threads through the Core API (#452): a page asking `replay.timeline`
 * reads which thread made each change, an agent's change in its thread and a person's outside
 * any, and narrows the timeline to one thread, alone or with an author filter; a call that
 * leaves the filter out reads as before, and a filter that is not a thread id is refused.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { REPLAY_SESSION, REPLAY_TIMELINE } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, refusalOf, send } from "../testing.ts";

const THREAD = "t-planner_1";

/**
 * A core with a vault open holding one board, and a page bridge to it.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-threads-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Threads", join(root, "Documents"));
    const board = (await boardInProject(core, "Plan")).board;
    assert(board !== null);
    await run(core, bridge, board);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The command adding a note called `id` at `x`.
 */
function add(id: string, x: number) {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 0, w: 320, h: 120 } },
  };
}

/**
 * Adds one note as an agent working in `THREAD`, from a client that closes afterwards.
 */
async function agentAdds(core: AppCore, board: string, id: string): Promise<void> {
  const client = new CollaborationClient(await core.connectAgent(board));
  try {
    await client.hello({ kind: "agent", name: "Planner" }, THREAD);
    await client.subscribe(board);
    const reply = await client.run(board, [add(id, 400)]);
    assert(reply.type === "done", reply.type);
  } finally {
    client.close();
  }
}

/**
 * Asks the bridge for a page of `session`'s timeline with `fields` added.
 */
async function timeline(bridge: PageBridge, session: string, fields: Record<string, unknown>) {
  const message = { type: "replay.timeline", session, from: 0, limit: 1_000, author: null };
  return REPLAY_TIMELINE.read(await ask(bridge, { ...message, ...fields }), "timeline");
}

Deno.test("replay threads through the core: entries name the thread, and a filter narrows to it", async () => {
  await withBoard(async (core, bridge, board) => {
    // The person adds a note, an agent in its thread adds one, and the person adds another.
    assert((await core.run(board, [add("p1", 0)], null)).ok);
    await agentAdds(core, board, "a1");
    assert((await core.run(board, [add("p2", 800)], null)).ok);
    const replay = REPLAY_SESSION.read(await ask(bridge, { type: "replay.open", board }), "r");
    // Leaving the filter out reads every change, as a page built before it did.
    const whole = await timeline(bridge, replay.session, {});
    assertEquals(whole.entries.length, replay.changes);
    const agentChanges = whole.entries.filter((entry) => entry.author?.kind === "agent");
    assert(agentChanges.length > 0);
    assert(agentChanges.every((entry) => entry.thread === THREAD));
    const personChanges = whole.entries.filter((entry) => entry.author?.kind === "person");
    assert(personChanges.length >= 2);
    assert(personChanges.every((entry) => entry.thread === null));
    // The thread's own page holds exactly its changes, and the total still counts them all.
    const own = await timeline(bridge, replay.session, { thread: THREAD });
    assertEquals(own.entries, agentChanges);
    assertEquals(own.total, replay.changes);
    assertEquals((await timeline(bridge, replay.session, { thread: null })).entries, whole.entries);
    // Both filters together must both match.
    const personInThread = await timeline(bridge, replay.session, {
      author: { kind: "person", name: null },
      thread: THREAD,
    });
    assertEquals(personInThread.entries, []);
    assertEquals((await timeline(bridge, replay.session, { thread: "t-other" })).entries, []);
  });
});

Deno.test("hostile: a thread filter that is not a thread id is refused, prototype words are names", async () => {
  await withBoard(async (core, bridge, board) => {
    assert((await core.run(board, [add("p1", 0)], null)).ok);
    const replay = REPLAY_SESSION.read(await ask(bridge, { type: "replay.open", board }), "r");
    const message = { type: "replay.timeline", session: replay.session, from: 0, limit: 10 };
    for (const thread of ["", "a b", "<img src=x>", "x".repeat(65), "t​1", 3, {}]) {
      const reply = await send(bridge, { ...message, author: null, thread });
      assert(!reply.ok && reply.error.code === "invalid_message", `thread ${String(thread)}`);
      assert(refusalOf(reply).includes("thread"), refusalOf(reply));
    }
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word))) {
        assertEquals((await timeline(bridge, replay.session, { thread: word })).entries, [], word);
      }
    });
  });
});
