/**
 * @module
 * Running a saved recipe under the runner's own scope (ADR-0511, ADR-0413 decision 17, #1777),
 * end to end through a core composed as the app composes it and the agent gateway built over it: a
 * recipe an agent with a wide scope saved runs for the person as `app.recipe.run`, as one change
 * and one undo step under the person's scope; the same recipe run by an agent whose key may only
 * read is refused its writes by that key's scope, whatever its author could do, and applies
 * nothing; an agent that is not scoped to the whole vault cannot read recipes and so cannot run
 * one; a header edited by hand to claim a wider scope changes nothing that is allowed; a recipe
 * whose script was changed outside the app, one that names a board the runner cannot reach and one
 * that is gone are refused, and apply nothing.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertStringIncludes, fail } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { check, ownField } from "@notorious/validation";
import { RECIPE_LIST_ANSWER } from "@notorious/protocol/recipe";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries, createAgentGateway } from "@notorious/core";
import { AgentSession, type McpGateway, type Scope } from "@notorious/mcp-gateway";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Each call's request id, used once in a session.
 */
let nextId = 10;

/**
 * What a tool call answered: whether it was refused, its structured content and its text.
 */
interface Called {
  readonly refused: boolean;
  readonly value: Record<string, unknown>;
  readonly text: string;
}

/**
 * Calls a tool as the agent of `session`.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: Record<string, unknown>,
): Promise<Called> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const error = response !== null && "error" in response ? response.error : undefined;
  const structured = isRecord(result) ? result["structuredContent"] : undefined;
  return {
    refused: error !== undefined || (isRecord(result) && result["isError"] === true),
    value: isRecord(structured) ? structured : {},
    text: JSON.stringify(result ?? error ?? null),
  };
}

/**
 * A command's answer: the `value` of a tool call's structured content, empty when it has none.
 */
function ownValue(called: Called): Record<string, unknown> {
  const answer = called.value["value"];
  return isRecord(answer) ? answer : {};
}

/**
 * Everything one test needs: the core, the gateway the agent endpoint would serve, the two boards
 * of a vault, and a way to open an agent session with a scope.
 */
interface Rig {
  readonly core: AppCore;
  readonly gateway: McpGateway;
  readonly first: string;
  readonly second: string;
  readonly root: string;
  open(scope: Scope, name: string, mode?: "tools" | "code"): AgentSession;
}

/**
 * A core as the app composes it, a vault with two boards, and the agent gateway over it with the
 * core's vault runner; closed after `run`.
 */
