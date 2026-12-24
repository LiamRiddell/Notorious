/**
 * @module
 * The scenarios of `e2e/scenarios/agents/an-agent-exports-a-board.feature` (#3986), each gone through
 * by its name on the core and the gateway as the app composes them, with no window. A scenario in
 * the file with no run here fails, and so does a run whose scenario is gone, so the two never part.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { newId } from "@notorious/vault";
import { type AgentRig, isRecord, textOf, withAgentRig } from "./agentRig.ts";

const FEATURE = new URL(
  "../../../e2e/scenarios/agents/an-agent-exports-a-board.feature",
  import.meta.url,
);

/**
 * A board nobody ever made.
 */
const NEVER = "01JB8Q00000000000000000N0W";

/**
 * The formats of the outline, as the feature says them and as the tool takes them.
 */
const FORMATS = [["Markdown", "markdown"], ["CSV", "csv"], ["JSON Canvas", "canvas"]] as const;

/**
 * What the Background gives each scenario: the app, a way to start it again, and Sam's board in its
 * project.
 */
interface Harbor {
  readonly rig: AgentRig;
  readonly again: () => Promise<AgentRig>;
  readonly project: string;
  readonly board: string;
}

/**
 * Makes a board called `name` in a new project called `project`; answers the ids of both.
 */
async function boardIn({ core }: AgentRig, name: string, project: string) {
  const made = present((await core.createProject(project, null, null)).created, project);
  return { project: made, board: present((await core.createBoard(name, made, null)).board, name) };
}

/**
 * Adds blocks to `board` as Sam, in runs the board takes.
 */
async function samAdds(rig: AgentRig, board: string, blocks: readonly unknown[]): Promise<void> {
  for (let at = 0; at < blocks.length; at += 2_000) {
    const commands = blocks.slice(at, at + 2_000)
      .map((block) => ({ command: "board.block.add", input: { block } }));
    const ran = await rig.core.run(board, commands, null);
    assert(ran.ok, JSON.stringify(ran).slice(0, 500));
  }
}

/**
 * A note called `id` in a row of its own, with `title` and `text`.
 */
function note(id: string, title: string, text: string, row = 0) {
  return { id, kind: "note", x: 0, y: row * 300, w: 320, h: 200, title, text };
}

/**
 * `count` notes with a sentence each.
 */
function notes(count: number) {
  const words = "A sentence or two, as people write in a workshop, with a next step.";
  return Array.from(
    { length: count },
    (_unused, index) => note(`w${index}`, `Idea ${index}`, words, index + 1),
  );
}

/**
 * The files of an export an agent was answered, by name.
 */
function filesOf(result: Record<string, unknown>): Map<string, string> {
  assert(result["isError"] !== true, textOf(result).slice(0, 500));
  const answer = result["structuredContent"];
  const files = isRecord(answer) && Array.isArray(answer["files"]) ? answer["files"] : [];
  return new Map(
    files.filter(isRecord).map((file) => [String(file["name"]), String(file["text"])]),
  );
}

/**
 * The files Sam's Export dialog writes with `command`, by the last part of their names.
 */
async function samExports(
  { core, root }: AgentRig,
  command: "app.board.export" | "app.project.export",
  input: Record<string, unknown>,
): Promise<Map<string, string>> {
  const folder = join(root, `out-${newId()}`);
  await Deno.mkdir(folder);
  const made = await core.runCommand(command, { ...input, folder });
  const written: unknown = Reflect.get(made, "written");
  const names = Array.isArray(written) ? written.map(String) : [];
  const read = names.map(async (name) =>
    [name.split("/").at(-1) ?? "", await Deno.readTextFile(join(folder, name))] as const
  );
  return new Map(await Promise.all(read));
}

/**
 * Entries in the order of their names, to compare two exports.
 */
const sorted = (files: ReadonlyMap<string, string>) => [...files].sort();

/**
 * Calls the export of `board` as an agent whose key is in `mode`.
 */
function agentExports(
  rig: AgentRig,
  input: Record<string, unknown>,
  mode: "tools" | "code" = "tools",
): Promise<Record<string, unknown>> {
  return rig.asked(rig.open(mode), "board_export_files", input);
}

/**
 * Runs a script as an agent in Code Mode; answers its result.
 */
function agentRuns(rig: AgentRig, script: string): Promise<Record<string, unknown>> {
  return rig.asked(rig.open("code"), "notorious_run", { script });
}

/**
 * How each scenario goes, by its name in the feature.
 */
