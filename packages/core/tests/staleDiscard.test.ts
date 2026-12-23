/**
 * @module
 * A discard planned while someone types (#828, ADR-0172): the board refuses a run whose plan is
 * stale, and the core waits for the change in the way and plans again, so typing that lands
 * between the plan and the run, by the agent or by the person on the page, is never cut into.
 * The text ends with the thread's work taken back and the typing kept, or, when the board keeps
 * changing, as it was, with the board named as refused.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { type CommandCall, THREAD_DISCARDED, type ThreadDiscardedView } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask } from "../testing.ts";
import { removeWithRetry } from "#test-kit";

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
    await removeWithRetry(root);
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

const ORIGINAL = "hello world, goodbye cruel world";

/**
 * Inserts `text` at `at` in note `id`.
 */
function insert(id: string, at: number, text: string): CommandCall {
  return { command: "board.text.insert", input: { id, at, text } };
}

/**
 * One discard of the agent's "AGENT " with typing `delay` ms after it starts, by `typist`;
 * answers the note's text and whether the typing went in.
 */
async function typedDuring(delay: number, typist: "agent" | "person") {
  let outcome = { text: "", typed: false };
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const sam = await writer(core, board, null);
    const planner = await writer(core, board, "t-planner");
    try {
      await by(core, sam, board, add("n1", ORIGINAL));
      await by(core, planner, board, insert("n1", 6, "AGENT "));
      const discarding = discard(bridge, "t-planner");
      await new Promise((done) => setTimeout(done, delay));
      // The agent keeps writing, or the person types on the page, through the core's session.
      const typed = typist === "agent"
        ? (await planner.run(board, [insert("n1", 0, ">> ")])).type === "done"
        : (await core.run(board, [insert("n1", 0, ">> ")], null)).ok;
      await discarding;
      outcome = { text: await settledText(core, board, "n1"), typed };
    } finally {
      planner.close();
      sam.close();
    }
  });
  return outcome;
}

for (const typist of ["agent", "person"] as const) {
  Deno.test(`stale discard: typing by the ${typist} between the plan and the run is never cut into`, async () => {
    const outcomes: string[] = [];
    for (const delay of [0, 1, 2, 3, 5, 8, 12, 16, 20, 30]) {
      const { text, typed } = await typedDuring(delay, typist);
      // The agent's ">> " is its thread's work too: a plan made after it takes it back.
      const allowed = typist === "agent"
        ? [ORIGINAL, `>> ${ORIGINAL}`, ">> hello AGENT world, goodbye cruel world"]
        : [`>> ${ORIGINAL}`, ">> hello AGENT world, goodbye cruel world"];
      if (!typed) allowed.push(ORIGINAL, "hello AGENT world, goodbye cruel world");
      if (!allowed.includes(text)) outcomes.push(`${delay} ms: ${JSON.stringify(text)}`);
    }
    assertEquals(outcomes, []);
  });
}

Deno.test("stale discard: a discard with nobody typing goes on the first plan", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const planner = await writer(core, board, "t-planner");
    try {
      await by(core, planner, board, add("n1", ORIGINAL));
      await by(core, planner, board, insert("n1", 6, "AGENT "));
      const result = await discard(bridge, "t-planner");
      assert(result.boards.every((each) => each.refused === null));
      assertEquals(await ids(core, board), []);
    } finally {
      planner.close();
    }
  });
});
