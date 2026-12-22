/**
 * @module
 * Deciding a thread's work when decisions meet (#824, #825, #826): two discards at once take
 * the work back once and leave the person's text whole, a discard and an accept at once are one
 * decision and the other refused by name, a thread older than the latest 500 in the vault's
 * index is still found after a restart, and a board of the thread's in Recently deleted holds
 * the thread open, said by name, until it is restored and discarded.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { type CommandCall, THREAD_DISCARDED, type ThreadDiscardedView } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, refusalOf, send } from "../testing.ts";

/**
 * What each test gets: the core, a page bridge to it, its boards, and a restart.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly boards: readonly string[];
  readonly restart: () => Promise<AppCore>;
}

/**
 * A core with a vault open holding `boards` boards, and a page bridge to it.
 */
async function withBoards(boards: number, run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-decisions-" }));
  const appState = new MemoryAppState();
  const start = () =>
    AppCore.start(
      { appState, person: "Sam", defaultLocation: join(root, "Documents") },
      () => newId(),
    );
  // Every core started is closed at the end, the first and any a restart opened.
  const core = await start();
  const started = [core];
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Decisions", join(root, "Documents"));
    const made: string[] = [];
    for (let index = 0; index < boards; index++) {
      made.push((await boardInProject(core, `Board ${index}`)).board ?? "");
    }
    // A restart closes this core and opens the same vault in a new one.
    const restart = async () => {
      const path = (await core.snapshot()).vault?.path ?? "";
      bridge.close();
      await core.close();
      const next = await start();
      started.push(next);
      await next.runCommand("app.vault.open", { path });
      return next;
    };
    await run({ core, bridge, boards: made, restart });
  } finally {
    bridge.close();
    for (const each of started) await each.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A writer connected straight to `board`: an agent working in `thread`, or the person.
 */
async function writer(
  core: AppCore,
  board: string,
  thread: string | null,
): Promise<CollaborationClient> {
  const client = new CollaborationClient(await core.connectAgent(board));
  if (thread === null) await client.hello({ kind: "person", name: "Sam" });
  else await client.hello({ kind: "agent", name: thread }, thread);
  await client.subscribe(board);
  return client;
}

/**
 * The command adding a note called `id`, holding `text`.
 */
function add(id: string, text = ""): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text } },
  };
}

/**
 * Runs `commands` as `client`, waits until the core has the change, and lets go of the
 * writer's editing locks so another writer can change the same blocks straight after.
 */
async function by(
  core: AppCore,
  client: CollaborationClient,
  board: string,
  ...commands: CommandCall[]
) {
  const reply = await client.run(board, commands);
  assert(reply.type === "done", reply.type === "refused" ? reply.message : reply.type);
  await reported(core, board, reply.seq ?? 0);
  await client.unlock(board, (await core.openBoard(board)).blocks.map((block) => block.id));
}

/**
 * Waits until `board` has reported its change `seq` to the core's activity stream.
 */
