import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { assertFasterThan, present, removeWithRetry } from "#test-kit";
import {
  resultLine,
  runStep,
  runSteps,
  schedule,
  STEP_CONCURRENCY,
  type StepResult,
  STEPS,
  summarize,
  TEST_NODE_MODULES,
} from "../verify.ts";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";

const DENO = Deno.execPath();

async function fixture(files: Record<string, string>): Promise<string> {
  const root = await Deno.makeTempDir();
  await Deno.writeTextFile(join(root, "deno.json"), "{}\n");
  for (const [path, content] of Object.entries(files)) {
    await Deno.writeTextFile(join(root, path), content);
  }
  return root;
}

Deno.test("verify runs every gate the plan names", () => {
  assertEquals(STEPS.map((step) => step.name), [
    "install",
    "format",
    "lint",
    "typecheck",
    "boundaries",
    "dev feedback exclusion",
    "budgets",
    "migrations",
    "doc links",
    "release counts",
    "style",
    "licenses",
    "tests",
    "ui check",
    "bundle size",
  ]);
});

Deno.test("the tests run in parallel files without a second typecheck, and only they, the install and the bundle run alone", () => {
  const tests = STEPS.find((step) => step.name === "tests");
  assert(tests?.command.includes("--parallel") && tests.command.includes("--no-check"));
  assertEquals(STEPS.filter((step) => step.alone === true).map((step) => step.name), [
    "install",
    "tests",
    "ui check",
    "bundle size",
  ]);
  assert(STEPS.some((step) => step.name === "typecheck" && step.command.includes("check")));
  assert(STEP_CONCURRENCY >= 1 && STEP_CONCURRENCY <= 8);
});

Deno.test("the licenses step reaches only the registries and writes only its cache", () => {
  const licenses = present(STEPS.find((step) => step.name === "licenses"), "licenses step");
  assert(licenses.command.includes("tools/licenses.ts"));
  assert(licenses.command.includes("--allow-net=registry.npmjs.org,jsr.io"));
  assert(licenses.command.includes("--allow-write=.cache"));
  assert(
    !licenses.command.some((part) => /^--allow-(?:run|env|all)|^-A$|^--allow-write$/.test(part)),
  );
  assert(licenses.alone !== true, "the license check only reads, so it runs beside the others");
});

Deno.test("the release counts step checks the plan page and may not write it", async () => {
  const counts = present(STEPS.find((step) => step.name === "release counts"), "counts step");
  assertEquals(counts.command.slice(1), [
    "run",
    "--allow-read",
    "tools/releaseCounts.ts",
    "--check",
  ]);
  assert(counts.alone !== true, "it only reads, so it runs beside the others");
  // The public tree drops a task that names a page it leaves out, and its pages list this one.
  const task = await taskWords("releases:count");
  assert(task.includes("tools/releaseCounts.ts"), task.join(" "));
  assert(!task.some((word) => word.includes("releases.md")), task.join(" "));
});

/**
 * The words of a task in the repository's deno.json, or an empty list when it has none.
 */
async function taskWords(name: string): Promise<string[]> {
  const config: unknown = JSON.parse(
    await Deno.readTextFile(new URL("../../deno.json", import.meta.url)),
  );
  const tasks: unknown = typeof config === "object" && config !== null
    ? Reflect.get(config, "tasks")
    : null;
  const command: unknown = typeof tasks === "object" && tasks !== null
    ? Reflect.get(tasks, name)
    : null;
  return typeof command === "string" ? command.split(/\s+/) : [];
}

Deno.test("the npm packages are installed once, alone, before every other step (#1364)", async () => {
  const install = present(STEPS[0], "first step");
  assertEquals(install.name, "install");
  assertEquals(install.alone, true);
  // `deno install` with a package name would install a global program, so the step names none.
  assertEquals(install.command.slice(1), ["install"]);
  const { run, seen } = recorder({ install: 20 });
  await schedule(STEPS.map((step) => step.name), STEP_CONCURRENCY, (name) => {
    return STEPS.find((step) => step.name === name)?.alone === true;
  }, run);
  assertEquals(seen.finishedOrder[0], "install");
  for (const step of STEPS.slice(1)) {
    assert(!(seen.besideAtStart.get(step.name) ?? []).includes("install"), step.name);
  }
});

