/**
 * Every tool that advertises an `outputSchema` answers in that shape (ADR-0413), through a core
 * composed as the app composes it and the gateway its agent endpoint serves. The official MCP
 * clients refuse an answer that does not match its tool's schema, and a Code Mode script is typed
 * by the same schema, so a field the declaration names must be there when the script reads it. The
 * export once answered its files under a `value` no schema named, and both failed. Each of these
 * tools is asked by an agent limited to one board as well, and none may tell it of another (ADR-0072).
 *
 * The tools are read from the gateway's own list, in both modes, never from a list written here:
 * a tool that declares an answer and has no example call in `CALLS` fails by name, and so does an
 * example whose tool no longer declares one.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { EVENTUALLY_LIMIT_MS, present } from "#test-kit";
import { check } from "@notorious/validation";
import { TimeoutError } from "@notorious/validation/errors";
import { callOf, onBoard } from "@notorious/mcp-code-mode";
import type { AppCore } from "@notorious/core";
import { type AgentRig, isRecord, textOf, withAgentRig } from "./agentRig.ts";

/**
 * One example call: its input on the rig's board, and a word of that board its answer must hold,
 * so an empty answer that happens to fit its schema is no proof.
 */
interface Example {
  readonly input: (board: string) => Record<string, unknown>;
  readonly holds: string;
}

/**
 * The example call of each tool that advertises an `outputSchema`, by the tool's name.
 */
const CALLS: ReadonlyMap<string, Example> = new Map([
  ["board_block_read", { input: (board: string) => ({ board }), holds: "Harbor plan" }],
  ["board_comment_list", { input: (board: string) => ({ board }), holds: "Check the tide" }],
  ["board_find", { input: (board: string) => ({ board, query: "harbor" }), holds: "n1" }],
  ["board_export_files", {
    input: (board: string) => ({ board, format: "markdown" }),
    holds: "Harbor plan.md",
  }],
  ["board_graph_read", { input: (board: string) => ({ board }), holds: "Harbor plan" }],
  // With no point to list from, the point the board is at is all there is to hold.
  ["vault_board_changed_list", { input: (board: string) => ({ board }), holds: "heads" }],
  ["vault_search", { input: () => ({ query: "harbor" }), holds: "Harbor plan" }],
]);

/**
 * What is on the rig's board: two titled notes joined by a labeled line, and a comment on the first.
 */
const ON_THE_BOARD = [
  {
    command: "board.block.add",
    input: {
      block: {
        id: "n1",
        kind: "note",
        x: 0,
        y: 0,
        w: 320,
        h: 120,
        title: "Harbor plan",
        text: "Go",
      },
    },
  },
  {
    command: "board.block.add",
    input: {
      block: {
        id: "n2",
        kind: "note",
        x: 500,
        y: 0,
        w: 320,
        h: 120,
        title: "Shopping",
        text: "Rope",
      },
    },
  },
  { command: "board.connector.add", input: { id: "c1", from: "n1", to: "n2", label: "then" } },
  {
    command: "board.comment.add",
    input: {
      id: "t1",
      anchor: { type: "block", block: "n1", x: 0.5, y: 0.5 },
      text: "Check the tide",
    },
  },
];

/**
 * A word that is in the name, the project and every note of a board an agent limited to the rig's
 * board may not use, and nowhere on the rig's board.
 */
const SECRET = "Umbra";

/**
 * What is on the board the rig's board links to: a note each example's query would find, were it
 * asked without the agent's scope.
 */
const ON_THE_SECRET_BOARD = {
  id: "x1",
  kind: "note",
  x: 0,
  y: 0,
  w: 320,
  h: 120,
  title: `${SECRET} harbor price`,
  text: "40 million",
};

/**
 * What a test gets: the rig's board, and what an agent asks of the app over it.
 */
interface Rig extends AgentRig {
  readonly board: string;
}

/**
 * Makes the board the rig's board links to, in a project of its own; answers its id.
 */
async function secretBoard(core: AppCore): Promise<string> {
  const made = await core.createProject(`Merger with ${SECRET}`, null, null);
  const project = String(Reflect.get(made, "created"));
  const board = present(
    (await core.createBoard(`${SECRET} buyout`, project, null)).board,
    "secret",
  );
  const add = { command: "board.block.add", input: { block: ON_THE_SECRET_BOARD } };
  const ran = await core.run(board, [add], null);
  assert(ran.ok, JSON.stringify(ran));
  return board;
}

/**
 * Makes the rig's board and waits until the core's copy and the search index hold what is on it;
 * answers the board's id.
 */