const RUNS: ReadonlyMap<string, (harbor: Harbor) => Promise<void>> = new Map([
  ...FORMATS.map(([said, format]) =>
    [
      `The agent gets the files the Export dialog writes, as ${said}`,
      async ({ rig, board }: Harbor) => {
        const answered = filesOf(await agentExports(rig, { board, format }));
        const person = await samExports(rig, "app.board.export", { board, format });
        assert(person.size > 0);
        assertEquals(sorted(answered), sorted(person));
      },
    ] as const
  ),
  [
    "The first export of a board nobody has open has its sums worked out",
    async ({ again, board }) => {
      const files = filesOf(await agentExports(await again(), { board, format: "markdown" }));
      assertStringIncludes(files.get("Costs.md") ?? "", "rent = 3 * 100 → 300");
    },
  ],
  [
    "Sam's export of a project has the sums of boards nobody has open",
    async ({ again, project }) => {
      const input = { project, format: "markdown" };
      const files = await samExports(await again(), "app.project.export", input);
      assertStringIncludes(files.get("Costs.md") ?? "", "rent = 3 * 100 → 300");
    },
  ],
  [
    "An agent that edits a board and exports it in one script gets its own edit",
    async ({ rig, board }) => {
      const sticky = {
        id: "k1",
        kind: "sticky",
        x: 0,
        y: 900,
        w: 200,
        h: 200,
        text: "fuel = 6 * 7",
      };
      const result = await agentRuns(
        rig,
        `const board = notorious.board("${board}");
await board.block.add({ block: ${JSON.stringify(sticky)} });
const made = await board.export.files({ format: "markdown", blocks: ["k1"] });
console.log(made.files[0].text);`,
      );
      assertStringIncludes(textOf(result), "fuel = 6 * 7 → 42");
      // The edit is one change that landed, not only something the script saw.
      const after = filesOf(await agentExports(rig, { board, format: "csv" }));
      assertStringIncludes([...after.values()].join(""), "fuel = 6 * 7");
    },
  ],
  ["An agent limited to one board is not told the name of another", async ({ rig, board }) => {
    const secret = (await boardIn(rig, "Umbra buyout", "Umbra")).board;
    const link = { id: "l1", kind: "boardLink", x: 500, y: 0, w: 320, h: 220, target: secret };
    await samAdds(rig, board, [link]);
    const agent = rig.open("tools", [board]);
    const ask = (input: Record<string, unknown>) => rig.asked(agent, "board_export_files", input);
    for (const [said, format] of FORMATS) {
      const told = JSON.stringify(await ask({ board, format }));
      assertStringIncludes(told, "This board is not available to you", said);
      assertFalse(told.includes("Umbra"), said);
      const [there, never] = await Promise.all([secret, NEVER].map(async (other) => {
        const refused = await ask({ board: other, format });
        assertEquals(refused["isError"], true);
        return JSON.stringify(refused).replaceAll(other, "");
      }));
      assertEquals(there, never);
      assertFalse(String(there).includes("Umbra"), said);
    }
  }],
  [
    "An agent in Code Mode gets a whole board that is more than a script hands back",
    async ({ rig, board }) => {
      await samAdds(rig, board, notes(200));
      const files = filesOf(await agentExports(rig, { board, format: "canvas" }, "code"));
      assertEquals([...files.keys()], ["Harbor plan.canvas"]);
      const text = files.get("Harbor plan.canvas") ?? "";
      assert(text.length > 64 * 1024, `only ${text.length} characters`);
      assertEquals(JSON.parse(text).nodes.length, 201);
    },
  ],
  ["A script that logs more than it can hand back is told what was cut", async ({ rig, board }) => {
    await samAdds(rig, board, notes(200));
    const script =
      `console.log(await notorious.board("${board}").export.files({ format: "canvas" }));`;
    const said = /it logged (\d+) characters and (\d+) came back/.exec(
      textOf(await agentRuns(rig, script)),
    );
    assert(said !== null, "the answer does not say it was cut");
    assert(Number(said[1]) > Number(said[2]), said[0]);
  }],
  [
    "A board that makes more files than one answer holds is refused with what to do instead",
    async ({ rig, board }) => {
      await samAdds(rig, board, notes(10_000));
      const refused = await agentExports(rig, { board, format: "markdown" });
      assertEquals(refused["isError"], true);
      assertStringIncludes(textOf(refused), "10,001 files, and one answer holds 10,000");
      assertStringIncludes(textOf(refused), "name fewer blocks");
      const one = await agentExports(rig, { board, format: "markdown", blocks: ["n1"] });
      assertEquals([...filesOf(one).keys()], ["Costs.md"]);
    },
  ],
]);

/**
 * The names of the feature's scenarios, an outline's once for each of its examples.
 */
function scenariosOf(feature: string): string[] {
  const blocks = feature.split(/^ *(?=Scenario(?: Outline)?: )/m).slice(1);
  return blocks.flatMap((block) => {
    const name = /^Scenario(?: Outline)?: (.*)$/m.exec(block)?.[1] ?? "";
    const [header, ...rows] = [...block.matchAll(/^\s*\|(.*)\|\s*$/gm)]
      .map((row) => (row[1] ?? "").split("|").map((cell) => cell.trim()));
    if (header === undefined) return [name];
    return rows.map((row) =>
      header.reduce((said, column, index) => said.replace(`<${column}>`, row[index] ?? ""), name)
    );
  });
}

const SCENARIOS = scenariosOf(await Deno.readTextFile(FEATURE));

Deno.test("agent export scenarios: every scenario of the feature has a run, and every run a scenario", () => {
  assertEquals(SCENARIOS, [...RUNS.keys()]);
});

for (const name of SCENARIOS) {
  Deno.test(`An agent exports a board: ${name}`, async () => {
    const run = present(RUNS.get(name), `a run for "${name}"`);
    await withAgentRig(async (rig, again) => {
      const { project, board } = await boardIn(rig, "Harbor plan", "Harbor");
      await samAdds(rig, board, [note("n1", "Costs", "rent = 3 * 100")]);
      await run({ rig, again, project, board });
    });
  });
}
