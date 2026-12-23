/**
 * @module
 * The built-in chat's conversation outlives the page (#3928, ADR-0670), through a real core and
 * vault with a scripted model. Each turn is kept in a vault thread as it runs (the question first,
 * the end last), and the device state remembers which threads are the last conversation of each
 * board and which turn has not ended, which is what a reloaded page reads back with the same
 * `thread.read` and `app.device.read` it uses. Covered: a turn that changed nothing (written, never
 * an agent thread of Activity), a reload in the middle of a reply, a second turn of the same chat,
 * a new chat, two boards with their own, a chat the page named badly, and that no key is written.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { BUILT_IN_MARK } from "@notorious/mcp-gateway";
import { CHAT_TURNS, DEVICE_STATE_READ, THREAD_PAGE } from "@notorious/protocol";
import { check, checkJson } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import type { ModelCall, ModelOutcome } from "../src/modelProvider.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { withTurns } from "./turnsFromComplete.ts";
import { ask, askBoard, command, send, treeChangeOf } from "../testing.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { setUpModel } from "./providerSetup.ts";

const KEY = "sk-SECRETKEY-0123456789";
const AGENT = `gpt-5 ${BUILT_IN_MARK}`;
const CHAT = "chat-aaaa-1111";

/**
 * A model that answers each question with the next of `replies`, or waits at `gate` first when one
 * is given.
 */
function replying(replies: readonly string[], gate?: Promise<void>): ModelSource {
  let turn = 0;
  return withTurns({
    available: true,
    complete: async (_call: ModelCall): Promise<ModelOutcome> => {
      if (gate !== undefined) await gate;
      const text = replies[Math.min(turn, replies.length - 1)] ?? "Done.";
      turn += 1;
      return { ok: true, text };
    },
  });
}

/**
 * A core with a model, a vault and two boards, closed after `run`.
 */