Deno.test("the tests read node_modules as installed and never install again (#1364)", async () => {
  assertEquals(TEST_NODE_MODULES, "--node-modules-dir=manual");
  const tests = present(STEPS.find((step) => step.name === "tests"), "tests step");
  assertEquals(tests.command.filter((word) => word.startsWith("--node-modules-dir")), [
    TEST_NODE_MODULES,
  ]);
  // `deno task test` installs first and then tests the same way, with any paths given after it.
  const words = await taskWords("test");
  assertEquals(words.slice(0, 3), ["deno", "install", "&&"]);
  assertEquals(words.slice(3, 5), ["deno", "test"]);
  assert(words.includes(TEST_NODE_MODULES), words.join(" "));
  assertEquals(words.filter((word) => word === "&&").length, 1, "nothing runs after the tests");
});

Deno.test("hostile: a test run that reads node_modules refuses by name until the install, then passes", async () => {
  // The fixture installs into its own `node_modules` as the workspace does (Deno's setting).
  // Deno looks for a package in every `node_modules` above the file, so when the temporary
  // folder sits inside a checkout the workspace's own valibot would answer before the install.
  // The fixture asks for a version the workspace does not use, so only its own install serves it.
  const root = await fixture({
    "deno.json": '{ "nodeModulesDir": "auto", "imports": { "valibot": "npm:valibot@1.0.0" } }\n',
    "shape.test.ts": 'import * as v from "valibot";\n' +
      'Deno.test("reads", () => { if (!v.is(v.string(), "x")) throw new Error("not read"); });\n',
  });
  const command = [DENO, "test", "--no-check", TEST_NODE_MODULES, "--allow-read"];
  try {
    const before = await runStep({ name: "tests", command }, root);
    assert(!before.ok, before.output);
    assert(before.output.includes("npm:valibot@1.0.0"), before.output);
    assert(before.output.includes("deno install"), "the refusal says how to fix it");
    const installed = await runStep({ name: "install", command: [DENO, "install"] }, root);
    assert(installed.ok, installed.output);
    const after = await runStep({ name: "tests", command }, root);
    assert(after.ok, after.output);
    assert(after.output.includes("reads"), after.output);
  } finally {
    await removeWithRetry(root);
  }
});

/**
 * A fake run that takes `waits[item]` milliseconds and records how many items run at once,
 * which items were running when an item started, and the order they finished in.
 */
function recorder(waits: Record<string, number>) {
  const running = new Set<string>();
  const finishedOrder: string[] = [];
  const seen = { most: 0, finishedOrder, besideAtStart: new Map<string, string[]>() };
  const run = async (item: string): Promise<string> => {
    seen.besideAtStart.set(item, [...running]);
    running.add(item);
    seen.most = Math.max(seen.most, running.size);
    await new Promise((resolve) => setTimeout(resolve, waits[item] ?? 0));
    running.delete(item);
    seen.finishedOrder.push(item);
    return `${item} done`;
  };
  return { run, seen };
}

Deno.test("schedule never runs more than the cap at once, and answers in the items' order", async () => {
  const items = ["a", "b", "c", "d", "e", "f", "g"];
  const { run, seen } = recorder({ a: 60, b: 5, c: 30, d: 1, e: 20, f: 1, g: 1 });
  const results = await schedule(items, 3, () => false, run);
  assertEquals(results, items.map((item) => `${item} done`));
  assertEquals(seen.most, 3);
  assert(seen.finishedOrder[0] !== "a", "the slow first item held the others back");
});

Deno.test("an item that runs alone waits for those before it and has nothing beside it", async () => {
  const { run, seen } = recorder({ a: 30, b: 10, alone: 20, c: 1, d: 1 });
  const results = await schedule(["a", "b", "alone", "c", "d"], 4, (item) => item === "alone", run);
  assertEquals(results, ["a done", "b done", "alone done", "c done", "d done"]);
  assertEquals(seen.besideAtStart.get("alone"), []);
  assertEquals(seen.besideAtStart.get("c"), []);
  assertEquals(seen.finishedOrder.slice(0, 3).sort(), ["a", "alone", "b"]);
});

