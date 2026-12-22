import { removeWithRetry } from "./removeFolder.ts";
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { FeedbackStore } from "../../devFeedback/store.ts";
import { type ClaudeRunner, GATE_RETRIES, runAgentLoop } from "../agent.ts";
import {
  gateFailurePrompt,
  gateLine,
  gateOutput,
  type GateRunner,
  nothingToCheck,
  runLightGates,
} from "../gates.ts";
import { git } from "../snapshot.ts";

async function repository(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "devloop-gate-" });
  await git(root, ["init", "-q"]);
  // A hermetic repository: the machine's autocrlf setting must not change the bytes a test reads back.
  await git(root, ["config", "core.autocrlf", "false"]);
  await git(root, ["config", "user.email", "t@example.com"]);
  await git(root, ["config", "user.name", "t"]);
  await Deno.writeTextFile(join(root, "a.txt"), "one\n");
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "first"]);
  return root;
}

async function waitFor(condition: () => Promise<boolean>, ms = 60_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await condition()) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

/**
 * Runs the loop once on a message with a scripted agent and gates; answers the item and prompts.
 */
async function scenario(
  gates: GateRunner,
  finish: (id: string, store: FeedbackStore) => Promise<boolean>,
) {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    // The scripted agent edits a.txt on every try and records the prompt it was given.
    const store = new FeedbackStore(storeRoot);
    await store.open();
    const prompts: string[] = [];
    const runner: ClaudeRunner = async (prompt, root, onLine) => {
      prompts.push(prompt);
      await Deno.writeTextFile(join(root, "a.txt"), `try ${prompts.length}\n`);
      onLine(JSON.stringify({ type: "result", subtype: "success", result: "Edited." }));
      return true;
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      gates,
      statusPath: join(storeRoot, "missing.json"),
      buildWaitMs: 10,
    });
    const item = await store.addMessage("edit a");
    assert(await waitFor(() => finish(item.id, store)));
    const view = await store.get(item.id);
    stop.abort();
    await running;
    return { view, prompts };
  } finally {
    await removeWithRetry(repo);
    await removeWithRetry(storeRoot);
  }
}

Deno.test("gates: a failing check goes back to the agent once and the second try passes", async () => {
  let calls = 0;
  const gates: GateRunner = () => {
    calls++;
    return Promise.resolve([{
      name: "lint",
      passed: calls > 1,
      output: "no-unused-vars at a.ts:1",
    }]);
  };
  const { view, prompts } = await scenario(
    gates,
    async (id, store) => (await store.get(id)).status === "fixed",
  );
  assertEquals(view.status, "fixed");
  assertEquals(prompts.length, 2);
  assert(prompts[1]?.includes("no-unused-vars"));
  assert(view.history.some((entry) => entry.text === "Checks: lint failed"));
  assert(view.history.some((entry) => entry.text === "Checks: lint passed"));
});

Deno.test("gates: a check that never passes is never reported as done", async () => {
  const gates: GateRunner = () => Promise.resolve([{ name: "format", passed: false, output: "x" }]);
  const { view, prompts } = await scenario(
    gates,
    async (id, store) =>
      (await store.get(id)).history.some((entry) => entry.text === "Checks failed"),
  );
  assertEquals(view.status, "claimed");
  assertEquals(prompts.length, GATE_RETRIES + 1);
  assert(view.history.some((entry) => entry.text.includes("not calling this done")));
});

Deno.test("gates: output is cleaned and capped, and an empty set reads as nothing to check", async () => {
  assertEquals(gateOutput("\u001b[31mred\u001b[0m"), "red");
  assert(gateOutput("x".repeat(9_000)).length <= 1_500);
  assertEquals(gateLine([]), "Checks: nothing to check");
  assert(gateFailurePrompt([{ name: "lint", passed: false, output: 'a"b' }]).includes('"a\\"b"'));
  // Deleted and non-code files give the real gates nothing to run.
  assertEquals(
    await runLightGates(".", [{ path: "gone.ts", change: "deleted" }, {
      path: "a.png",
      change: "added",
    }]),
    [],
  );
});

