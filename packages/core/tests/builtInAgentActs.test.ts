/**
 * @module
 * The built-in agent acting on the board (#1441, ADR-0337), end to end through a real core with a
 * fake model source: its tool calls run through the same gateway, registry, scope and locks as an
 * MCP agent's, under its own name with the built-in mark, in its own thread, which the person can
 * discard. A tool outside the scope, an app command, a model that loops, a hold left when the run
 * ends, the person editing the block it edits, a provider that fails and the person pressing Stop
 * each end as a sentence in the thread, never as a lost edit, a lock left held or the key.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { BUILT_IN_MARK } from "@notorious/mcp-gateway";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import { AGENT_ENDINGS, failureSentence, MAX_AGENT_STEPS } from "../src/agentRun.ts";
import { CALL_TOOL } from "../src/agentToolCalls.ts";
import type { ModelCall, ModelOutcome } from "../src/modelProvider.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { FAILURE_CODES, withTurns } from "./turnsFromComplete.ts";
import { ask, askBoard, command, follow, send, treeChangeOf } from "../testing.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { setUpModel } from "./providerSetup.ts";

const KEY = "sk-SECRETKEY-0123456789";
const AGENT = `gpt-5 ${BUILT_IN_MARK}`;

/**
 * One step of a scripted model: what it answers to the call it is given.
 */
type Step = (call: ModelCall) => ModelOutcome | Promise<ModelOutcome>;

/**
 * A model source that answers each step in turn, the last again once they run out, and records
 * every call.
 */
function scripted(...steps: Step[]) {
  const seen: ModelCall[] = [];
  const models: ModelSource = withTurns({
    available: true,
    complete: async (call) => {
      seen.push(call);
      const step = steps[Math.min(seen.length, steps.length) - 1];
      return step === undefined ? { ok: true, text: "Done." } : await step(call);
    },
  });
  return { seen, models };
}

/**
 * The board the run works on, as the conversation names it.
 */
function boardOf(call: ModelCall): string {
  const named = /You work on board ([0-9A-Z]{26})\./.exec(call.messages[1]?.content ?? "");
  return named?.[1] ?? "";
}

/**
 * A step that asks for `name` through call_tool with the arguments `args` makes of the board.
 */
function calls(
  name: string,
  args: (board: string) => unknown,
  id = "c1",
): Step {
  return (call) => ({
    ok: true,
    text: "",
    calls: [{
      id,
      name: CALL_TOOL,
      arguments: JSON.stringify({ name, arguments: args(boardOf(call)) }),
    }],
  });
}

/**
 * A step that answers in words.
 */
function says(text: string): Step {
  return () => ({ ok: true, text });
}

/**
 * The last tool result the model was sent.
 */
function lastResult(call: ModelCall | undefined): string {
  const results = (call?.messages ?? []).filter((message) => message.role === "tool");
  return results.at(-1)?.content ?? "";
}

/**
 * A core with a model added, a vault, and a board of two stickies, closed after `run`.
 */
