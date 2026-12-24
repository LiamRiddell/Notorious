/**
 * @module
 * What importing the package's main entry brings into a process (ADR-0626). The core imports it, and
 * TypeScript belongs in the checker's child process alone: it takes 20 MB of memory, and the module
 * the child loads before it empties `process.env`, which is the whole process's.
 */
import { assert, assertEquals } from "@std/assert";
import { check, fieldsOf, list, optional, text } from "@notorious/validation";

const ENTRY = new URL("../module.ts", import.meta.url).href;

/**
 * Runs `deno` with `args` and answers what it printed, once it has ended well.
 */
async function printed(args: readonly string[], env: Record<string, string>): Promise<string> {
  const { success, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [...args],
    env,
    stdout: "piped",
    stderr: "piped",
  }).output();
  assert(success, new TextDecoder().decode(stderr));
  return new TextDecoder().decode(stdout);
}

/**
 * What `deno info --json` says of a module and of each one it imports: where the code is, when the
 * import is for more than a type.
 */
const GRAPH = fieldsOf({
  roots: list(text({ max: 2_000 }), { max: 10 }),
  modules: list(
    fieldsOf({
      specifier: text({ max: 2_000 }),
      dependencies: optional(
        list(
          fieldsOf({ code: optional(fieldsOf({ specifier: optional(text({ max: 2_000 })) })) }),
          {
            max: 5_000,
          },
        ),
      ),
    }),
    { max: 50_000 },
  ),
});

/**
 * Every module that runs when `entry` is imported. An import for a type alone brings none in.
 */
async function modulesRunBy(entry: string): Promise<string[]> {
  const read = check(GRAPH, JSON.parse(await printed(["info", "--json", entry], {})), "graph");
  assert(read.ok, "the list of modules did not read");
  const imports = new Map(
    read.value.modules.map((each) => [
      each.specifier,
      (each.dependencies ?? []).flatMap((one) => one.code?.specifier ?? []),
    ]),
  );
  const run = new Set(read.value.roots);
  for (const module of run) for (const next of imports.get(module) ?? []) run.add(next);
  return [...run];
}

Deno.test("main entry: it runs neither TypeScript nor what the checker's child runs", async () => {
  const run = await modulesRunBy(ENTRY);
  // The loader's side of the checker is there, so the list was read and is the right one.
  assert(run.some((each) => each.endsWith("/checker/semanticChecker.ts")), "nothing was read");
  const children = /\/checker\/(emptyEnvironment|semanticMain|typeCheck)\.ts$|\/typescript[@/]/;
  assertEquals(run.filter((each) => children.test(each)), []);
});

Deno.test("main entry: importing it leaves the process's environment as it was", async () => {
  const script = `await import(${JSON.stringify(ENTRY)});` +
    `console.log(globalThis.process?.env.NOTORIOUS_MARK ?? "gone");`;
  const args = ["eval", "--no-check", "--node-modules-dir=manual", script];
  assertEquals((await printed(args, { NOTORIOUS_MARK: "kept" })).trim(), "kept");
});