async function reported(core: AppCore, board: string, seq: number): Promise<void> {
  const vault = (await core.snapshot()).vault?.id ?? "";
  const filter = { board, thread: null, writer: null, name: null, before: null, limit: 500 };
  for (let tries = 0; tries < 300; tries++) {
    const listed = await core.activityList(vault, filter);
    if (listed?.entries.some((entry) => entry.seq >= seq) === true) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error("the change was never reported");
}

/**
 * Asks for `command` on `thread` through the page's `command.run`.
 */
function decide(bridge: PageBridge, command: string, thread: string) {
  return send(bridge, { type: "command.run", command, input: { thread } });
}

/**
 * Discards `thread`, read through the answer's schema.
 */
async function discard(bridge: PageBridge, thread: string): Promise<ThreadDiscardedView> {
  const answer = await ask(bridge, {
    type: "command.run",
    command: "vault.thread.discard",
    input: { thread },
  });
  return THREAD_DISCARDED.read(answer, "discarded");
}

/**
 * The ids of the blocks on `board`, sorted.
 */
async function ids(core: AppCore, board: string): Promise<string[]> {
  return (await core.openBoard(board)).blocks.map((block) => block.id).sort();
}

/**
 * Note `id`'s text on `board` once the board has settled: the last of several reads apart.
 */
async function settledText(core: AppCore, board: string, id: string): Promise<string> {
  let last = "";
  for (let tries = 0; tries < 15; tries++) {
    await new Promise((done) => setTimeout(done, 20));
    const block = (await core.openBoard(board)).blocks.find((each) => each.id === id);
    last = block === undefined ? "<gone>" : String(block.text);
  }
  return last;
}

/**
 * Where thread `thread` stands in the activity log.
 */
async function stateOf(core: AppCore, thread: string): Promise<string | undefined> {
  const vault = (await core.snapshot()).vault?.id ?? "";
  const filter = { board: null, thread: null, writer: null, name: null, before: null, limit: 50 };
  const listed = await core.activityList(vault, filter);
  return listed?.states.find((state) => state.thread === thread)?.state;
}

const ORIGINAL = "hello world, goodbye cruel world";

Deno.test("thread decisions: two discards at once take the work back once and keep the person's text", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const sam = await writer(core, board, null);
    const planner = await writer(core, board, "t-planner");
    try {
      await by(core, sam, board, add("n1", ORIGINAL));
      await by(core, planner, board, {
        command: "board.text.insert",
        input: { id: "n1", at: 6, text: "AGENT " },
      });
      // A double click on Discard: the second waits for the first and is refused by name.
      const [first, second] = await Promise.all([
        decide(bridge, "vault.thread.discard", "t-planner"),
        decide(bridge, "vault.thread.discard", "t-planner"),
      ]);
      assert(first.ok, refusalOf(first));
      assertEquals(refusalOf(second), "this thread's work was already discarded");
      assertEquals(await settledText(core, board, "n1"), ORIGINAL);
    } finally {
      planner.close();
      sam.close();
    }
  });
});

for (const order of ["discard first", "accept first"] as const) {
  Deno.test(`thread decisions: a discard and an accept at once are one decision, ${order}`, async () => {
    await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
      const planner = await writer(core, board, "t-planner");
      try {
        await by(core, planner, board, add("plan"));
        const asked = ["vault.thread.discard", "vault.thread.accept"];
        if (order === "accept first") asked.reverse();
        const [first, second] = await Promise.all([
          decide(bridge, asked[0] ?? "", "t-planner"),
          decide(bridge, asked[1] ?? "", "t-planner"),
        ]);
        assert(first.ok, refusalOf(first));
        assert(!second.ok, "the second decision was taken too");
        // The board shows the decision that was made, and the log agrees.
        const discarded = order === "discard first";
        assertEquals(await ids(core, board), discarded ? [] : ["plan"]);
        assertEquals(await stateOf(core, "t-planner"), discarded ? "discarded" : "accepted");
      } finally {
        planner.close();
      }
    });
  });
}

Deno.test("thread decisions: decisions on different threads at once each take their own", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const threads = ["t-a", "t-b", "t-c", "t-d"];
    for (const thread of threads) {
      const client = await writer(core, board, thread);
      await by(core, client, board, add(`n-${thread}`));
      client.close();
    }
    const replies = await Promise.all([
      decide(bridge, "vault.thread.discard", "t-a"),
      decide(bridge, "vault.thread.accept", "t-b"),
      decide(bridge, "vault.thread.discard", "t-c"),
      decide(bridge, "vault.thread.accept", "t-d"),
    ]);
    assert(replies.every((reply) => reply.ok), replies.map(refusalOf).join(", "));
    assertEquals(await ids(core, board), ["n-t-b", "n-t-d"]);
  });
});

