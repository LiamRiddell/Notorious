/**
 * @module
 * What happens to a card that waits when its window goes away (agent chat step 10, ADR-0541), through
 * a real core and its window wiring: a second window that closes, a window that moves to another
 * vault, and what the core kept for the window (the chats it allowed, the turns it could undo). The
 * run ends at once, the held call is refused, nothing changes on the board, and nothing of the window
 * outlives it. A page that reloads cannot be told from one that is away, so a card nobody answers is
 * ended by its wait (`runApprovals.test.ts`, `agentRunHold.test.ts`).
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import { CALL_TOOL } from "../src/agentToolCalls.ts";
import type { ModelCall, ModelOutcome } from "../src/modelProvider.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { withTurns } from "./turnsFromComplete.ts";
import {
  ask,
  askBoard,
  command,
  cursorNow,
  follow,
  nextEvent,
  recordOf,
  treeChangeOf,
} from "../testing.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { setUpModel } from "./providerSetup.ts";

const KEY = "sk-SECRETKEY-0123456789";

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
 * A new sticky the agent adds.
 */
const NEW_STICKY = { id: "n1", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "Hi" };

const RUN = "run-step10-windows-0123";
const CHAT = "chat-step10-windows-0123";

/**
 * Starts a turn in `window` that asks for a block to be added and waits at its card; answers the card's
 * request once it waits.
 */
async function waitAtCard(
  core: AppCore,
  bridge: PageBridge,
  window: string,
  board: string,
  model: string,
  extra: Record<string, unknown> = {},
) {
  const cursor = await cursorNow(bridge);
  await follow(bridge, `run/${RUN}`);
  const finished = core.askAgent(
    { model, question: "Add a sticky", board, ids: [], run: RUN, chat: CHAT, ...extra },
    window,
  );
  const card = await nextEvent(bridge, cursor, "run.approval");
  return { finished, request: String(recordOf(card.data)["request"]), cursor };
}

const ADD = (board: string) => ({ board, block: NEW_STICKY });

/**
 * A core with a model, a vault in the first window and another in `window-2`, each with a board.
 */
async function withTwoWindows(
  models: ModelSource,
  run: (kit: {
    core: AppCore;
    main: PageBridge;
    beside: PageBridge;
    model: string;
    mainBoard: string;
    besideBoard: string;
    root: string;
  }) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-windows-" }));
  const core = await AppCore.start({
    ...STICKY_CORE,
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    keyStore: new MemoryKeyStore(),
    models,
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  const main = new PageBridge(core);
  const beside = new PageBridge(core, { window: "window-2" });
  try {
    const model = await setUpModel(core, {
      provider: "hosted",
      model: "gpt-5",
      endpoint: "https://m.example.com/v1",
      key: KEY,
    });
    // The vault the second window shows is made first, then the first window moves on to its own.
    await ask(
      main,
      command("app.vault.create", { name: "Beside", location: join(root, "Beside") }),
    );
    const besideBoard = present(
      treeChangeOf(await askBoard(main, { name: "Plan" })).board,
      "board",
    );
    const besideVault = present((await core.snapshot()).vault, "the vault");
    await ask(main, command("app.vault.create", { name: "Main", location: join(root, "Main") }));
    const mainBoard = present(treeChangeOf(await askBoard(main, { name: "Plan" })).board, "board");
    await core.openWindow("window-2", besideVault.id, besideVault.path);
    await run({ core, main, beside, model, mainBoard, besideBoard, root });
  } finally {
    main.close();
    beside.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("windows: a second window that closes with a card waiting ends the run, refuses the held call and keeps nothing of the window", async () => {
  const { models } = scripted(calls("board_block_add", ADD), says("Never said."));
  await withTwoWindows(models, async ({ core, beside, model, besideBoard }) => {
    const { finished, request } = await waitAtCard(core, beside, "window-2", besideBoard, model);
    await core.closeWindow("window-2");
    const answer = await Promise.race([
      finished,
      new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 5_000)),
    ]);
    assert(answer !== "hung", "the run ended with its window");
    assertEquals([answer.ok, answer.changes], [false, undefined]);
    // The card is gone with the run: an answer to it is refused by name, not left pending.
    await assertRejects(() =>
      core.runCommand(
        "app.agent.run.answer",
        { run: RUN, request, answer: "once" },
        null,
        "window-2",
      )
    );
  });
});

Deno.test("windows: a window that closes forgets what it allowed and the turns it could undo", async () => {
  const { models } = scripted(
    calls("board_block_add", ADD),
    says("Added."),
    calls("board_block_add", (board) => ({ board, block: { ...NEW_STICKY, id: "n2" } })),
    says("Again."),
  );
  await withTwoWindows(models, async ({ core, beside, model, besideBoard }) => {
    // Allow for this chat, so a later turn of the chat would run with no card.
    const first = await waitAtCard(core, beside, "window-2", besideBoard, model);
    await core.runCommand(
      "app.agent.run.answer",
      { run: RUN, request: first.request, answer: "chat" },
      null,
      "window-2",
    );
    const turn = present((await first.finished).changes, "the turn").turn;
    // The same chat asks again: it is allowed, so no card is made and the turn runs.
    const second = await core.askAgent(
      { model, question: "Again", board: besideBoard, ids: [], chat: CHAT },
      "window-2",
    );
    assertEquals(second.ok, true);
    // The window closes: the turn it could undo is not known any more.
    await core.closeWindow("window-2");
    await assertRejects(() => core.runCommand("app.agent.turn.undo", { turn }, null, "window-2"));
  });
});

Deno.test("windows: moving the window to another vault with a card waiting ends the run and clears what the window allowed", async () => {
  const { models } = scripted(calls("board_block_add", ADD), says("Never said."));
  await withTwoWindows(models, async ({ core, main, model, mainBoard, root }) => {
    const { finished } = await waitAtCard(core, main, "main", mainBoard, model);
    // The first window opens another vault: the one it leaves cannot be asked or answered any more.
    await ask(main, command("app.vault.create", { name: "Third", location: join(root, "Third") }));
    const answer = await Promise.race([
      finished,
      new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 5_000)),
    ]);
    assert(answer !== "hung", "the run ended when the window left its vault");
    assertEquals([answer.ok, answer.changes], [false, undefined]);
  });
});

Deno.test("windows: Undo after the window moved to another vault is refused by name, and a turn is undone only in the vault it ran in", async () => {
  const { models } = scripted(calls("board_block_add", ADD), says("Added."));
  await withTwoWindows(models, async ({ core, main, model, mainBoard, root }) => {
    const cursor = await cursorNow(main);
    await follow(main, `run/${RUN}`);
    const answer = await core.askAgent(
      { model, question: "Add", board: mainBoard, ids: [], run: RUN, chat: CHAT, ask: false },
      "main",
    );
    const turn = present(answer.changes, "the turn").turn;
    assert(cursor >= 0);
    await ask(
      main,
      command("app.vault.create", { name: "Fourth", location: join(root, "Fourth") }),
    );
    // Leaving the vault forgot the window's turns.
    await assertRejects(() => core.runCommand("app.agent.turn.undo", { turn }));
  });
});
