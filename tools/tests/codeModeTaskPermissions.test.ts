/**
 * The tasks that run Code Mode's loader grant what its child process needs (ADR-0490, #3048): since
 * the isolate host became a child process, `deno task benchmark:code-mode` stopped at its first
 * script with a permission it lacked, because the task granted only `--allow-read`. Each of these
 * tasks is run here with exactly its own flags and a probe in place of its script, and the probe
 * starts the loader and runs one script through the child. A control shows the probe fails when
 * the child may not be started, so the check is not one that passes by itself.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { ownField } from "@notorious/validation";

/**
 * The tasks of deno.json that run the loader.
 */
const LOADER_TASKS = ["benchmark:code-mode", "evaluate:code-mode"] as const;

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * The permission and engine flags of a task: every `--allow-*` and `--v8-flags` of its command,
 * which is `deno run`, those flags and its script.
 */
async function flagsOf(task: string): Promise<string[]> {
  const config: unknown = JSON.parse(await Deno.readTextFile(`${ROOT}deno.json`));
  const command = ownField(ownField(config, "tasks"), task);
  assert(typeof command === "string", `deno.json has no task ${task}`);
  const words = command.split(/\s+/);
  assertEquals(words.slice(0, 2), ["deno", "run"], `${task} runs a script with deno`);
  return words.filter((word) => word.startsWith("--allow-") || word.startsWith("--v8-flags"));
}

/**
 * Runs the probe, which starts the loader and runs a script through its child, with `flags`.
 */
async function probe(flags: readonly string[]) {
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["run", "--no-prompt", ...flags, "tools/codeModeLoaderProbe.ts"],
    cwd: ROOT,
    stdout: "piped",
    stderr: "piped",
  }).output();
  return {
    success: output.success,
    said: new TextDecoder().decode(output.stdout),
    failed: new TextDecoder().decode(output.stderr),
  };
}

for (const task of LOADER_TASKS) {
  Deno.test(`${task}: its own permissions start the loader's child and run a script through it`, async () => {
    const flags = await flagsOf(task);
    const answer = await probe(flags);
    assert(answer.success, `${task} with ${flags.join(" ")}: ${answer.failed.slice(0, 400)}`);
    assertStringIncludes(answer.said, "ok");
  });
}

Deno.test("the probe fails when the child may not be started, so the check can fail", async () => {
  const answer = await probe(["--allow-read"]);
  assert(!answer.success, "a task that grants only read cannot start the loader");
  assert(!answer.said.includes("ok"));
});

Deno.test("a task that runs the loader grants the child no more than running the Deno binary", async () => {
  for (const task of LOADER_TASKS) {
    const flags = await flagsOf(task);
    // `--allow-run` alone lets the task run any program; the loader needs only the Deno binary
    // (and git for the evaluation's world, named beside it).
    assert(!flags.includes("--allow-run"), `${task} grants running any program`);
    assert(!flags.includes("--allow-all") && !flags.includes("-A"), `${task} grants everything`);
  }
});
