/**
 * Asking the built-in agent end to end (#107, ADR-0213): `app.agent.run` through the page bridge
 * reads the selected blocks' text from the open board, calls the model the person added with
 * the key from the key store, and answers the reply, which is kept as a thread with the
 * question, or the failure after it (#1441). Nothing the answer holds, the thread holds or the
 * snapshot lists contains the key;
 * a model that is not added, an empty question, a key lost from the store and a core with no host
 * to ask are each refused by name, and the command is the person's alone.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { AGENT_ANSWER } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import type { ModelCall } from "../src/modelProvider.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { withTurns } from "./turnsFromComplete.ts";
import { ask, askBoard, command, follow, treeChangeOf } from "../testing.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { setUpModel } from "./providerSetup.ts";

const KEY = "sk-SECRETKEY-0123456789";
const ADD = {
  provider: "hosted",
  model: "gpt-5",
  endpoint: "https://models.example.com/v1",
  key: KEY,
};

/**
 * The message a rejection carries.
 */
function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : "";
}

/**
 * A model source that answers `text` and records the calls.
 */
function source(text = "Ship it on Friday.") {
  const calls: ModelCall[] = [];
  const models: ModelSource = withTurns({
    available: true,
    complete: (call) => {
      calls.push(call);
      return Promise.resolve({ ok: true, text });
    },
  });
  return { calls, models };
}

/**
 * A core with a model added, a vault, and a board of two stickies, closed after `run`.
 */
async function withBoard(
  models: ModelSource | undefined,
  run: (core: AppCore, bridge: PageBridge, board: string, model: string) => Promise<void>,
  keys = new MemoryKeyStore(),
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-ask-" }));
  const core = await AppCore.start({
    ...STICKY_CORE,
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    keyStore: keys,
    ...(models === undefined ? {} : { models }),
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    const model = await setUpModel(core, ADD);
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const tree = await askBoard(bridge, { name: "Plan" });
    const board = present(treeChangeOf(tree).board, "the new board");
    await core.openBoard(board);
    await follow(bridge, `board/${board}`);
    const sticky = (id: string, text: string) => ({
      command: "board.block.add",
      input: { block: { id, kind: "sticky", x: 0, y: 0, w: 200, h: 200, text } },
    });
    const commands = [sticky("s1", "Launch plan"), sticky("s2", "Budget is tight")];
    await ask(bridge, { type: "board.run", board, commands, note: null });
    // The board batches its writes, so the stickies are read once they have landed.
    for (let tries = 0; tries < 100; tries++) {
      if ((await core.openBoard(board)).blocks.length === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await run(core, bridge, board, model);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("agent ask: the question, the blocks' text and the key reach the model; the reply is kept in a thread", async () => {
  const { calls, models } = source();
  await withBoard(models, async (core, bridge, board, model) => {
    const answer = await ask(
      bridge,
      command("app.agent.run", {
        model,
        question: "What should we do first?",
        board,
        ids: ["s2", "s1", "missing"],
      }),
    );
    const read = check(AGENT_ANSWER, answer);
    assert(read.ok, JSON.stringify(answer));
    assertEquals(read.value.answer.ok, true);
    assertEquals(read.value.answer.text, "Ship it on Friday.");
    assertEquals(calls.length, 1);
    assertEquals(calls[0]?.key, KEY);
    assertEquals(calls[0]?.model, "gpt-5");
    const sent = calls[0]?.messages.map((message) => message.content).join("\n") ?? "";
    // The blocks in the order asked, the unknown one skipped, the question last.
    assert(sent.indexOf("Budget is tight") < sent.indexOf("Launch plan"), sent);
    assert(sent.endsWith("Question: What should we do first?"));
    // The question and the reply are a thread of the vault.
    const thread = present(read.value.answer.thread, "the thread");
    const page = await core.threadRead(thread, null, 10, null);
    assertEquals(
      page.messages.map((message) => [message.kind, message.author.kind, message.text]),
      [
        ["request", "person", "What should we do first?"],
        ["message", "agent", "Ship it on Friday."],
      ],
    );
    // The reply is the built-in agent's, under the model's name with the mark (#1441).
    assertEquals(page.messages[1]?.author.name, "gpt-5 (built-in agent)");
    // The key is in none of it.
    assertFalse(JSON.stringify([answer, page, await core.snapshot()]).includes(KEY));
  });
});

Deno.test("agent ask: a model's failure is the answer and one sentence in the thread, with no key", async () => {
  const failing: ModelSource = withTurns({
    available: true,
    complete: () => Promise.resolve({ ok: false, reason: "The provider refused the key." }),
  });
  await withBoard(failing, async (core, _bridge, _board, model) => {
    const answer = await core.askAgent({ model, question: "Hello?", board: null, ids: [] });
    assertEquals([answer.ok, answer.text], [false, "The provider refused the call."]);
    assertEquals(answer.code, "model.rejected");
    // The question is kept, and the failure after it (#1441).
    const page = await core.threadRead(present(answer.thread, "the thread"), null, 10, null);
    assertEquals(page.messages.map((message) => message.text), [
      "Hello?",
      "The provider refused the call.",
    ]);
    assertFalse(JSON.stringify(page).includes(KEY));
  });
});

Deno.test("agent ask: refusals are fixed sentences and the model is never called", async () => {
  const { calls, models } = source();
  await withBoard(models, async (core, _bridge, board, model) => {
    const refused = async (input: Parameters<AppCore["askAgent"]>[0]) => {
      return messageOf(await assertRejects(() => core.askAgent(input)));
    };
    assertEquals(
      await refused({ model: "0".repeat(26), question: "Hi", board, ids: [] }),
      "That model is not added.",
    );
    assertEquals(
      await refused({ model, question: "  ", board, ids: [] }),
      "Type a question first.",
    );
    assertEquals(calls.length, 0);
  });
  // A core with no host to ask says so, and a key lost from the store is named without it.
  await withBoard(undefined, async (core, _bridge, _board, model) => {
    const failure = await assertRejects(() =>
      core.askAgent({ model, question: "Hi", board: null, ids: [] })
    );
    assertEquals(messageOf(failure), "Models cannot be reached from here.");
  });
  const keys = new MemoryKeyStore();
  await withBoard(source().models, async (core, _bridge, _board, model) => {
    // The key is the provider's now (ADR-0539): the credential store lost it.
    const provider = (await core.snapshot()).providers[0]?.id ?? "";
    await keys.remove(provider, "provider");
    const failure = await assertRejects(() =>
      core.askAgent({ model, question: "Hi", board: null, ids: [] })
    );
    assert(messageOf(failure).includes("key for that provider is missing"));
    assertFalse(messageOf(failure).includes(KEY));
  }, keys);
});

Deno.test("agent ask: a board that is not the person's reads as no blocks, not as a failure", async () => {
  const { calls, models } = source();
  await withBoard(models, async (core, _bridge, _board, model) => {
    const answer = await core.askAgent({
      model,
      question: "Hello?",
      board: "Z".repeat(26),
      ids: ["s1"],
    });
    assertEquals(answer.ok, true);
    assertEquals(calls[0]?.messages[1]?.content, "Question: Hello?");
  });
});

Deno.test("agent ask: hostile: a reply with hidden characters and markup is kept as plain text", async () => {
  const hostile = source("<script>alert(1)</script>‮ reversed​ ok");
  await withBoard(hostile.models, async (core, _bridge, _board, model) => {
    const answer = await core.askAgent({ model, question: "Hello?", board: null, ids: [] });
    assertEquals(answer.text, "<script>alert(1)</script> reversed ok");
  });
});