Deno.test("a cap of one runs the items in turn, and no items is no work", async () => {
  const { run, seen } = recorder({ a: 10, b: 1 });
  assertEquals(await schedule(["a", "b"], 1, () => false, run), ["a done", "b done"]);
  assertEquals(seen.most, 1);
  assertEquals(seen.finishedOrder, ["a", "b"]);
  assertEquals(await schedule([], 4, () => false, run), []);
});

Deno.test("hostile: a cap that is zero, negative, fractional, not a number or infinite is refused", async () => {
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assertRejects(
      () => schedule(["a"], bad, () => false, () => Promise.resolve("a")),
      ArgumentOutOfRangeError,
      "at least 1",
    );
    await assertRejects(
      () =>
        runSteps([{ name: "x", command: [DENO, "eval", "1"] }], Deno.cwd(), { concurrency: bad }),
      ArgumentOutOfRangeError,
    );
  }
});

Deno.test("each result is heard as its step finishes, and the summary keeps step order", async () => {
  const heard: StepResult[] = [];
  const results = await runSteps(
    [
      {
        name: "slow",
        command: [DENO, "eval", "await new Promise((done) => setTimeout(done, 1500));"],
      },
      { name: "fails fast", command: [DENO, "eval", "Deno.exit(2)"] },
    ],
    Deno.cwd(),
    { concurrency: 2, onResult: (result) => heard.push(result) },
  );
  assertEquals(heard.map((result) => result.name), ["fails fast", "slow"]);
  assertEquals(results.map((result) => [result.name, result.ok]), [["slow", true], [
    "fails fast",
    false,
  ]]);
  assertEquals(resultLine(present(results[1])), `FAIL  fails fast (${present(results[1]).ms} ms)`);
  const summary = summarize(results);
  assert(summary.indexOf("pass  slow") < summary.indexOf("FAIL  fails fast"), summary);
});

Deno.test("a hung step is stopped by the watchdog while the steps beside it finish", async () => {
  const heard: string[] = [];
  const results = await runSteps(
    [
      { name: "hangs", command: [DENO, "eval", HANGS_AFTER_A_LINE] },
      { name: "passes", command: [DENO, "eval", "1"] },
      { name: "after", alone: true, command: [DENO, "eval", "1"] },
    ],
    Deno.cwd(),
    {
      concurrency: 2,
      limits: { stallMs: 1_500, totalMs: 60_000 },
      onResult: (result) => heard.push(result.name),
    },
  );
  assertEquals(results.map((result) => [result.name, result.ok]), [
    ["hangs", false],
    ["passes", true],
    ["after", true],
  ]);
  assert(present(results[0]).output.includes('stopped the "hangs" step'));
  assertEquals(heard, ["passes", "hangs", "after"]);
});

Deno.test("hostile: a step whose program is not there fails by name and the others still run", async () => {
  const results = await runSteps(
    [
      { name: "missing", command: ["notorious-no-such-program-anywhere"] },
      { name: "passes", command: [DENO, "eval", "1"] },
    ],
    Deno.cwd(),
  );
  assertEquals(results.map((result) => [result.name, result.ok]), [["missing", false], [
    "passes",
    true,
  ]]);
  assert(
    present(results[0]).output.startsWith("the step could not start"),
    present(results[0]).output,
  );
});

Deno.test("hostile: limits given to runSteps are checked before any step starts", async () => {
  await assertRejects(
    () =>
      runSteps([{ name: "x", command: [DENO, "eval", "1"] }], Deno.cwd(), {
        limits: { stallMs: 0, totalMs: 1_000 },
      }),
    ArgumentOutOfRangeError,
    "must be a positive number",
  );
});