async function fillBoard(core: AppCore): Promise<string> {
  const project = String(Reflect.get(await core.createProject("Trips", null, null), "created"));
  const board = present((await core.createBoard("Harbor", project, null)).board, "the board");
  const target = await secretBoard(core);
  const block = { id: "l1", kind: "boardLink", x: 0, y: 300, w: 320, h: 220, target };
  const link = { command: "board.block.add", input: { block } };
  const ran = await core.run(board, [...ON_THE_BOARD, link], null);
  assert(ran.ok, JSON.stringify(ran));
  // The board answers a command before the core's copy of it holds the change.
  const deadline = performance.now() + EVENTUALLY_LIMIT_MS;
  while ((await core.openBoard(board)).blocks.length < 3) {
    if (performance.now() > deadline) throw new TimeoutError({ message: "the board stayed empty" });
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await core.searchIdle();
  return board;
}

/**
 * Runs a test over the core and the gateway as the app composes them (agentRig.ts), with the board.
 */
async function withRig(run: (rig: Rig) => Promise<void>): Promise<void> {
  await withAgentRig(async (rig) => await run({ ...rig, board: await fillBoard(rig.core) }));
}

/**
 * The names of the tools of `listed` that advertise an `outputSchema`, sorted.
 */
function declaring(listed: readonly Record<string, unknown>[]): string[] {
  return listed.filter((tool) => tool["outputSchema"] !== undefined)
    .map((tool) => String(tool["name"])).sort();
}

/**
 * The example call of `tool`, failing by the tool's name when it has none.
 */
function exampleOf(tool: string): Example {
  const example = CALLS.get(tool);
  assert(example !== undefined, `${tool} advertises an outputSchema: add a call for it to CALLS`);
  return example;
}

Deno.test("tool answers: every tool that advertises an outputSchema, in either mode, has an example", async () => {
  await withRig(async ({ open, tools }) => {
    const names = declaring(await tools(open("tools")));
    for (const name of [...names, ...declaring(await tools(open("code")))]) exampleOf(name);
    // An example whose tool declares nothing any more would check nothing.
    assertEquals([...CALLS.keys()].sort(), names);
  });
});

Deno.test("tool answers: each answer holds to the outputSchema its tool advertises", async () => {
  await withRig(async ({ board, command, open, tools, call }) => {
    const session = open("tools");
    const listed = await tools(session);
    const wrong: string[] = [];
    for (const name of declaring(listed)) {
      const { input, holds } = exampleOf(name);
      const output = present(command(name)?.output, name);
      const advertised = listed.find((tool) => tool["name"] === name)?.["outputSchema"];
      assertEquals(advertised, output.json, name);
      const result = await call(session, name, input(board));
      // Every tool is asked before the test fails, so one run names every mismatch.
      const read = check(output, result["structuredContent"]);
      if (!read.ok) wrong.push(`${name}: ${JSON.stringify(read.problem)}`);
      // A client that reads only the text, as the built-in agent does, is told the answer too.
      const text = textOf(result);
      if (!text.includes(holds)) wrong.push(`${name}: the text says ${text.slice(0, 80)}`);
    }
    assertEquals(wrong, []);
  });
});

Deno.test("tool answers: a Code Mode script reads each field the declaration names", async () => {
  await withRig(async ({ board, command, open, tools, call }) => {
    const [asTools, asCode] = [open("tools"), open("code")];
    const wrong: string[] = [];
    for (const name of declaring(await tools(asTools))) {
      const { input } = exampleOf(name);
      const named = present(command(name), name);
      const required = present(named.output, name).json["required"];
      assert(Array.isArray(required) && required.length > 0, `${name} names no field`);
      // `notorious.board(id)` fills in the board, so a call on it leaves the board out.
      const { board: _board, ...rest } = input(board);
      const given = JSON.stringify(onBoard(named) ? rest : input(board));
      const path = callOf(named).replace("boardId", JSON.stringify(board));
      const fields = required.map((field) => `${field}: made.${field}`).join(", ");
      const script = `const made = await ${path}(${given});\nreturn { ${fields} };`;
      const run = (await call(asCode, "notorious_run", { script }))["structuredContent"];
      assert(isRecord(run) && run["ok"] === true, `${name}: ${JSON.stringify(run)}`);
      const returned = isRecord(run["returned"]) ? run["returned"] : {};
      const absent = required.filter((field) => returned[field] === undefined);
      if (absent.length > 0) wrong.push(`${name}: a script finds no ${absent.join(", ")}`);
      // The declaration an agent is shown names the same fields the script just read.
      const described = await call(asCode, "notorious_api_describe", { names: [named.name] });
      for (const field of required) {
        assertStringIncludes(JSON.stringify(described), `${field}: `, name);
      }
    }
    assertEquals(wrong, []);
  });
});

/**
 * The inputs an example is asked with: its own, and one for each value of a choice its tool makes
 * (`format`), read from the schema the tool advertises, so a choice added later is asked too.
 */
function everyChoice(tool: Record<string, unknown>, input: Record<string, unknown>) {
  const schema = tool["inputSchema"];
  const fields = isRecord(schema) && isRecord(schema["properties"]) ? schema["properties"] : {};
  const inputs = [input];
  for (const [field, described] of Object.entries(fields)) {
    const choices = isRecord(described) ? described["enum"] : undefined;
    if (!Array.isArray(choices)) continue;
    for (const choice of choices) inputs.push({ ...input, [field]: choice });
  }
  return inputs;
}

Deno.test("tool answers: none tells an agent of a board outside its boards, whatever it is asked for", async () => {
  await withRig(async ({ board, open, tools, call }) => {
    const [limited, everywhere] = [open("tools", [board]), open("tools")];
    const listed = await tools(limited);
    const told: string[] = [];
    let named = 0;
    for (const name of declaring(listed)) {
      const tool = present(listed.find((one) => one["name"] === name), name);
      for (const input of everyChoice(tool, exampleOf(name).input(board))) {
        const what = `${name} ${JSON.stringify({ ...input, board: undefined })}`;
        if (JSON.stringify(await call(limited, name, input)).includes(SECRET)) told.push(what);
        // An agent of the whole vault is told, or the check above would pass with nothing to hide.
        if (JSON.stringify(await call(everywhere, name, input)).includes(SECRET)) named += 1;
      }
    }
    assertEquals(told, []);
    assert(named > 3, `only ${named} answers name the board to anyone`);
  });
});

/**
 * Runs `script` as an agent in Code Mode does, and answers what the run said of itself.
 */
async function runOf(
  { open, call }: Pick<Rig, "open" | "call">,
  script: string,
): Promise<Record<string, unknown>> {
  const result = await call(open("code"), "notorious_run", { script });
  const run = result["structuredContent"];
  assert(isRecord(run) && run["ok"] === true, JSON.stringify(result).slice(0, 2_000));
  return run;
}

Deno.test("tool answers: a script takes the file names of an export from made.files", async () => {
  await withRig(async (rig) => {
    const run = await runOf(
      rig,
      `const made = await notorious.board("${rig.board}").export.files({ format: "markdown" });
return made.files.map((file) => file.name).sort();`,
    );
    const names = ["Connections.md", "Harbor plan.md", "Linked boards.md", "Shopping.md"];
    assertEquals(run["returned"], names);
  });
});

Deno.test("tool answers: the example of the export comes back whole from a board a run cannot hand back", async () => {
  await withRig(async (rig) => {
    const { board, open, call } = rig;
    const words = "A sentence or two about the idea, as people write in a workshop. ".repeat(6);
    const block = (index: number) => ({
      id: `w${index}`,
      kind: "note",
      x: index * 400,
      y: 2_000,
      w: 320,
      h: 200,
      title: `Idea ${index}`,
      text: words,
    });
    const commands = Array.from({ length: 200 }, (_unused, index) => ({
      command: "board.block.add",
      input: { block: block(index) },
    }));
    await call(open("tools"), "board_batch", { board, commands });
    // The example as an agent is shown it, run as it stands.
    const described = await call(open("code"), "notorious_api_describe", {
      names: ["board.export.files"],
    });
    const example = /@example (.*)/.exec(textOf(described))?.[1];
    const run = await runOf(rig, `const boardId = "${board}";\n${present(example, "an example")}`);
    assertEquals(run["omitted"], 0);
    const listed: unknown = JSON.parse(String(run["output"]));
    assert(Array.isArray(listed) && listed.length > 200, String(run["output"]).slice(0, 200));
    // The files hold more than a run hands back, so an example that logged them would be cut.
    const characters = listed.reduce((total, file) => total + Number(file[1]), 0);
    assert(characters > 64 * 1024, `only ${characters} characters`);
  });
});

Deno.test("tool answers: a read that declares no answer tells its value in its text too", async () => {
  await withRig(async ({ open, call }) => {
    const result = await call(open("tools"), "vault_recipe_list", {});
    const structured = result["structuredContent"];
    assert(isRecord(structured));
    assertEquals(Object.keys(structured), ["value"]);
    assertEquals(result["content"], [{ type: "text", text: JSON.stringify(structured) }]);
  });
});
