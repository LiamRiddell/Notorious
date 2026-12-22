/**
 * The vault writes a Code Mode key is offered as direct tools (ADR-0515, amending ADR-0413,
 * #2949), end to end through a core composed as the app composes it and the agent gateway built
 * over it: a Code Mode key makes a project and a board and saves a recipe, the recipe's author
 * is the agent exactly as in tools mode; the destructive writes (`vault_entry_remove`,
 * `vault_entry_move`, `vault_recipe_remove`) are the tools-mode calls, so a key scoped to some
 * boards is refused each and nothing changes, a removed entry is restored from its removal and a
 * moved one moves back, and a removed recipe keeps its script in the vault.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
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
 * What a tool call answered: whether it was refused, its refusal code, its answer and its text.
 */
interface Called {
  readonly refused: boolean;
  readonly code: string;
  readonly value: Record<string, unknown>;
  readonly text: string;
}

/**
 * Calls a tool as the agent of `session`; `value` is the command's answer.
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
  const answer = isRecord(structured) ? structured["value"] : undefined;
  return {
    refused: error !== undefined || (isRecord(result) && result["isError"] === true),
    code: isRecord(structured) ? String(structured["code"] ?? "") : "",
    value: isRecord(answer) ? answer : {},
    text: JSON.stringify(result ?? error ?? null),
  };
}

/**
 * Everything one test needs: the core, the gateway the agent endpoint would serve, a project with
 * two boards and a second project, and a way to open an agent session with a scope in either mode.
 */
interface Rig {
  readonly core: AppCore;
  readonly gateway: McpGateway;
  readonly project: string;
  readonly elsewhere: string;
  readonly board: string;
  readonly boardEntry: string;
  readonly root: string;
  open(scope: Scope, name: string, mode: "tools" | "code"): AgentSession;
}

/**
 * A core as the app composes it, a vault with two projects and a board in the first, and the
 * agent gateway over it with the core's vault runner; closed after `run`.
 */
