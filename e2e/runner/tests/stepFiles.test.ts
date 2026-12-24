/**
 * How the files of steps are found (#4372, ADR-0718): by their names, with no list, and each that
 * breaks the rule told by its own name.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { ScenarioError } from "../gherkin.ts";
import { stepFilesIn, stepTableOf } from "../stepFiles.ts";

/**
 * The text of a file of steps that exports `name` and defines each of `sentences`.
 */
function stepsText(name: string, ...sentences: readonly string[]): string {
  const defined = sentences.map((each) =>
    `steps.defineStep(${JSON.stringify(each)}, () => Promise.resolve());`
  );
  return `export function ${name}(steps) { ${defined.join(" ")} }\n`;
}

/**
 * Runs `test` on a new folder that holds `files`, by name, and removes it. An address is loaded
 * once in a process, so each test has a folder of its own.
 */
async function withFiles(
  files: Readonly<Record<string, string>>,
  test: (folder: URL, path: string) => Promise<void>,
): Promise<void> {
  const path = await Deno.makeTempDir({ prefix: "notorious-steps-" });
  try {
    for (const [name, text] of Object.entries(files)) {
      await Deno.writeTextFile(join(path, name), text);
    }
    await test(toFileUrl(`${path}/`), path);
  } finally {
    await Deno.remove(path, { recursive: true });
  }
}

Deno.test("step files: each is found by its name, in order, and all.ts and hidden ones are left", async () => {
  await withFiles({
    "tea.ts": stepsText("teaSteps", "the water boils"),
    "board2.ts": stepsText("board2Steps", "a board {string}", "a pen"),
    "all.ts": "throw new Error('asked for itself');",
    ".hidden": "",
  }, async (folder) => {
    const files = await stepFilesIn(folder);
    assertEquals(files.map(({ path }) => path), ["e2e/steps/board2.ts", "e2e/steps/tea.ts"]);
    const steps = stepTableOf(files);
    assertEquals(steps.findStep('a board "Plan"').args, ["Plan"]);
    assertEquals(steps.findStep("the water boils").args, []);
  });
});

Deno.test("step files: one that brings nothing is told by name, and by what it should bring", async () => {
  const brings: Readonly<Record<string, string>> = {
    "nothing at all": "",
    "a function of another name": stepsText("teasSteps", "a pot"),
    "a value that is no function": "export const teaSteps = 1;",
    "a function under a default export": "export default function teaSteps() {}",
  };
  for (const [what, text] of Object.entries(brings)) {
    await withFiles({ "tea.ts": text }, async (folder) => {
      const error = await assertRejects(() => stepFilesIn(folder), ScenarioError, undefined, what);
      assertEquals(error.problem, "scenario.invalid", what);
      assert(error.message.startsWith("e2e/steps/tea.ts brings no steps"), error.message);
      assert(error.message.includes("teaSteps"), error.message);
    });
  }
});

Deno.test("step files: a function that defines none, or defines them later, is told by name", async () => {
  const adds = {
    "brings no steps": "export function teaSteps() {}",
    "at once": 'export async function teaSteps(steps) { steps.defineStep("a pot", null); }',
  };
  for (const [why, text] of Object.entries(adds)) {
    await withFiles(
      { "cup.ts": stepsText("cupSteps", "a cup"), "tea.ts": text },
      async (folder) => {
        const files = await stepFilesIn(folder);
        const error = assertThrows(() => stepTableOf(files), ScenarioError, why);
        assertEquals(error.problem, "scenario.invalid");
        assert(error.message.startsWith("e2e/steps/tea.ts "), error.message);
      },
    );
  }
});

Deno.test("step files: one that does not load is told by name, with what it failed with", async () => {
  const broken = {
    "it throws": "throw new Error('the pot is cracked');",
    "it is no code": "export function {",
    "it asks for a file that is not there": 'import "./gone.ts";',
  };
  for (const [what, text] of Object.entries(broken)) {
    await withFiles({ "tea.ts": text }, async (folder) => {
      const error = await assertRejects(() => stepFilesIn(folder), ScenarioError, undefined, what);
      assertEquals(error.problem, "scenario.invalid", what);
      assert(error.message.startsWith("e2e/steps/tea.ts did not load: "), error.message);
      assert(error.cause instanceof Error, what);
    });
  }
});

Deno.test("step files: a step told by two files names them both", async () => {
  await withFiles({
    "cup.ts": stepsText("cupSteps", "a cup", "the water boils"),
    "tea.ts": stepsText("teaSteps", "the water boils"),
  }, async (folder) => {
    const files = await stepFilesIn(folder);
    const error = assertThrows(() => stepTableOf(files), ScenarioError);
    assertEquals(error.problem, "scenario.step.duplicate");
    assertEquals(
      error.message,
      '"the water boils" is told by e2e/steps/cup.ts and by e2e/steps/tea.ts',
    );
  });
});

Deno.test("step files: anything there that would never be used is refused by name", async () => {
  // The last looks like tea.ts and has a letter of another alphabet.
  const names = [
    "Tea.ts",
    "tea.tsx",
    "tea.js",
    "tea.test.ts",
    "__proto__.ts",
    "README.md",
    "t\u0435a.ts",
  ];
  for (const name of names) {
    await withFiles({ [name]: stepsText("teaSteps", "a pot") }, async (folder) => {
      const error = await assertRejects(() => stepFilesIn(folder), ScenarioError, undefined, name);
      assertEquals(error.problem, "scenario.invalid", name);
      assert(error.message.startsWith(`e2e/steps/${name} would never be used`), error.message);
    });
  }
  await withFiles({}, async (folder, path) => {
    await Deno.mkdir(join(path, "tea.ts"));
    await assertRejects(() => stepFilesIn(folder), ScenarioError, "e2e/steps/tea.ts would never");
  });
});

Deno.test("step files: a file named as a part of every object brings only its own steps", async () => {
  await withFiles({
    "constructor.ts": stepsText("constructorSteps", "constructor"),
    "toString.ts": "export {};",
  }, async (folder, path) => {
    await assertRejects(
      () => stepFilesIn(folder),
      ScenarioError,
      "e2e/steps/toString.ts brings no",
    );
    await Deno.remove(join(path, "toString.ts"));
    const steps = stepTableOf(await stepFilesIn(folder));
    assertEquals(steps.findStep("constructor").args, []);
    assertThrows(() => steps.findStep("toString"), ScenarioError, "No step is defined");
  });
});