async function withBoard(
  models: ModelSource,
  run: (core: AppCore, bridge: PageBridge, board: string, model: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-acts-" }));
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
    // A model, a vault and a board, followed as the page follows it.
    const add = {
      provider: "hosted",
      model: "gpt-5",
      endpoint: "https://m.example.com/v1",
      key: KEY,
    };
    const model = await setUpModel(core, add);
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const board = present(treeChangeOf(await askBoard(bridge, { name: "Plan" })).board, "board");
    await core.openBoard(board);
    await follow(bridge, `board/${board}`);
    // Two stickies the person added, waited for since the board batches its writes.
    const sticky = (id: string, text: string) => ({
      command: "board.block.add",
      input: { block: { id, kind: "sticky", x: 0, y: 0, w: 200, h: 200, text } },
    });
    const commands = [sticky("s1", "Launch plan"), sticky("s2", "Budget is tight")];
    await ask(bridge, { type: "board.run", board, commands, note: null });
    await blocksAre(core, board, 2);
    await run(core, bridge, board, model);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Waits until the board holds `count` blocks, since the board batches its writes.
 */
async function blocksAre(core: AppCore, board: string, count: number): Promise<void> {
  for (let tries = 0; tries < 200; tries++) {
    if ((await core.openBoard(board)).blocks.length === count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assertEquals((await core.openBoard(board)).blocks.length, count);
}

/**
 * The thread's messages as kind, author and text.
 */
async function threadOf(
  core: AppCore,
  thread: string | null,
): Promise<Array<[string, string, string]>> {
  const page = await core.threadRead(present(thread, "the thread"), null, 50, null);
  return page.messages.map((message) => [message.kind, message.author.name, message.text]);
}

/**
 * A person's move of a sticky, answered as the board answers it.
 */
async function personMoves(bridge: PageBridge, board: string, id: string) {
  const commands = [{ command: "board.block.move", input: { id, x: 500, y: 500 } }];
  return await ask(bridge, { type: "board.run", board, commands, note: null });
}

/**
 * A new sticky the agent adds.
 */
const NEW_STICKY = { id: "n1", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "Hi" };

Deno.test("built-in agent acts: its call adds a block under its own name, in its own thread, which the person can discard", async () => {
  const { models, seen } = scripted(
    calls("board_block_add", (board) => ({ board, block: NEW_STICKY })),
    says("Added a sticky."),
  );
  await withBoard(models, async (core, bridge, board, model) => {
    const answer = await core.askAgent({
      model,
      question: "Add a sticky",
      board,
      ids: ["s1"],
      ask: false,
    });
    assertEquals([answer.ok, answer.text], [true, "Added a sticky."]);
    assert(lastResult(seen[1]).includes("Done. The board is at change"), lastResult(seen[1]));
    await blocksAre(core, board, 3);
    // The block the call made has no id in its arguments the person could point at: the gateway's
    // answer lists it, and the turn's changes carry it for Show (#3844).
    const made = answer.changes?.ids ?? [];
    assertEquals(made.length, 1, JSON.stringify(answer.changes));
    assert(lastResult(seen[1]).includes(made[0] ?? "?"), lastResult(seen[1]));
    // The question and the reply are the session's thread, the reply under the marked name.
    assertEquals(await threadOf(core, answer.thread), [
      ["request", "Sam", "Add a sticky"],
      ["message", AGENT, "Added a sticky."],
    ]);
    // The change is the agent's, in that thread, in the activity log.
    const vault = (await core.snapshot()).vault?.id ?? "";
    const filter = { board, thread: answer.thread, writer: null, name: null, before: null };
    let listed = await core.activityList(vault, { ...filter, limit: 50 });
    for (let tries = 0; tries < 200 && (listed?.entries.length ?? 0) === 0; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      listed = await core.activityList(vault, { ...filter, limit: 50 });
    }
    const entry = present(listed?.entries[0], "the agent's change");
    assertEquals([entry.author?.kind, entry.author?.name], ["agent", AGENT]);
    // Discarding the thread takes the sticky back.
    const discarded = await send(bridge, {
      type: "command.run",
      command: "vault.thread.discard",
      input: { thread: answer.thread },
    });
    assert(discarded.ok, JSON.stringify(discarded));
    await blocksAre(core, board, 2);
    // The key is in none of it.
    assertFalse(JSON.stringify([answer, await threadOf(core, answer.thread)]).includes(KEY));
  });
});

Deno.test("built-in agent acts: a board outside its scope, an app command and a key read are refused by name in the thread", async () => {
  const other = "Z".repeat(26);
  const { models, seen } = scripted(
    calls("board_block_add", () => ({ board: other, block: NEW_STICKY })),
    calls("app_model_add", () => ({ provider: "hosted", model: "x", endpoint: "https://e.com" })),
    calls("vault_board_create", () => ({ name: "Mine", parent: other })),
    () => ({ ok: true, text: "", calls: [{ id: "k", name: "read_key", arguments: "{}" }] }),
    says("I could not."),
  );
  await withBoard(models, async (core, _bridge, board, model) => {
    const answer = await core.askAgent({
      model,
      question: "Do things",
      board,
      ids: [],
      ask: false,
    });
    assertEquals(answer.text, "I could not.");
    const said = (await threadOf(core, answer.thread)).map(([, , text]) => text);
    assertEquals(said.slice(1), [
      `The agent was refused board_block_add: you may not use board ${other}.`,
      "The agent asked for app_model_add, which it may not use.",
      "The agent asked for vault_board_create, which it may not use.",
      "The agent asked for read_key, which it may not use.",
      "I could not.",
    ]);
    // The model was told each refusal as a result, and nothing changed.
    assert(lastResult(seen[1]).includes("Refused"));
    assertEquals((await core.openBoard(board)).blocks.length, 2);
    assertEquals((await core.snapshot()).models.length, 1);
  });
});

/**
 * A step whose call_tool arguments are the JSON text `json` makes of the board, as a hostile
 * model would write it.
 */
function raw(json: (board: string) => string): Step {
  return (call) => ({
    ok: true,
    text: "",
    calls: [{ id: "r1", name: CALL_TOOL, arguments: json(boardOf(call)) }],
  });
}

Deno.test("built-in agent acts: oversized and prototype-shaped arguments are refused by the tool's schema", async () => {
  const sticky = JSON.stringify(NEW_STICKY);
  const { models, seen } = scripted(
    raw((board) =>
      `{"name":"board_block_add","arguments":{"board":"${board}","block":${sticky},` +
      `"__proto__":{"x":1}}}`
    ),
    calls("board_block_add", (board) => ({
      board,
      block: { ...NEW_STICKY, id: "x".repeat(10_000) },
    })),
    calls("board_block_move", (board) => ({ board, id: "s1", x: "constructor", y: 0 })),
    says("Nothing."),
  );
  await withBoard(models, async (core, _bridge, board, model) => {
    const answer = await core.askAgent({ model, question: "Try", board, ids: [], ask: false });
    assertEquals(answer.text, "Nothing.");
    const said = (await threadOf(core, answer.thread)).map(([, , text]) => text).slice(1, -1);
    assertEquals(said.length, 3, said.join("\n"));
    for (const text of said) assert(text.startsWith("The agent was refused board_block_"), text);
    assert(lastResult(seen[3]).includes("Refused"));
    assertEquals((await core.openBoard(board)).blocks.length, 2);
    assertEquals(Object.getPrototypeOf({}), Object.prototype);
  });
});

Deno.test("built-in agent acts: a hold it takes is seen by the person while it works and let go when the run ends", async () => {
  let whileHeld = "";
  let acquired = "";
  const held: { bridge: PageBridge | null } = { bridge: null };
  const { models } = scripted(
    calls("board_lock_acquire", (board) => ({ board, blocks: ["s1"] })),
    // While the model thinks, the person tries to open the held sticky to type in it.
    async (call) => {
      acquired = lastResult(call);
      const begin = { type: "board.edit", board: boardOf(call), block: "s1", phase: "begin" };
      whileHeld = JSON.stringify(held.bridge === null ? null : await ask(held.bridge, begin));
      return { ok: true, text: "Holding it." };
    },
  );
  await withBoard(models, async (core, bridge, board, model) => {
    held.bridge = bridge;
    // Adding the stickies opened them for the person; that edit ends first.
    await ask(bridge, { type: "board.edit", board, block: "s1", phase: "end" });
    const answer = await core.askAgent({
      model,
      question: "Hold s1",
      board,
      ids: ["s1"],
      ask: false,
    });
    assertEquals(answer.text, "Holding it.");
    assert(acquired.includes("RESULT call_tool"), acquired);
    assertFalse(acquired.includes("Refused"), acquired);
    assert(whileHeld.includes('"code":"locked"'), whileHeld);
    assert(whileHeld.includes(AGENT), whileHeld);
    // The run ended, so the session closed and the hold is gone: the person opens the sticky.
    const begun = await ask(bridge, { type: "board.edit", board, block: "s1", phase: "begin" });
    assertEquals(begun["ok"], true, JSON.stringify(begun));
    const moved = await personMoves(bridge, board, "s1");
    assertEquals(moved["ok"], true, JSON.stringify(moved));
  });
});

Deno.test("built-in agent acts: the person typing in a block refuses the agent's edit of it, and the person's text stays", async () => {
  const { models } = scripted(
    calls("board_text_insert", (board) => ({ board, id: "s1", at: 0, text: "AGENT " })),
    says("The block is busy."),
  );
  await withBoard(models, async (core, bridge, board, model) => {
    const begun = await ask(bridge, { type: "board.edit", board, block: "s1", phase: "begin" });
    assertEquals(begun["ok"], true);
    const answer = await core.askAgent({
      model,
      question: "Prefix s1",
      board,
      ids: ["s1"],
      ask: false,
    });
    const said = (await threadOf(core, answer.thread)).map(([, , text]) => text);
    assert(said[1]?.startsWith("The agent was refused board_text_insert:"), said[1]);
    assert(said[1]?.includes("Sam"), said[1]);
    const block = (await core.openBoard(board)).blocks.find((each) => each.id === "s1");
    assertEquals(block?.text, "Launch plan");
  });
});

Deno.test("built-in agent acts: a model that loops is stopped at the step cap, keeping what it did", async () => {
  const { models, seen } = scripted(calls("board_block_read", (board) => ({ board })));
  await withBoard(models, async (core, _bridge, board, model) => {
    const answer = await core.askAgent({
      model,
      question: "Look forever",
      board,
      ids: [],
      ask: false,
    });
    assertEquals([answer.ok, answer.text], [false, AGENT_ENDINGS.steps]);
    assertEquals(seen.length, MAX_AGENT_STEPS);
    const thread = await threadOf(core, answer.thread);
    assertEquals(thread.at(-1), ["message", AGENT, AGENT_ENDINGS.steps]);
  });
});

Deno.test("built-in agent acts: Stop ends the run at its next step, says so in the thread, and keeps what was done", async () => {
  const stopper: { core: AppCore | null } = { core: null };
  const { models } = scripted(
    calls("board_block_add", (board) => ({ board, block: NEW_STICKY })),
    (call) => {
      // The person presses Stop while the model thinks; the reply asks for another change.
      assertEquals(stopper.core?.stopAgents(), 1);
      return calls("board_block_remove", (board) => ({ board, id: "s1" }))(call);
    },
  );
  await withBoard(models, async (core, bridge, board, model) => {
    stopper.core = core;
    const answer = await core.askAgent({ model, question: "Tidy", board, ids: [], ask: false });
    assertEquals([answer.ok, answer.text], [false, AGENT_ENDINGS.stopped]);
    // The sticky it added stays, and the removal it asked for after Stop never ran.
    await blocksAre(core, board, 3);
    assert((await core.openBoard(board)).blocks.some((block) => block.id === "s1"));
    assertEquals((await threadOf(core, answer.thread)).at(-1)?.[2], AGENT_ENDINGS.stopped);
    // With nothing running, Stop stops nothing.
    assertEquals(core.stopAgents(), 0);
    const stopped = await ask(bridge, command("app.agent.run.stop", {}));
    assertEquals(stopped, { stopped: 0 });
  });
});

Deno.test("built-in agent acts: a rejected key and an unreachable provider are one sentence in the thread, with the question kept", async () => {
  for (
    const reason of ["The provider refused the key.", "The provider could not be reached."] as const
  ) {
    const { models } = scripted(() => ({ ok: false, reason }));
    await withBoard(models, async (core, _bridge, board, model) => {
      const answer = await core.askAgent({ model, question: "Hello?", board, ids: [] });
      // The sentence is the core's, by the code the turn failed with (ADR-0536).
      const sentence = failureSentence(FAILURE_CODES[reason]);
      assertEquals([answer.ok, answer.text], [false, sentence]);
      assertEquals(answer.code, FAILURE_CODES[reason]);
      assertEquals(await threadOf(core, answer.thread), [
        ["request", "Sam", "Hello?"],
        ["message", AGENT, sentence],
      ]);
      assertFalse(JSON.stringify(await threadOf(core, answer.thread)).includes("example.com"));
    });
  }
});