Deno.test("thread decisions: a thread older than the latest 500 is still decided after a restart (#825)", async () => {
  await withBoards(1, async ({ core, boards: [board = ""], restart }) => {
    const old = await writer(core, board, "t-old");
    await by(core, old, board, add("old-1"));
    old.close();
    // 500 later threads, one change each, push t-old out of the latest page of the index.
    let last = 0;
    for (let batch = 0; batch < 25; batch++) {
      const seqs = await Promise.all(Array.from({ length: 20 }, async (_, index) => {
        const client = await writer(core, board, `t-${batch}-${index}`);
        const reply = await client.run(board, [add(`n-${batch}-${index}`)]);
        client.close();
        return reply.type === "done" ? reply.seq ?? 0 : 0;
      }));
      last = Math.max(last, ...seqs);
    }
    await reported(core, board, last);
    const next = await restart();
    const bridge = new PageBridge(next);
    try {
      const result = await discard(bridge, "t-old");
      assertEquals(result.boards.map((entry) => entry.board), [board]);
      assertEquals(result.restored, 1);
      assert(!(await ids(next, board)).includes("old-1"));
    } finally {
      bridge.close();
    }
  });
});

Deno.test("thread decisions: a board in Recently deleted holds the thread open until it is back (#826)", async () => {
  await withBoards(2, async ({ core, bridge, boards: [first = "", second = ""] }) => {
    for (const [board, id] of [[first, "plan-1"], [second, "plan-2"]] as const) {
      const planner = await writer(core, board, "t-planner");
      await by(core, planner, board, add(id));
      planner.close();
    }
    const entry = (await core.snapshot()).entries.find((each) => each.documentId === second);
    assert(entry !== undefined);
    await core.remove(entry.id);
    // The first board's part goes; the deleted board is named, and the thread stays open.
    const result = await discard(bridge, "t-planner");
    assertEquals(result.boards.map((each) => [each.board, each.refused !== null]), [
      [first, false],
      [second, true],
    ]);
    assert(result.boards[1]?.refused?.includes("Recently deleted"));
    assertEquals(await ids(core, first), []);
    assertEquals(await stateOf(core, "t-planner"), "open");
    // Restored, the board's part goes with a second discard, which marks the thread.
    const removal = (await core.snapshot()).removed[0];
    assert(removal !== undefined);
    await core.restore(removal.id);
    const again = await discard(bridge, "t-planner");
    assert(again.boards.every((each) => each.refused === null));
    assertEquals(await ids(core, second), []);
    assertEquals(await stateOf(core, "t-planner"), "discarded");
  });
});

Deno.test("thread decisions: a thread whose only board is in Recently deleted can still be accepted", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const planner = await writer(core, board, "t-planner");
    await by(core, planner, board, add("plan"));
    planner.close();
    const entry = (await core.snapshot()).entries.find((each) => each.documentId === board);
    assert(entry !== undefined);
    await core.remove(entry.id);
    const accepted = await decide(bridge, "vault.thread.accept", "t-planner");
    assert(accepted.ok, refusalOf(accepted));
    assertEquals(await stateOf(core, "t-planner"), "accepted");
  });
});

Deno.test("thread decisions: hostile: many decisions at once on hostile ids settle and leave nothing behind", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const planner = await writer(core, board, "t-planner");
    await by(core, planner, board, add("plan"));
    planner.close();
    await expectPrototypeUntouched(async () => {
      const words = [...PROTOTYPE_WORDS, "t-planner"];
      // Discards and accepts alternate across each round of the words, so the real thread
      // is asked both.
      const kind = (index: number) => (index + Math.floor(index / words.length)) % 2;
      const replies = await Promise.all(
        Array.from({ length: 40 }, (_, index) =>
          decide(
            bridge,
            kind(index) === 0 ? "vault.thread.discard" : "vault.thread.accept",
            words[index % words.length] ?? "",
          )),
      );
      // The real thread took one decision: every answer that agreed with it, none against it.
      const state = await stateOf(core, "t-planner");
      const taken = replies.flatMap((reply, index) =>
        reply.ok && words[index % words.length] === "t-planner" ? [kind(index)] : []
      );
      assertEquals(new Set(taken).size, 1);
      assertEquals(state, taken[0] === 0 ? "discarded" : "accepted");
      assertEquals(await ids(core, board), state === "discarded" ? [] : ["plan"]);
    });
  });
});