async function withRig(run: (rig: Rig) => Promise<void>): Promise<void> {
  // A real folder for the vault, and a core as the app starts one, with every plugin's commands.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-code-vault-" }));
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
    await core.createVault("Writes", join(root, "Documents"));
    const project = String(Reflect.get(await core.createProject("Trips", null, null), "created"));
    const elsewhere = String(Reflect.get(await core.createProject("Work", null, null), "created"));
    const made = await core.createBoard("Japan", project, null);
    const board = present(made.board, "the board");
    const boardEntry = String(made.created);
    // The gateway the agent endpoint serves, over the core's own vault runner.
    const gateway = createAgentGateway({
      registry: core.commands,
      connect: (target, vault, scope) => core.connectAgent(target, vault, scope),
      boards: {
        list: (vault) => core.agentBoards(vault),
        vaultBoards: (vault) => core.agentVaultBoards(vault),
      },
      vault: core.agentVaultRunner,
    });
    // A session as the core starts an agent's: its key's name and mode, and the scope it holds.
    const open = (scope: Scope, name: string, mode: "tools" | "code"): AgentSession => {
      const start = { id: 1, method: "initialize", params: { clientInfo: { name } } };
      const started = gateway.initialize(
        { scope, mcpMode: mode, agent: `key-${name}-${mode}` },
        start,
      );
      assert(started.session instanceof AgentSession);
      gateway.attach(started.session, () => {});
      return started.session;
    };
    await run({ core, gateway, project, elsewhere, board, boardEntry, root, open });
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

const WHOLE: Scope = { readOnly: false, boards: "all" };

/**
 * The names of the entries of the vault, in the order the tree lists them.
 */
async function names(core: AppCore): Promise<string[]> {
  return (await core.snapshot()).entries.map((entry) => entry.name);
}

/**
 * Where an entry sits: its parent's id, or null at the top, or undefined when it is not there.
 */
async function parentOf(core: AppCore, entry: string): Promise<string | null | undefined> {
  return (await core.snapshot()).entries.find((one) => one.id === entry)?.parent;
}

Deno.test("a Code Mode key makes a project and a board and saves a recipe, as a tools-mode key does", async () => {
  await withRig(async (rig) => {
    const code = rig.open(WHOLE, "Planner", "code");
    const project = await call(rig.gateway, code, "vault_project_create", { name: "Code trip" });
    assert(!project.refused, project.text);
    assert((await names(rig.core)).includes("Code trip"));
    const parent = (await rig.core.snapshot()).entries.find((entry) => entry.name === "Code trip");
    const board = await call(rig.gateway, code, "vault_board_create", {
      name: "Code board",
      parent: present(parent, "the project").id,
    });
    assert(!board.refused, board.text);
    assert((await names(rig.core)).includes("Code board"));
    // The recipe saved from a code session is the agent's, as one saved from a tools session is.
    const saved = await call(rig.gateway, code, "vault_recipe_save", {
      name: "From code",
      script: "return 1;",
    });
    assert(!saved.refused, saved.text);
    const tools = rig.open(WHOLE, "Planner", "tools");
    const savedInTools = await call(rig.gateway, tools, "vault_recipe_save", {
      name: "From tools",
      script: "return 1;",
    });
    assert(!savedInTools.refused, savedInTools.text);
    const listed = check(
      RECIPE_LIST_ANSWER,
      (await call(rig.gateway, tools, "vault_recipe_list", {})).value,
    );
    assert(listed.ok, "the list reads");
    const authors = listed.value.recipes.map((recipe) => [recipe.name, recipe.author]);
    assertEquals(authors, [
      ["From code", { kind: "agent", name: "Planner" }],
      ["From tools", { kind: "agent", name: "Planner" }],
    ]);
  });
});

Deno.test("vault_entry_remove from a Code Mode key is the tools-mode removal: restorable, and refused to a scoped key", async () => {
  await withRig(async (rig) => {
    const narrow = rig.open({ readOnly: false, boards: [rig.board] }, "Narrow", "code");
    const refused = await call(rig.gateway, narrow, "vault_entry_remove", {
      entry: rig.boardEntry,
    });
    assert(refused.refused, refused.text);
    assertEquals(refused.code, "not_allowed");
    assert((await names(rig.core)).includes("Japan"), "a scoped key removed nothing");
    // The same key as a tools-mode key is refused the same.
    const narrowTools = rig.open({ readOnly: false, boards: [rig.board] }, "Narrow", "tools");
    const refusedInTools = await call(rig.gateway, narrowTools, "vault_entry_remove", {
      entry: rig.boardEntry,
    });
    assertEquals(refusedInTools.code, refused.code);
    // A whole-vault key removes the board, and the removal is kept so the board comes back.
    const code = rig.open(WHOLE, "Planner", "code");
    const removed = await call(rig.gateway, code, "vault_entry_remove", { entry: rig.boardEntry });
    assert(!removed.refused, removed.text);
    assert(!(await names(rig.core)).includes("Japan"));
    const removal = present((await rig.core.snapshot()).removed[0], "the kept removal");
    assertEquals(removal.name, "Japan");
    const restored = await call(rig.gateway, code, "vault_entry_restore", { removal: removal.id });
    assert(!restored.refused, restored.text);
    assert((await names(rig.core)).includes("Japan"), "the board is back");
    assertEquals((await rig.core.snapshot()).removed, []);
    // The board is its own document again: the restore did not make a new one.
    const back = (await rig.core.snapshot()).entries.find((entry) => entry.name === "Japan");
    assertEquals(back?.documentId, rig.board);
  });
});

Deno.test("vault_entry_move from a Code Mode key is the tools-mode move: refused to a scoped key, and it moves back", async () => {
  await withRig(async (rig) => {
    const narrow = rig.open({ readOnly: false, boards: [rig.board] }, "Narrow", "code");
    const refused = await call(rig.gateway, narrow, "vault_entry_move", {
      entry: rig.boardEntry,
      parent: rig.elsewhere,
    });
    assert(refused.refused, refused.text);
    assertEquals(refused.code, "not_allowed");
    assertEquals(await parentOf(rig.core, rig.boardEntry), rig.project);
    const code = rig.open(WHOLE, "Planner", "code");
    const moved = await call(rig.gateway, code, "vault_entry_move", {
      entry: rig.boardEntry,
      parent: rig.elsewhere,
    });
    assert(!moved.refused, moved.text);
    assertEquals(await parentOf(rig.core, rig.boardEntry), rig.elsewhere);
    const back = await call(rig.gateway, code, "vault_entry_move", {
      entry: rig.boardEntry,
      parent: rig.project,
    });
    assert(!back.refused, back.text);
    assertEquals(await parentOf(rig.core, rig.boardEntry), rig.project);
    // A move into the entry's own subtree, or onto nothing, is refused and moves nothing.
    const into = await call(rig.gateway, code, "vault_entry_move", {
      entry: rig.project,
      parent: rig.boardEntry,
    });
    assert(into.refused, into.text);
    assertEquals(await parentOf(rig.core, rig.project), null);
  });
});

Deno.test("vault_recipe_remove from a Code Mode key is the tools-mode removal: refused to a scoped key, and the script stays in the vault", async () => {
  await withRig(async (rig) => {
    const code = rig.open(WHOLE, "Planner", "code");
    const saved = await call(rig.gateway, code, "vault_recipe_save", {
      name: "Keep me",
      script: "return 'kept';",
    });
    assert(!saved.refused, saved.text);
    const id = String(saved.value["saved"]);
    const narrow = rig.open({ readOnly: false, boards: [rig.board] }, "Narrow", "code");
    const refused = await call(rig.gateway, narrow, "vault_recipe_remove", { recipe: id });
    assert(refused.refused, refused.text);
    assertEquals(refused.code, "not_allowed");
    const reader = rig.open({ readOnly: true, boards: "all" }, "Reader", "tools");
    const stillThere = check(
      RECIPE_LIST_ANSWER,
      (await call(rig.gateway, reader, "vault_recipe_list", {})).value,
    );
    assert(stillThere.ok && stillThere.value.recipes.length === 1, "a scoped key removed nothing");
    // Removed by a whole-vault key, the recipe is gone from the list and its script, written
    // once by its hash, stays in the vault's blobs: a removal never rewrites what was kept.
    const folder = present((await rig.core.snapshot()).vault, "the vault").path;
    const blobs = async () => {
      const found: string[] = [];
      for await (const entry of Deno.readDir(join(folder, "blobs"))) found.push(entry.name);
      return found.sort();
    };
    const before = await blobs();
    const removed = await call(rig.gateway, code, "vault_recipe_remove", { recipe: id });
    assert(!removed.refused, removed.text);
    const gone = check(
      RECIPE_LIST_ANSWER,
      (await call(rig.gateway, reader, "vault_recipe_list", {})).value,
    );
    assert(gone.ok && gone.value.recipes.length === 0, "the recipe is gone");
    assertEquals(await blobs(), before);
    assert(before.length > 0, "the script was kept as a blob");
  });
});

Deno.test("vault_recipe_restore from a Code Mode key puts a removed recipe back as the same recipe, refused to a scoped key (ADR-0604)", async () => {
  await withRig(async (rig) => {
    const code = rig.open(WHOLE, "Planner", "code");
    const saved = await call(rig.gateway, code, "vault_recipe_save", {
      name: "Back again",
      script: "return 'again';",
    });
    const id = String(saved.value["saved"]);
    const reader = rig.open({ readOnly: true, boards: "all" }, "Reader", "tools");
    const listed = async () => {
      const read = check(
        RECIPE_LIST_ANSWER,
        (await call(rig.gateway, reader, "vault_recipe_list", {})).value,
      );
      assert(read.ok);
      return read.value.recipes;
    };
    const [before] = await listed();
    await call(rig.gateway, code, "vault_recipe_remove", { recipe: id });
    // A key scoped to some boards is refused the restore, and the recipe stays removed.
    const narrow = rig.open({ readOnly: false, boards: [rig.board] }, "Narrow", "code");
    const refused = await call(rig.gateway, narrow, "vault_recipe_restore", { recipe: id });
    assert(refused.refused, refused.text);
    assertEquals(refused.code, "not_allowed");
    assertEquals(await listed(), []);
    // A read only key is refused it too; the whole-vault key restores the same recipe.
    const readOnlyRefused = await call(rig.gateway, reader, "vault_recipe_restore", { recipe: id });
    assert(readOnlyRefused.refused);
    const restored = await call(rig.gateway, code, "vault_recipe_restore", { recipe: id });
    assert(!restored.refused, restored.text);
    assertEquals(await listed(), [before]);
    // A second restore, and an id that was never kept, are refused and change nothing.
    for (const recipe of [id, "never-kept", "../../x"]) {
      assert((await call(rig.gateway, code, "vault_recipe_restore", { recipe })).refused, recipe);
    }
    assertEquals(await listed(), [before]);
  });
});

Deno.test("a read only key and a hostile call change nothing through the new tools", async () => {
  await withRig(async (rig) => {
    const reader = rig.open({ readOnly: true, boards: "all" }, "Reader", "code");
    const before = await names(rig.core);
    // A key that may only read is refused every write of the set.
    for (
      const [name, args] of [
        ["vault_project_create", { name: "Nope" }],
        ["vault_board_create", { name: "Nope", parent: rig.project }],
        ["vault_entry_remove", { entry: rig.boardEntry }],
        ["vault_recipe_save", { name: "Nope", script: "return 1;" }],
      ] as const
    ) {
      const refused = await call(rig.gateway, reader, name, args);
      assert(refused.refused, name);
    }
    const code = rig.open(WHOLE, "Planner", "code");
    // A whole-vault key is refused entries that are paths, injections, prototype words or text
    // with a NUL, each before the core hears it.
    for (
      const args of [
        { entry: "../.." },
        { entry: "1@1; drop" },
        { entry: "constructor" },
        { entry: `${rig.boardEntry}\u0000` },
      ]
    ) {
      const refused = await call(rig.gateway, code, "vault_entry_remove", args);
      assert(refused.refused, JSON.stringify(args));
    }
    // Nothing was made, renamed or removed, and no removal was kept.
    assertEquals(await names(rig.core), before);
    assertEquals(ownField((await rig.core.snapshot()).removed, "length"), 0);
  });
});