async function withBoards(
  models: ModelSource,
  run: (
    core: AppCore,
    bridge: PageBridge,
    boards: { readonly plan: string; readonly trip: string },
    model: string,
  ) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-chatturns-" }));
  // A core with the scripted model, as the app starts one, and the page's bridge to it.
  const core = await AppCore.start({
    ...STICKY_CORE,
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    keyStore: new MemoryKeyStore(),
    models,
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    // A model set up as a person does, then a vault with two boards the chat can be used on.
    const model = await setUpModel(core, {
      provider: "hosted",
      model: "gpt-5",
      endpoint: "https://m.example.com/v1",
      key: KEY,
    });
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const plan = present(treeChangeOf(await askBoard(bridge, { name: "Plan" })).board, "board");
    const trip = present(treeChangeOf(await askBoard(bridge, { name: "Trip" })).board, "board");
    await core.openBoard(plan);
    await core.openBoard(trip);
    await run(core, bridge, { plan, trip }, model);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * What a reloaded page reads of the device state for `board`: the remembered turns, as the page
 * reads them (`app.device.read`, then the entry of the board).
 */
async function rememberedOf(bridge: PageBridge, board: string) {
  const answer = check(DEVICE_STATE_READ, await ask(bridge, command("app.device.read", {})));
  assert(answer.ok, "the device state reads");
  const text = answer.value.values["chat.turns"];
  if (text === undefined) return null;
  const read = checkJson(CHAT_TURNS, text);
  assert(read.ok, "the remembered turns read");
  return Object.hasOwn(read.value, board) ? read.value[board] ?? null : null;
}

/**
 * What a reloaded page reads of a thread (`thread.read`), as kind, author and text.
 */
async function threadAsRead(
  bridge: PageBridge,
  thread: string,
): Promise<Array<[string, string, string]>> {
  const reply = await send(bridge, { type: "thread.read", thread, before: null, limit: 200 });
  assert(reply.ok, "the thread reads");
  const page = checkJson(THREAD_PAGE, JSON.stringify(reply.value));
  assert(page.ok, "the page reads");
  return page.value.messages.map((each) => [each.kind, each.author.name, each.text]);
}

Deno.test("chat turns run: a turn that changed nothing is in the vault and remembered, but is no agent thread of Activity", async () => {
  await withBoards(replying(["Two stickies."]), async (core, bridge, { plan }, model) => {
    const answer = await core.askAgent({
      model,
      question: "What is here?",
      board: plan,
      ids: [],
      chat: CHAT,
    });
    const thread = present(answer.thread, "the thread");
    // Written: the question and the end are the thread's messages, as the page reads them.
    assertEquals(await threadAsRead(bridge, thread), [
      ["request", "Sam", "What is here?"],
      ["message", AGENT, "Two stickies."],
    ]);
    // Remembered for the board, ended.
    assertEquals(await rememberedOf(bridge, plan), { chat: CHAT, threads: [thread], open: null });
    // Not listed: the thread index and Activity name only threads that changed a board.
    const vault = present((await core.snapshot()).vault, "the vault").id;
    const listing = present(
      await core.activityList(vault, {
        board: plan,
        thread: null,
        writer: null,
        name: null,
        before: null,
        limit: 50,
      }),
      "the listing",
    );
    assertFalse(listing.threads.includes(thread), "a chat turn is not an agent thread");
  });
});

Deno.test("chat turns run: a reload in the middle of a reply finds the question kept and the turn open, then the end", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => release = resolve);
  await withBoards(replying(["Here is the plan."], gate), async (core, bridge, { plan }, model) => {
    const running = core.askAgent({ model, question: "Plan it", board: plan, ids: [], chat: CHAT });
    // The page reloads now: all it has is the core's memory and the vault.
    let remembered = await rememberedOf(bridge, plan);
    for (let tries = 0; tries < 200 && remembered === null; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      remembered = await rememberedOf(bridge, plan);
    }
    const open = present(remembered, "the remembered turn");
    assertEquals(open.threads.length, 1);
    assertEquals(open.open, open.threads[0]);
    assertEquals(await threadAsRead(bridge, present(open.open, "the open turn")), [
      ["request", "Sam", "Plan it"],
    ]);
    release();
    await running;
    assertEquals(await rememberedOf(bridge, plan), { ...open, open: null });
    assertEquals((await threadAsRead(bridge, present(open.threads[0], "thread"))).at(-1), [
      "message",
      AGENT,
      "Here is the plan.",
    ]);
  });
});

Deno.test("chat turns run: turns of one chat join, a new chat starts again, and two boards keep their own", async () => {
  await withBoards(
    replying(["one", "two", "three", "four"]),
    async (core, bridge, boards, model) => {
      const turn = (board: string, chat: string, question: string) =>
        core.askAgent({ model, question, board, ids: [], chat });
      const first = await turn(boards.plan, CHAT, "a");
      const second = await turn(boards.plan, CHAT, "b");
      const trip = await turn(boards.trip, "chat-bbbb-2222", "c");
      assertEquals(await rememberedOf(bridge, boards.plan), {
        chat: CHAT,
        threads: [present(first.thread, "t1"), present(second.thread, "t2")],
        open: null,
      });
      assertEquals(await rememberedOf(bridge, boards.trip), {
        chat: "chat-bbbb-2222",
        threads: [present(trip.thread, "t3")],
        open: null,
      });
      // A chat the person began again on the Plan board is its last conversation; Trip is as it was.
      const again = await turn(boards.plan, "chat-cccc-3333", "d");
      assertEquals(await rememberedOf(bridge, boards.plan), {
        chat: "chat-cccc-3333",
        threads: [present(again.thread, "t4")],
        open: null,
      });
      assertEquals((await rememberedOf(bridge, boards.trip))?.threads.length, 1);
    },
  );
});

Deno.test("hostile: a chat id the page named badly, or none, answers the question and remembers nothing", async () => {
  await withBoards(replying(["fine"]), async (core, bridge, { plan }, model) => {
    for (
      const chat of [undefined, "short", "x".repeat(65), "a b c d e f g h", "../../../etc", ""]
    ) {
      const answer = await core.askAgent({
        model,
        question: "Still answered",
        board: plan,
        ids: [],
        ...(chat === undefined ? {} : { chat }),
      });
      assertEquals([answer.ok, answer.text], [true, "fine"]);
    }
    assertEquals(await rememberedOf(bridge, plan), null);
  });
});

Deno.test("chat turns run: a chat with no board is answered and remembers nothing, and no key is written anywhere", async () => {
  await withBoards(replying(["No board."]), async (core, bridge, { plan }, model) => {
    // A question with no board is a chat outside a board: answered, and kept in a thread.
    const nowhere = await core.askAgent({
      model,
      question: "Hello",
      board: null,
      ids: [],
      chat: CHAT,
    });
    assertEquals(nowhere.ok, true);
    const onBoard = await core.askAgent({
      model,
      question: "Hello again",
      board: plan,
      ids: [],
      chat: CHAT,
    });
    // Everything the device state and the vault hold of both turns, looked through for the key.
    const device = JSON.stringify(await ask(bridge, command("app.device.read", {})));
    const thread = JSON.stringify([
      await threadAsRead(bridge, present(onBoard.thread, "thread")),
      await threadAsRead(bridge, present(nowhere.thread, "thread")),
    ]);
    assertEquals((await rememberedOf(bridge, plan))?.threads.length, 1);
    for (const kept of [device, thread]) {
      assertFalse(kept.includes(KEY));
      assertFalse(kept.includes("example.com"));
    }
  });
});
