/**
 * Where an agent's `vault.content.add` may land (#1677, #2121, ADR-0361): on a board of the vault
 * its key was let into, never on a board of another vault the core holds, and never as content of a
 * plugin its command groups leave out. The gateway checks the agent's board list and the groups go
 * with the call, so these checks are the core's, tried here against a core with two real vaults. A
 * refusal leaves both vaults as they were: no block, no document, no file.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { runBoardCommand } from "./projectKit.ts";
import { OPEN_TICKET } from "./ticketStandIn.ts";

/**
 * A vault the test made: its id, its folder and its board.
 */
interface Made {
  readonly id: string;
  readonly path: string;
  readonly board: string;
}

/**
 * The text at `path` of an answer, failing the test when it is not there.
 */
function textOf(value: unknown, ...path: string[]): string {
  let at = value;
  for (const key of path) at = typeof at === "object" && at !== null ? Reflect.get(at, key) : null;
  if (typeof at !== "string") throw new Error(`no ${path.join(".")} in ${JSON.stringify(value)}`);
  return at;
}

/**
 * Makes a vault called `name` with one board, shown in the window.
 */
async function makeVault(core: AppCore, root: string, name: string): Promise<Made> {
  const made = await core.runCommand("app.vault.create", { name, location: root });
  const board = textOf(await runBoardCommand(core, { name: "Plan" }), "board");
  return { id: textOf(made, "vault", "id"), path: textOf(made, "vault", "path"), board };
}

/**
 * Two vaults, each with a board, in one core.
 */
async function withTwoVaults(
  run: (core: AppCore, first: Made, second: Made) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-scope-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  try {
    const first = await makeVault(core, root, "Research");
    const second = await makeVault(core, root, "Personal");
    await run(core, first, second);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The input of an add on `board`.
 */
function add(board: unknown, type: unknown = "dataset"): unknown {
  return {
    board,
    block: { id: "t9", kind: "table", x: 0, y: 0, w: 400, h: 200 },
    type,
    edits: [{ operation: "set", root: "columns", key: "c1", value: "Name" }],
  };
}

/**
 * Every file under a vault's `docs` folder, where a content document would be made.
 */
async function documents(vault: Made): Promise<string[]> {
  const files: string[] = [];
  const walk = async (folder: string): Promise<void> => {
    for await (const entry of Deno.readDir(folder)) {
      if (entry.isDirectory) await walk(join(folder, entry.name));
      else files.push(`file ${join(folder, entry.name).slice(vault.path.length)}`);
    }
  };
  await walk(join(vault.path, "docs"));
  return files.sort();
}

/**
 * What a vault on screen holds that an add would change: the board's block ids and its documents.
 */
async function held(core: AppCore, vault: Made): Promise<string[]> {
  const blocks = (await core.openBoard(vault.board)).blocks.map((block) => `block ${block.id}`);
  return [...blocks, ...await documents(vault)].sort();
}

Deno.test("content add scope: an agent let into one vault adds on no board of another, and the vault is as it was", async () => {
  await withTwoVaults(async (core, first, second) => {
    const before = await held(core, second);
    const error = await assertRejects(
      () => core.runAgentCommand("vault.content.add", add(second.board), first.id),
      Error,
    );
    assertStringIncludes(error.message, "no such board");
    // The person's own command for one vault does not reach the other either.
    await assertRejects(
      () => core.runCommand("vault.content.add", add(second.board), first.id),
      Error,
    );
    assertEquals(await held(core, second), before);
    // A board of the vault it was let into is the add's to answer, never refused as missing.
    const own = await core.runAgentCommand("vault.content.add", add(first.board), first.id)
      .catch((failure: unknown) => failure);
    assert(!(own instanceof Error) || !own.message.includes("no such board"), String(own));
  });
});

Deno.test("content add scope: hostile and look-alike board ids are no board of the vault", async () => {
  // The vault on screen is the agent's; the other vault is the one a board id must not reach.
  await withTwoVaults(async (core, other, first) => {
    const before = await held(core, first);
    const otherBefore = await documents(other);
    const lookAlikes = [
      first.board.toLowerCase(),
      `${first.board} `,
      first.board.slice(0, 25),
      `${first.board}0`,
      "",
      null,
      42,
      { toString: () => first.board },
      ...PROTOTYPE_WORDS,
    ];
    // Each is no board of the vault: another case, another length, another alphabet, no string.
    await expectPrototypeUntouched(async () => {
      for (const board of lookAlikes) {
        await assertRejects(
          () => core.runAgentCommand("vault.content.add", add(board), first.id),
          Error,
          "",
          JSON.stringify(board),
        );
      }
    });
    assertEquals(await held(core, first), before);
    assertEquals(await documents(other), otherBefore);
  });
});

Deno.test("content add scope: a scope with command groups makes content of those plugins' types only", async () => {
  await withTwoVaults(async (core, _other, first) => {
    const before = await held(core, first);
    const run = (groups: readonly string[] | null, type: unknown = "dataset") =>
      core.agentVaultRunner("vault.content.add", add(first.board, type), first.id, null, {
        groups,
        boards: [first.board],
        name: "Planner",
        thread: "t-plan-1",
        ticket: OPEN_TICKET,
      });
    // The dataset belongs to the tables plugin: groups without it are refused before anything.
    for (const groups of [["core"], [], ["diagrams", "core"]]) {
      const error = await assertRejects(() => run(groups), Error, "", JSON.stringify(groups));
      assertStringIncludes(error.message, "you may not make content of the tables plugin");
    }
    assertEquals(await held(core, first), before, "a refused add made no block and no file");
    // With the group, or with every group, it is the add's to answer, never this refusal.
    for (const groups of [["core", "tables"], null]) {
      const answer = await run(groups).catch((failure: unknown) => failure);
      assert(
        !(answer instanceof Error) || !answer.message.includes("you may not make content"),
        JSON.stringify(groups),
      );
    }
  });
});

Deno.test("content add scope: a type that is no plugin's, or a prototype name, is not mistaken for one", async () => {
  await withTwoVaults(async (core, _other, first) => {
    const before = await held(core, first);
    await expectPrototypeUntouched(async () => {
      for (const type of ["unknown", "", null, 7, ...PROTOTYPE_WORDS]) {
        const answer = await core.agentVaultRunner(
          "vault.content.add",
          add(first.board, type),
          first.id,
          null,
          {
            groups: ["core"],
            boards: [first.board],
            name: "Planner",
            thread: "t-plan-1",
            ticket: OPEN_TICKET,
          },
        ).catch((failure: unknown) => failure);
        // Refused by the schema or by the add, never a crash that leaves a half-made content.
        assert(
          answer instanceof Error ||
            (typeof answer === "object" && answer !== null && Reflect.get(answer, "ok") === false),
          JSON.stringify(type),
        );
      }
    });
    assertEquals(await held(core, first), before);
    // The core tells a refused add as a value the gateway reads (writeRefusal): ok false, with a
    // code and words, never a made block.
    const refused = await core.agentVaultRunner(
      "vault.content.add",
      add(first.board, "unknown"),
      first.id,
      null,
      null,
    );
    assert(typeof refused === "object" && refused !== null);
    assertEquals(Reflect.get(refused, "ok"), false);
    assertEquals(Reflect.get(refused, "code"), "not_allowed");
  });
});