Deno.test("gates: a file name that starts with a dash is never handed to deno, and the other names are checked", async () => {
  const root = await Deno.makeTempDir({ prefix: "devloop-gates-" });
  try {
    await Deno.writeTextFile(`${root}/ok.ts`, "export const a = 1;\n");
    const results = await runLightGates(root, [
      { path: "--unstable-ffi.ts", change: "added" },
      { path: "ok.ts", change: "added" },
    ]);
    // The dash name is skipped; the other file is checked as usual.
    assert(results.length > 0);
    assert(results.every((gate) => !gate.output.includes("--unstable-ffi")));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("gates: they run on the named files only, never on the whole workspace (ADR-0638)", async () => {
  const folder = await Deno.makeTempDir({ prefix: "devloop-gates-" });
  try {
    await Deno.writeTextFile(join(folder, "good.ts"), "export const answer = 42;\n");
    // A broken neighbor the agent never touched: before the fix, `--` made every gate scan it.
    await Deno.writeTextFile(join(folder, "neighbor.ts"), "export const broken: = ;\nlet x\n");
    const results = await runLightGates(folder, [{ path: "good.ts", change: "modified" }]);
    assertEquals(results.map((gate) => gate.name), ["format", "lint", "type check"]);
    assert(results.every((gate) => gate.passed), JSON.stringify(results));
    // The same gates do fail on a file that is wrong, so the pass above means something.
    const failing = await runLightGates(folder, [{ path: "neighbor.ts", change: "modified" }]);
    assert(failing.some((gate) => !gate.passed));
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("gates: a file the workspace leaves out of a gate is a pass, not a failure", async () => {
  const root = fromFileUrl(new URL("../../../", import.meta.url));
  // The plan's Markdown is excluded from `deno fmt`, and deno refuses to run on nothing.
  const results = await runLightGates(root, [{ path: "docs/README.md", change: "modified" }]);
  assertEquals(results.map((gate) => [gate.name, gate.passed]), [["format", true]]);
});

Deno.test("gates: names that look like flags are never passed on", async () => {
  const results = await runLightGates(".", [
    { path: "--version.ts", change: "modified" },
    { path: "-x.ts", change: "modified" },
  ]);
  assertEquals(results, []);
});

Deno.test("gates: the no-target line passes only when it is all deno said", () => {
  assert(nothingToCheck("error: No target files found.\n"));
  assert(nothingToCheck("\u001b[0m\u001b[1m\u001b[31merror\u001b[0m: No target files found.\r\n"));
  for (
    const hostile of [
      "",
      "error: No target files found. and more\n",
      "error: No target files found.\nerror: Formatting failed.\n",
      "Found 1 problem\n  const text = 'No target files found';\n",
      "error: Type error\n  // No target files found\n",
      "warning: x\nerror: No target files found.\n",
    ]
  ) assertEquals(nothingToCheck(hostile), false, hostile);
});

Deno.test("gates: a file that holds the phrase on a flagged line still fails each gate", async () => {
  const folder = await Deno.makeTempDir({ prefix: "devloop-gates-" });
  try {
    // Lint finds the unused variable and prints its source line; check finds the type error on a
    // line with the phrase. The formatter writes the bad spacing first, so the format gate passes.
    const line = "No target files found";
    await Deno.writeTextFile(join(folder, "phrase.ts"), `let   unused:number = "${line}"\n`);
    const results = await runLightGates(folder, [{ path: "phrase.ts", change: "added" }]);
    assertEquals(results.map((gate) => [gate.name, gate.passed]), [
      ["format", true],
      ["lint", false],
      ["type check", false],
    ]);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("gates: a layout the formatter would change is written before the check, so it never fails the run", async () => {
  const folder = await Deno.makeTempDir({ prefix: "devloop-gates-" });
  try {
    await Deno.writeTextFile(join(folder, "loose.ts"), "export const answer   =   42 ;\n");
    const results = await runLightGates(folder, [{ path: "loose.ts", change: "modified" }]);
    assert(results.every((gate) => gate.passed), JSON.stringify(results));
    assertEquals(await Deno.readTextFile(join(folder, "loose.ts")), "export const answer = 42;\n");
    // A file the formatter cannot read still fails the format gate, so a broken edit is not hidden.
    await Deno.writeTextFile(join(folder, "broken.ts"), "export const broken: = ;\n");
    const broken = await runLightGates(folder, [{ path: "broken.ts", change: "modified" }]);
    assert(broken.some((gate) => gate.name === "format" && !gate.passed));
  } finally {
    await removeWithRetry(folder);
  }
});
