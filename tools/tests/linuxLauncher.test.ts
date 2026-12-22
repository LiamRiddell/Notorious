/**
 * @module
 * The Linux launchers and the core benchmark agree on the allocator limit (ADR-0662): the AppImage's
 * `AppRun`, the `.deb`'s `/usr/bin/notorious`, the archive's `notorious` and the `benchmark:core`
 * task all set `MALLOC_ARENA_MAX` to the same number, a value the person set wins, and a hostile
 * program path cannot change a script.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import {
  appRunScript,
  archiveLauncherScript,
  arenaLimitIn,
  debLauncherScript,
  folderLauncherScript,
  LINUX_MALLOC_ARENA_MAX,
} from "../linuxLauncher.ts";

const ROOT = new URL("../../", import.meta.url);

Deno.test("every launcher sets the same limit, and the core benchmark task sets it too", async () => {
  const launchers = [appRunScript(), debLauncherScript(), archiveLauncherScript()];
  for (const script of launchers) {
    assertEquals(arenaLimitIn(script), LINUX_MALLOC_ARENA_MAX);
    assert(script.startsWith("#!/bin/sh\n"));
    assert(script.includes("export MALLOC_ARENA_MAX\n"));
    assert(!script.includes("\r"));
    assert(script.endsWith('"$@"\n'));
  }
  const config: { tasks: Record<string, string> } = JSON.parse(
    await Deno.readTextFile(new URL("deno.json", ROOT)),
  );
  assertEquals(arenaLimitIn(config.tasks["benchmark:core"] ?? ""), LINUX_MALLOC_ARENA_MAX);
});

Deno.test("the archive's launcher in the repository is exactly the generated one", async () => {
  const file = await Deno.readTextFile(new URL("apps/desktop/linux/notorious", ROOT));
  assertEquals(file, archiveLauncherScript());
});

Deno.test("arenaLimitIn: reads a launcher and a task, and nothing else", () => {
  assertEquals(arenaLimitIn("MALLOC_ARENA_MAX=4 deno run x.ts"), 4);
  assertEquals(arenaLimitIn(': "${MALLOC_ARENA_MAX:=2}"'), 2);
  assertEquals(arenaLimitIn("deno run x.ts"), null);
  assertEquals(arenaLimitIn(""), null);
  assertEquals(arenaLimitIn("MALLOC_ARENA_MAX=lots"), null);
});

Deno.test("folderLauncherScript: a path that could change the script is refused", () => {
  const hostile = [
    "",
    "/abs/program",
    "a b",
    'a"b',
    "a$(touch x)",
    "a`x`",
    "a;b",
    "a\nb",
    "../up",
    "a/../b",
    "a\\b",
    "ａ/b",
    ...PROTOTYPE_WORDS,
  ];
  for (const path of hostile) {
    if (/^[A-Za-z0-9._/-]+$/.test(path) && !path.startsWith("/") && !path.includes("..")) continue;
    assertThrows(() => folderLauncherScript(path), ArgumentError, undefined, JSON.stringify(path));
  }
  assertEquals(folderLauncherScript("lib/notorious").includes("lib/notorious"), true);
});

/**
 * Runs a launcher in a folder whose path holds a space, beside a stand-in program that prints the
 * limit and its arguments, with `inherited` as the person's own setting when given.
 */
async function runLauncher(script: string, inherited?: string): Promise<string> {
  const folder = await Deno.makeTempDir({ prefix: "notorious launcher " });
  try {
    await Deno.mkdir(join(folder, "lib"));
    await Deno.writeTextFile(join(folder, "notorious"), script);
    await Deno.chmod(join(folder, "notorious"), 0o755);
    await Deno.writeTextFile(
      join(folder, "lib", "notorious"),
      '#!/bin/sh\necho "arena=$MALLOC_ARENA_MAX args=$#:$1"\n',
    );
    await Deno.chmod(join(folder, "lib", "notorious"), 0o755);
    const env: Record<string, string> = { PATH: "/usr/bin:/bin" };
    if (inherited !== undefined) env["MALLOC_ARENA_MAX"] = inherited;
    const output = await new Deno.Command(join(folder, "notorious"), {
      args: ["two words"],
      env,
      clearEnv: true,
    }).output();
    return new TextDecoder().decode(output.stdout).trim();
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

Deno.test({
  name:
    "a launcher run: sets the limit, keeps the person's own, passes arguments through a path with a space",
  ignore: Deno.build.os === "windows",
  fn: async () => {
    const script = archiveLauncherScript();
    assertEquals(await runLauncher(script), "arena=2 args=1:two words");
    assertEquals(await runLauncher(script, "7"), "arena=7 args=1:two words");
    // An empty setting counts as none, since glibc ignores it anyway.
    assertEquals(await runLauncher(script, ""), "arena=2 args=1:two words");
  },
});