Deno.test("an unformatted file fails the format gate and names the file", async () => {
  const root = await fixture({ "messy.ts": "export const   x=1\n" });
  try {
    const result = await runStep({ name: "format", command: [DENO, "fmt", "--check"] }, root);
    assert(!result.ok);
    assert(result.output.includes("messy.ts"), result.output);
    assert(summarize([result]).includes("FAIL  format"));
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("a failing test fails the test gate and names the test", async () => {
  const root = await fixture({
    "sum.test.ts": 'Deno.test("adds", () => { if (1 + 1 !== 3) throw new Error("wrong sum"); });\n',
  });
  try {
    const result = await runStep({ name: "tests", command: [DENO, "test", "--no-check"] }, root);
    assert(!result.ok);
    assert(result.output.includes("adds") && result.output.includes("wrong sum"), result.output);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("a wrong import fails the boundary gate and names the import", async () => {
  const root = await fixture({});
  try {
    await Deno.mkdir(join(root, "packages", "canvas"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "packages", "canvas", "module.ts"),
      'import "@notorious/vault";\n',
    );
    // The gate runs as verify runs it, in its own process, against the fixture workspace.
    const tool = fromFileUrl(new URL("../boundaries.ts", import.meta.url));
    const config = fromFileUrl(new URL("../../deno.json", import.meta.url));
    const result = await runStep(
      {
        name: "boundaries",
        command: [
          DENO,
          "run",
          "--config",
          config,
          "--allow-read",
          "--allow-net=jsr.io",
          tool,
          root,
        ],
      },
      root,
    );
    assert(!result.ok);
    assert(
      result.output.includes("@notorious/canvas may not import @notorious/vault"),
      result.output,
    );
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("runSteps runs every step even after a failure, and the summary counts failures", async () => {
  const results = await runSteps(
    [
      { name: "fails", command: [DENO, "eval", "Deno.exit(3)"] },
      { name: "passes", command: [DENO, "eval", "1"] },
      { name: "empty", command: [] },
    ],
    Deno.cwd(),
  );
  assertEquals(results.map((result) => [result.name, result.ok]), [
    ["fails", false],
    ["passes", true],
    ["empty", false],
  ]);
  assert(summarize(results).endsWith("verify: 2 gate(s) failed."));
  assert(summarize([present(results[1])]).endsWith("every gate passed."));
});

const HANGS_AFTER_A_LINE = 'console.log("tests: slow one ..."); setInterval(() => {}, 1000);';

Deno.test("a step that goes silent is stopped, and the failure names it and its last line", async () => {
  const started = performance.now();
  const result = await runStep(
    { name: "tests", command: [DENO, "eval", HANGS_AFTER_A_LINE] },
    Deno.cwd(),
    { stallMs: 1_500, totalMs: 60_000 },
  );
  assert(!result.ok);
  assert(result.output.includes('stopped the "tests" step'), result.output);
  assert(result.output.includes("printed nothing for 2 s"), result.output);
  assert(result.output.includes("tests: slow one ..."), result.output);
  assertFasterThan(performance.now() - started, 30_000, "the hung step was not stopped promptly");
  assert(summarize([result]).includes("FAIL  tests"));
});

Deno.test("a step that keeps printing is stopped at its total limit", async () => {
  const result = await runStep(
    { name: "tests", command: [DENO, "eval", 'setInterval(() => console.log("tick"), 100);'] },
    Deno.cwd(),
    { stallMs: 60_000, totalMs: 1_500 },
  );
  assert(!result.ok);
  assert(result.output.includes("ran longer than 2 s"), result.output);
  assert(result.output.includes("tick"), result.output);
});

Deno.test("a step inside its limits is left alone, and its output is kept", async () => {
  const result = await runStep(
    { name: "fine", command: [DENO, "eval", 'console.log("out"); console.error("err");'] },
    Deno.cwd(),
    { stallMs: 30_000, totalMs: 60_000 },
  );
  assert(result.ok);
  assertEquals(result.output, "out\nerr");
});

Deno.test("a step that prints nothing at all says so when it is stopped", async () => {
  const result = await runStep(
    { name: "quiet", command: [DENO, "eval", "setInterval(() => {}, 1000);"] },
    Deno.cwd(),
    { stallMs: 1_000, totalMs: 60_000 },
  );
  assert(!result.ok);
  assert(result.output.includes("(it printed nothing)"), result.output);
});

Deno.test("hostile: limits that are zero, negative, not a number or infinite are refused", async () => {
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    for (const limits of [{ stallMs: bad, totalMs: 1_000 }, { stallMs: 1_000, totalMs: bad }]) {
      await assertRejects(
        () => runStep({ name: "x", command: [DENO, "eval", "1"] }, Deno.cwd(), limits),
        ArgumentOutOfRangeError,
        "must be a positive number",
      );
    }
  }
});