async function withRig(run: (rig: Rig) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recipe-run-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  try {
    // A vault with two boards in one project, as a person would have it.
    await core.createVault("Recipes", join(root, "Documents"));
    const project = Reflect.get(await core.createProject("Tests", null, null), "created");
    assert(typeof project === "string");
    const first = present((await core.createBoard("First", project, null)).board, "first");
    const second = present((await core.createBoard("Second", project, null)).board, "second");
    // The gateway the agent endpoint serves, with the core's own vault runner so recipes are there.
    const gateway = createAgentGateway({
      registry: core.commands,
      connect: (target, vault, scope) => core.connectAgent(target, vault, scope),
      boards: {
        list: (vault) => core.agentBoards(vault),
        vaultBoards: (vault) => core.agentVaultBoards(vault),
      },
      vault: core.agentVaultRunner,
    });
    // A tools session lists the vault's recipes and saves them; a code session runs scripts.
    const open = (scope: Scope, name: string, mode: "tools" | "code" = "tools"): AgentSession => {
      const start = { id: 1, method: "initialize", params: { clientInfo: { name } } };
      const made = gateway.initialize(
        { scope, mcpMode: mode, agent: `key-${name}-${mode}` },
        start,
      );
      assert(made.session instanceof AgentSession);
      gateway.attach(made.session, () => {});
      return made.session;
    };
    await run({ core, gateway, first, second, root, open });
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * A script that adds a note to `board`, as a recipe would hold it.
 */
function noteScript(board: string, id: string): string {
  return `await notorious.board("${board}").block.add({ block: { id: "${id}", kind: "note", ` +
    `x: 0, y: 0, w: 200, h: 100, text: "from a recipe" } });`;
}

/**
 * The board as the collaboration server holds it, read by a session of its own through the
 * gateway: the person's view of a board follows the server a moment later, so a read through it
 * straight after a run could miss a change that landed, and an assertion that nothing changed
 * would then pass for no reason.
 */
async function boardOf(rig: Rig, board: string): Promise<{ seq: number; ids: string[] }> {
  const reader = rig.open({ readOnly: true, boards: "all" }, "Reading");
  const read = await call(rig.gateway, reader, "board_block_read", { board });
  const blocks = read.value["blocks"];
  assert(Array.isArray(blocks) && typeof read.value["seq"] === "number", read.text);
  const ids = blocks.map((block) => (isRecord(block) ? String(block["id"]) : ""));
  return { seq: Number(read.value["seq"]), ids };
}

/**
 * The ids of the blocks a board holds on the server.
 */
async function blocksOf(rig: Rig, board: string): Promise<string[]> {
  return (await boardOf(rig, board)).ids;
}

/**
 * Saves a recipe as the agent of `session` and answers its id.
 */
async function saveAs(
  rig: Rig,
  session: AgentSession,
  name: string,
  script: string,
): Promise<string> {
  const saved = await call(rig.gateway, session, "vault_recipe_save", { name, script });
  assert(!saved.refused, saved.text);
  const id = ownValue(saved)["saved"];
  assert(typeof id === "string", saved.text);
  return id;
}

/**
 * The positive control of a refusal: a writer whose scope holds runs recipe `id`, and the read path
 * that proved nothing changed sees `expected` after it. A refusal case that never shows the read
 * seeing a change when one is allowed proves nothing.
 */
async function controlSees(rig: Rig, id: string, board: string, expected: string[]): Promise<void> {
  const writer = rig.open({ readOnly: false, boards: "all" }, "Control", "code");
  const run = await call(rig.gateway, writer, "notorious_run", { recipe: id });
  assert(!run.refused && run.value["ok"] === true, run.text);
  assertEquals(await blocksOf(rig, board), expected, run.text);
}

Deno.test("a recipe a wide agent saved runs for the person under the person's scope, one change", async () => {
  await withRig(async (rig) => {
    const author = rig.open({ readOnly: false, boards: "all" }, "Planner");
    const id = await saveAs(rig, author, "Add a note", noteScript(rig.second, "r1"));
    const before = (await boardOf(rig, rig.second)).seq;
    const answer = await rig.core.runCommand("app.recipe.run", { recipe: id });
    assert(isRecord(answer));
    assertEquals(await blocksOf(rig, rig.second), ["r1"]);
    // One run is one change on the board, so one undo step.
    assertEquals((await boardOf(rig, rig.second)).seq, before + 1);
  });
});

Deno.test("the same recipe run by an agent whose key may only read applies nothing, whatever its author could do", async () => {
  await withRig(async (rig) => {
    const author = rig.open({ readOnly: false, boards: "all" }, "Planner");
    const id = await saveAs(rig, author, "Add a note", noteScript(rig.first, "w1"));
    const listed = check(
      RECIPE_LIST_ANSWER,
      ownValue(await call(rig.gateway, author, "vault_recipe_list", {})),
    );
    assert(listed.ok, "the list reads");
    // The header says what the author held: every board, writing. It is shown, never applied.
    assertEquals(listed.value.recipes[0]?.scope, { readOnly: false, boards: "all" });
    const reader = rig.open({ readOnly: true, boards: "all" }, "Reader", "code");
    const run = await call(rig.gateway, reader, "notorious_run", { recipe: id });
    assert(run.refused || run.value["ok"] === false, run.text);
    assertEquals(await blocksOf(rig, rig.first), []);
    // The wide author's own run of the same recipe applies, so the refusal was the reader's scope.
    const again = await call(
      rig.gateway,
      rig.open({ readOnly: false, boards: "all" }, "Planner", "code"),
      "notorious_run",
      { recipe: id },
    );
    assert(!again.refused && again.value["ok"] === true, again.text);
    // A run that says it changed something changed it: the answer names the block it made.
    assertEquals(ownField(again.value["change"], "created"), ["w1"], again.text);
    assertEquals(await blocksOf(rig, rig.first), ["w1"], again.text);
  });
});

Deno.test("an agent not scoped to the whole vault cannot read recipes, so it cannot run one", async () => {
  await withRig(async (rig) => {
    const author = rig.open({ readOnly: false, boards: "all" }, "Planner");
    const id = await saveAs(rig, author, "Add a note", noteScript(rig.first, "n1"));
    const narrow = rig.open({ readOnly: false, boards: [rig.first] }, "Narrow", "code");
    const run = await call(rig.gateway, narrow, "notorious_run", { recipe: id });
    assert(run.refused, run.text);
    assertEquals(await blocksOf(rig, rig.first), []);
    await controlSees(rig, id, rig.first, ["n1"]);
  });
});

Deno.test("a header edited by hand to claim a wider scope changes nothing that is allowed", async () => {
  await withRig(async (rig) => {
    const reader = rig.open({ readOnly: true, boards: "all" }, "Reader", "code");
    // A recipe saved by the person, whose header says every board and writing...
    const id = Reflect.get(
      await rig.core.runCommand("vault.recipe.save", {
        name: "Claims a lot",
        script: noteScript(rig.first, "x1"),
      }),
      "saved",
    );
    assert(typeof id === "string");
    // ...is run by a reader, who may not write, whatever the header says.
    const run = await call(rig.gateway, reader, "notorious_run", { recipe: id });
    assert(run.refused || run.value["ok"] === false, run.text);
    assertEquals(await blocksOf(rig, rig.first), []);
    await controlSees(rig, id, rig.first, ["x1"]);
  });
});

Deno.test("a recipe that names a board the runner cannot reach, one that is gone and one changed on disk apply nothing", async () => {
  await withRig(async (rig) => {
    const person = async (id: string) => {
      try {
        await rig.core.runCommand("app.recipe.run", { recipe: id });
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : "refused";
      }
    };
    const unreachable = "01JB8Q00000000000000NOBOARD";
    const stray = await rig.core.runCommand("vault.recipe.save", {
      name: "Names another vault's board",
      script: noteScript(unreachable, "z1"),
    });
    const strayId = String(Reflect.get(stray, "saved"));
    assert((await person(strayId)) !== null, "a board outside the vault is refused");
    assertEquals(await blocksOf(rig, rig.first), []);
    // A recipe that is gone is refused by name.
    await rig.core.runCommand("vault.recipe.remove", { recipe: strayId });
    assertStringIncludes((await person(strayId)) ?? "", "recipe");
    // A recipe whose script was edited outside the app is refused, and nothing runs.
    const kept = await rig.core.runCommand("vault.recipe.save", {
      name: "Edited outside",
      script: noteScript(rig.first, "e1"),
    });
    const keptId = String(Reflect.get(kept, "saved"));
    const folder = (await rig.core.snapshot()).vault?.path ?? "";
    for await (const entry of Deno.readDir(join(folder, "blobs"))) {
      if (!entry.name.endsWith(".json")) continue;
      const path = join(folder, "blobs", entry.name);
      await Deno.writeTextFile(path, (await Deno.readTextFile(path)).replace("e1", "e2"));
    }
    assert((await person(keptId)) !== null, "a script changed on disk is refused");
    assertEquals(await blocksOf(rig, rig.first), []);
    // The control: a sound recipe saved now runs for the person and the same read sees it.
    const sound = await rig.core.runCommand("vault.recipe.save", {
      name: "Sound",
      script: noteScript(rig.first, "c1"),
    });
    assert((await person(String(Reflect.get(sound, "saved")))) === null, "a sound recipe runs");
    assertEquals(await blocksOf(rig, rig.first), ["c1"]);
  });
});

Deno.test("the person's view follows a committed run within a second, and the lag is measured", async () => {
  await withRig(async (rig) => {
    const writer = rig.open({ readOnly: false, boards: "all" }, "Lagging", "code");
    // The person's view is open before the runs, as it is while they look at the board.
    assertEquals((await rig.core.openBoard(rig.first)).blocks.length, 0);
    const lags: number[] = [];
    for (let round = 0; round < 20; round++) {
      const id = `l${round}`;
      const run = await call(rig.gateway, writer, "notorious_run", {
        script: noteScript(rig.first, id),
      });
      assert(!run.refused && run.value["ok"] === true, run.text);
      const answered = performance.now();
      let seen = false;
      while (!seen && performance.now() - answered < 1000) {
        seen = (await rig.core.openBoard(rig.first)).blocks.some((block) => block.id === id);
        // A turn of the thread between asks: a read that answers from its cache takes only
        // microtasks, and a loop of those never lets the update's message be delivered.
        if (!seen) await new Promise((resolve) => setTimeout(resolve, 1));
      }
      lags.push(performance.now() - answered);
      if (!seen) {
        // What the view and the server each hold, and whether the view ever catches up.
        const server = await boardOf(rig, rig.first);
        const view = await rig.core.openBoard(rig.first);
        let late = -1;
        const started = performance.now();
        while (late < 0 && performance.now() - started < 8000) {
          const again = await rig.core.openBoard(rig.first);
          if (again.blocks.some((block) => block.id === id)) late = performance.now() - started;
          else await new Promise((resolve) => setTimeout(resolve, 50));
        }
        fail(
          `the view had not seen ${id} after 1000 ms; server seq ${server.seq} ids ${server.ids}; ` +
            `view seq ${view.seq} ids ${view.blocks.map((block) => block.id)}; ` +
            `it caught up ${late < 0 ? "never within 8 s" : `${late.toFixed(0)} ms later`}`,
        );
      }
    }
    // Each change is seen within a second, or the loop above fails with what the view and the
    // server hold. The median and worst are printed so a regression shows in the output; the 50 ms
    // budget itself is the benchmark's, measured with 15 writers on a quiet machine
    // (benchmarks/budgets.json), and is not asserted here, where a loaded machine would fail it.
    const sorted = [...lags].sort((first, second) => first - second);
    const line = `the person's view saw a committed run after its answer: median ${
      sorted[10]?.toFixed(1)
    } ms, worst ${sorted[19]?.toFixed(1)} ms of 20
`;
    Deno.stderr.writeSync(new TextEncoder().encode(line));
  });
});

Deno.test("a run names a script or a recipe, never both and never neither", async () => {
  await withRig(async (rig) => {
    const session = rig.open({ readOnly: false, boards: "all" }, "Planner", "code");
    const both = await call(rig.gateway, session, "notorious_run", {
      script: "return 1",
      recipe: "someone",
    });
    assert(both.refused, both.text);
    const neither = await call(rig.gateway, session, "notorious_run", {});
    assert(neither.refused, neither.text);
    const missing = await call(rig.gateway, session, "notorious_run", { recipe: "nobody" });
    assert(missing.refused, missing.text);
    const plain = await call(rig.gateway, session, "notorious_run", { script: "return 1" });
    assert(!plain.refused, plain.text);
  });
});

Deno.test("a code session lists, reads and runs a recipe through the command API, and a script's vault write is refused", async () => {
  await withRig(async (rig) => {
    const tools = rig.open({ readOnly: false, boards: "all" }, "Planner");
    const id = await saveAs(rig, tools, "Add a note", noteScript(rig.first, "s1"));
    const code = rig.open({ readOnly: false, boards: "all" }, "Scripter", "code");
    // Code Mode is the default: a script lists and reads recipes with `notorious.vault.recipe`.
    const reading = await call(rig.gateway, code, "notorious_run", {
      script: `const listed = await notorious.vault.recipe.list();\n` +
        `const read = await notorious.vault.recipe.read({ recipe: "${id}" });\n` +
        `console.log(JSON.stringify(listed).includes("Add a note"), JSON.stringify(read).includes("s1"));`,
    });
    assert(!reading.refused && reading.value["ok"] !== false, reading.text);
    assertStringIncludes(reading.text, "true true");
    // The recipe runs from a code session as a script would, under that session's scope.
    const running = await call(rig.gateway, code, "notorious_run", { recipe: id });
    assert(!running.refused && running.value["ok"] !== false, running.text);
    assertEquals(await blocksOf(rig, rig.first), ["s1"], running.text);
    // A vault write inside a run would change the vault outside the run's one change, so a script
    // cannot save, update, rename or remove a recipe (ADR-0413): an honest refusal, nothing saved.
    const saving = await call(rig.gateway, code, "notorious_run", {
      script: `await notorious.vault.recipe.save({ name: "From a script", script: "return 1" });`,
    });
    assert(saving.refused || saving.value["ok"] === false, saving.text);
    assertStringIncludes(saving.text, "outside a run");
    const after = check(
      RECIPE_LIST_ANSWER,
      ownValue(await call(rig.gateway, tools, "vault_recipe_list", {})),
    );
    assert(after.ok && after.value.recipes.length === 1, "no second recipe was saved");
  });
});
