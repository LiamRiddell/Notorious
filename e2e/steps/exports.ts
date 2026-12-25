/**
 * @module
 * The steps about taking a board away as files (#3986, #4159): what a person's Export dialog
 * writes, and what an agent is handed or told instead.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { eventually } from "#test-kit";
import { ScenarioError } from "../runner/gherkin.ts";
import { numberAt, type StepTable, textAt } from "../runner/steps.ts";
import type { Exported, World } from "../runner/world.ts";
import { personSeesSticky, stickyOf } from "./board.ts";

/**
 * Each format, as a person reads it in the Export dialog and as the commands take it.
 */
const FORMATS: ReadonlyMap<string, string> = new Map([
  ["Markdown", "markdown"],
  ["CSV", "csv"],
  ["JSON Canvas", "canvas"],
]);

/**
 * The tool an agent exports a board with, and the one it runs a script with.
 */
const EXPORT_TOOL = "board_export_files";
const SCRIPT_TOOL = "notorious_run";

/**
 * The id of a board that never was.
 */
const NEVER = "01JB8Q00000000000000000N0W";

/**
 * What each note of a crowd says. Two hundred of them are more than a script hands back.
 */
const NOTE_WORDS = "A sentence or two, as people write in a workshop, with a next step.";

/**
 * How long the agent waits between two finds, so asking again never spends its call budget.
 */
const FIND_PAUSE_MS = 250;

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * What the agent's last answer holds: its words, and its fields when it has some.
 */
export function answerOf(world: World): { said: string; fields: Record<string, unknown> } {
  const result: unknown = JSON.parse(world.agentAnswer.text);
  const parts = isRecord(result) && Array.isArray(result["content"]) ? result["content"] : [];
  const said = parts.filter(isRecord).map((part) => String(part["text"] ?? "")).join("\n");
  const fields = isRecord(result) ? result["structuredContent"] : null;
  return { said, fields: isRecord(fields) ? fields : {} };
}

/**
 * Exports the board whose id is `board` as the agent, and keeps the files it was handed. A
 * refusal is kept as an export of no file, so no later step reads an older one.
 */
async function agentExports(
  world: World,
  board: string,
  format: string,
  blocks?: readonly string[],
): Promise<void> {
  const only = blocks === undefined ? {} : { blocks };
  await world.agentAsks(EXPORT_TOOL, { board, format, ...only });
  const handed = answerOf(world).fields["files"];
  const files = (Array.isArray(handed) ? handed : []).filter(isRecord)
    .map((file) => [String(file["name"]), String(file["text"])] as const);
  world.keepsExport({ board, format, files: new Map(files) });
}

/**
 * The last thing exported. Fails when it held no file, with what the agent was told.
 */
function lastExport(world: World): Exported {
  const last = world.exports.at(-1);
  if (last === undefined || last.files.size === 0) {
    const told = world.agentTold.at(-1) ?? "nothing";
    throw new ScenarioError(
      "scenario.step.failed",
      `The export holds no file. The agent was told ${told.slice(0, 500)}`,
    );
  }
  return last;
}

/**
 * Every word of an export, whichever file it is in.
 */
function wordsOf(exported: Exported): string {
  return [...exported.files.values()].join("\n");
}

/**
 * The files of an export in the order of their names, to compare two of them.
 */
function inOrder(files: ReadonlyMap<string, string>): (readonly [string, string])[] {
  return [...files].sort(([one], [other]) => one < other ? -1 : 1);
}

/**
 * Adds to `steps` what the board and the app are like before anything is exported.
 */
function givenSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "{word} has a board {string} with a note {string} that says {string}",
    async (world, args) => {
      await world.makeBoard(textAt(args, 1));
      const [title, text] = [textAt(args, 2), textAt(args, 3)];
      const note = { kind: "note", x: 0, y: 0, w: 320, h: 200, title, text };
      await world.person.addsBlocks(world.board, [{ id: world.newBlockId(), ...note }]);
    },
  );
  steps.defineStep("{word} adds {int} notes to {string}", async (world, args) => {
    const { board } = world.boardNamed(textAt(args, 2));
    // One under the other, clear of the note the board began with.
    const notes = Array.from({ length: numberAt(args, 1) }, (_unused, index) => ({
      id: world.newBlockId(),
      kind: "note",
      x: 0,
      y: (index + 1) * 300,
      w: 320,
      h: 200,
      title: `Idea ${index}`,
      text: NOTE_WORDS,
    }));
    await world.person.addsBlocks(board, notes);
  });
  steps.defineStep("{word} has a board {string} that {string} links to", async (world, args) => {
    const from = world.boardNamed(textAt(args, 2)).board;
    // The other board is of a project of its own, and only the link names it.
    const { board: target } = await world.makeBoardBeside(textAt(args, 1));
    const link = { kind: "boardLink", x: 500, y: 0, w: 320, h: 220, target };
    await world.person.addsBlocks(from, [{ id: world.newBlockId(), ...link }]);
  });
  steps.defineStep(
    "Notorious was started again and nobody has opened a board",
    (world) => world.restartCore(),
  );
  steps.defineStep("an agent may use {string} and no other board", async (world, args) => {
    await world.connectAgentTo("Agent", world.boardNamed(textAt(args, 0)).board);
  });
}

/**
 * Adds to `steps` the ways a board is exported, one sentence for each format, so a format nobody
 * offers is a step nobody wrote.
 */
function exportSteps(steps: StepTable<World>): void {
  for (const [said, format] of FORMATS) {
    steps.defineStep(`an agent exports {string} as ${said}`, async (world, args) => {
      await world.connectAgent("Agent", "writer");
      await agentExports(world, world.boardNamed(textAt(args, 0)).board, format);
    });
    steps.defineStep(
      `an agent in Code Mode exports {string} as ${said} with the tool beside its scripts`,
      async (world, args) => {
        // The export tool itself, which an agent in Code Mode is offered next to its scripts.
        await world.connectAgent("Agent", "coder");
        await agentExports(world, world.boardNamed(textAt(args, 0)).board, format);
      },
    );
    steps.defineStep(
      `{word} exports the project {string} is in as ${said}`,
      async (world, args) => {
        const { board, project } = world.boardNamed(textAt(args, 1));
        const folder = await world.newFolder();
        const files = await world.person.exports({ project, format }, folder);
        world.keepsExport({ board, format, files });
      },
    );
  }
  steps.defineStep("the agent exports {string} in every format", async (world, args) => {
    const { board } = world.boardNamed(textAt(args, 0));
    for (const format of FORMATS.values()) await agentExports(world, board, format);
  });
}

/**
 * Adds to `steps` what an agent does with a board in one script.
 */
function scriptSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "an agent adds a sticky {string} and exports {string} in the same script",
    async (world, args) => {
      const { board } = world.boardNamed(textAt(args, 1));
      const block = stickyOf(world, textAt(args, 0));
      await world.connectAgent("Agent", "coder");
      await world.agentAsks(SCRIPT_TOOL, {
        script: `const board = notorious.board(${JSON.stringify(board)});
await board.block.add({ block: ${JSON.stringify(block)} });
const made = await board.export.files({ format: "markdown" });
console.log(made.files.map((file) => file.text).join("\\n"));`,
      });
      assertFalse(world.agentAnswer.refused, world.agentAnswer.text);
      const files = new Map([["what the script logged", answerOf(world).said]]);
      world.keepsExport({ board, format: "markdown", files });
      // The sticky is on the board, not only in what the script saw.
      await personSeesSticky(world, textAt(args, 0));
    },
  );
  steps.defineStep(
    "an agent logs the whole export of {string} in a script",
    async (world, args) => {
      const board = JSON.stringify(world.boardNamed(textAt(args, 0)).board);
      await world.connectAgent("Agent", "coder");
      await world.agentAsks(SCRIPT_TOOL, {
        script: `console.log(await notorious.board(${board}).export.files({ format: "canvas" }));`,
      });
    },
  );
  steps.defineStep("the answer says how much of it was cut", (world) => {
    const { said } = answerOf(world);
    const cut = /it logged (\d+) characters and (\d+) came back/.exec(said);
    assert(cut !== null, `The answer does not say it was cut: ${said.slice(-300)}`);
    assert(Number(cut[1]) > Number(cut[2]), cut[0]);
    return Promise.resolve();
  });
}

/**
 * Adds to `steps` what the files hold.
 */
function fileSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "it gets the same files, name and text, that Sam's Export dialog writes",
    async (world) => {
      const { board, format, files } = lastExport(world);
      // Sam exports the same board now, by the command the dialog runs.
      const written = await world.person.exports({ board, format }, await world.newFolder());
      assertEquals(inOrder(files), inOrder(written));
    },
  );
  steps.defineStep("the file {string} says {string}", (world, args) => {
    const name = textAt(args, 0);
    const { files } = lastExport(world);
    const text = files.get(name);
    assert(text !== undefined, `There is no file "${name}", only ${[...files.keys()].join(", ")}`);
    assertStringIncludes(text, textAt(args, 1));
    return Promise.resolve();
  });
  steps.defineStep("the export says {string}", (world, args) => {
    assertStringIncludes(wordsOf(lastExport(world)), textAt(args, 0));
    return Promise.resolve();
  });
  steps.defineStep("it gets one file that holds all {int} notes", (world, args) => {
    // Read as the open format it is, and its nodes counted.
    const [text, ...others] = lastExport(world).files.values();
    assertEquals(others.length, 0, "It got more than one file");
    const canvas: unknown = JSON.parse(text ?? "");
    const nodes = isRecord(canvas) && Array.isArray(canvas["nodes"]) ? canvas["nodes"] : [];
    assertEquals(nodes.length, numberAt(args, 0));
    return Promise.resolve();
  });
  steps.defineStep("the link says {string}", (world, args) => {
    for (const exported of world.exports) {
      assertStringIncludes(wordsOf(exported), textAt(args, 0), `As ${exported.format}`);
    }
    return Promise.resolve();
  });
}

/**
 * Asks for the board whose id is `board` as the agent, and answers the refusal without that id.
 */
async function refusalOf(world: World, board: string, format: string): Promise<string> {
  await agentExports(world, board, format);
  assert(world.agentAnswer.refused, `The agent was answered ${world.agentAnswer.text}`);
  return world.agentAnswer.text.replaceAll(board, "");
}

/**
 * The id of the one block the agent finds for `words`. The search index is a moment behind the
 * board, so it asks again until there is one.
 */
async function blockFound(world: World, words: string): Promise<string> {
  let ids: unknown[] = [];
  await eventually(
    async () => {
      await world.agentCalls("board.find", { query: words });
      const found = answerOf(world).fields["ids"];
      ids = Array.isArray(found) ? found : [];
      return ids.length === 1;
    },
    `the agent finding the one note "${words}"`,
    undefined,
    FIND_PAUSE_MS,
  );
  return String(ids[0]);
}

/**
 * Adds to `steps` what an agent is refused, and what it is told.
 */
function refusalSteps(steps: StepTable<World>): void {
  steps.defineStep("nothing the agent is told says {string}", (world, args) => {
    assert(world.agentTold.length > 0, "The agent was told nothing at all");
    for (const told of world.agentTold) assertFalse(told.includes(textAt(args, 0)), told);
    return Promise.resolve();
  });
  steps.defineStep(
    "asking for {string} is refused as asking for a board that never was",
    async (world, args) => {
      const name = textAt(args, 0);
      // The same words for both, so the refusal does not give away that the board is there.
      for (const format of FORMATS.values()) {
        const there = await refusalOf(world, world.boardNamed(name).board, format);
        assertEquals(there, await refusalOf(world, NEVER, format));
        assertFalse(there.includes(name), there);
      }
    },
  );
  steps.defineStep(
    "it is refused, told that one answer holds {int} files, and told to name fewer blocks",
    (world, args) => {
      const { said } = answerOf(world);
      assert(world.agentAnswer.refused, `The agent was answered ${said.slice(0, 300)}`);
      const most = numberAt(args, 0).toLocaleString("en-US");
      assertStringIncludes(said, `one answer holds ${most}`);
      assertStringIncludes(said, "name fewer blocks");
      return Promise.resolve();
    },
  );
  steps.defineStep(
    "naming the note {string} alone gets the file {string}",
    async (world, args) => {
      await agentExports(world, world.board, "markdown", [
        await blockFound(world, textAt(args, 0)),
      ]);
      assertEquals([...lastExport(world).files.keys()], [textAt(args, 1)]);
    },
  );
}

/**
 * Adds to `steps` those about exporting a board.
 */
export function exportsSteps(steps: StepTable<World>): void {
  givenSteps(steps);
  exportSteps(steps);
  scriptSteps(steps);
  fileSteps(steps);
  refusalSteps(steps);
}
