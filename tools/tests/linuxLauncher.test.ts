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

/**
 * What a launcher run did: its exit code, what it printed to each stream, and the dialog programs
 * it called (each stand-in writes its arguments to a log).
 */
interface LauncherRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly dialogs: string;
}

/**
 * Runs a launcher beside a stand-in program that prints `started`, with a stand-in `ldd` that
 * prints `lddOutput` (none when null, as on a system without `ldd`), stand-ins for the dialog
 * programs named in `dialogPrograms`, and a display set or not.
 */
async function runLibraryCheck(
  script: string,
  lddOutput: string | null,
  dialogPrograms: readonly string[],
  display: boolean,
): Promise<LauncherRun> {
  const folder = await Deno.makeTempDir({ prefix: "notorious library check " });
  try {
    await Deno.mkdir(join(folder, "lib"));
    await Deno.mkdir(join(folder, "stubs"));
    await Deno.writeTextFile(join(folder, "notorious"), script);
    await Deno.chmod(join(folder, "notorious"), 0o755);
    await Deno.writeTextFile(join(folder, "lib", "notorious"), '#!/bin/sh\necho "started"\n');
    await Deno.chmod(join(folder, "lib", "notorious"), 0o755);
    // Stand-ins come first on the path, so the launcher finds them and not the real programs.
    const log = join(folder, "dialogs.log");
    const stubs: Record<string, string> = {};
    if (lddOutput !== null) stubs["ldd"] = `cat <<'DONE'\n${lddOutput}\nDONE\n`;
    for (const name of dialogPrograms) stubs[name] = `echo "${name}: $*" >> "${log}"\n`;
    for (const [name, body] of Object.entries(stubs)) {
      await Deno.writeTextFile(join(folder, "stubs", name), `#!/bin/sh\n${body}`);
      await Deno.chmod(join(folder, "stubs", name), 0o755);
    }
    const env: Record<string, string> = { PATH: `${join(folder, "stubs")}:/usr/bin:/bin` };
    if (display) env["DISPLAY"] = ":0";
    const output = await new Deno.Command(join(folder, "notorious"), { env, clearEnv: true })
      .output();
    const dialogs = await Deno.readTextFile(log).catch((error) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      return "";
    });
    return {
      code: output.code,
      stdout: new TextDecoder().decode(output.stdout),
      stderr: new TextDecoder().decode(output.stderr),
      dialogs,
    };
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

const NOT_ON_WINDOWS = Deno.build.os === "windows";

Deno.test({
  name:
    "a missing WebKitGTK is named for apt and dnf, in the terminal and in a dialog, and nothing starts",
  ignore: NOT_ON_WINDOWS,
  fn: async () => {
    const found = "\tlibwebkit2gtk-4.1.so.0 => not found\n\tlibc.so.6 => /lib/libc.so.6 (0x1)";
    const run = await runLibraryCheck(archiveLauncherScript(), found, ["zenity"], true);
    assertEquals(run.code, 1);
    assertEquals(run.stdout, "");
    assert(run.stderr.includes("WebKitGTK 4.1 is not installed"));
    assert(run.stderr.includes("sudo apt install libwebkit2gtk-4.1-0"));
    assert(run.stderr.includes("sudo dnf install webkit2gtk4.1"));
    assert(run.stderr.includes("vaults and boards are not changed"));
    assert(run.dialogs.startsWith("zenity: --error"));
    assert(run.dialogs.includes("sudo apt install libwebkit2gtk-4.1-0"));
  },
});

Deno.test({
  name: "a missing GTK, a too old system and any other missing library each get their own words",
  ignore: NOT_ON_WINDOWS,
  fn: async () => {
    const script = archiveLauncherScript();
    const gtk = await runLibraryCheck(script, "\tlibgtk-3.so.0 => not found", [], false);
    assertEquals(gtk.code, 1);
    assert(gtk.stderr.includes("sudo apt install libgtk-3-0"));
    assert(gtk.stderr.includes("sudo dnf install gtk3"));
    const oldLibc = "./notorious: /lib/libc.so.6: version `GLIBC_2.34' not found (required by x)";
    const old = await runLibraryCheck(script, oldLibc, [], false);
    assertEquals(old.code, 1);
    assert(old.stderr.includes("too old"));
    assert(old.stderr.includes("Ubuntu 22.04"));
    assert(old.stderr.includes("Debian 12"));
    const oldCpp = await runLibraryCheck(
      script,
      "/lib/libstdc++.so.6: version `GLIBCXX_3.4.30' not found (required by x)",
      [],
      false,
    );
    assert(oldCpp.stderr.includes("too old"));
    const other = await runLibraryCheck(script, "\tlibfoo.so.1 => not found", [], false);
    assertEquals(other.code, 1);
    assert(other.stderr.includes("a library it needs is missing"));
  },
});

Deno.test({
  name:
    "the dialog is the first of zenity, kdialog and notify-send that exists, and none without a display",
  ignore: NOT_ON_WINDOWS,
  fn: async () => {
    const script = archiveLauncherScript();
    const missing = "\tlibwebkit2gtk-4.1.so.0 => not found";
    const both = await runLibraryCheck(script, missing, ["kdialog", "zenity"], true);
    const calls = both.dialogs.split("\n").filter((line) => /^[a-z-]+: /.test(line));
    assertEquals(calls.length, 1, "only one dialog program is called");
    assert(both.dialogs.startsWith("zenity:"));
    const kde = await runLibraryCheck(script, missing, ["kdialog", "notify-send"], true);
    assert(kde.dialogs.startsWith("kdialog: --title Notorious --error"));
    const notify = await runLibraryCheck(script, missing, ["notify-send"], true);
    assert(notify.dialogs.startsWith("notify-send: --urgency=critical Notorious"));
    const headless = await runLibraryCheck(script, missing, ["zenity"], false);
    assertEquals(headless.dialogs, "");
    assertEquals(headless.code, 1);
    // No dialog program at all still prints to the terminal and still refuses to start.
    const bare = await runLibraryCheck(script, missing, [], true);
    assertEquals(bare.code, 1);
    assert(bare.stderr.includes("libwebkit2gtk-4.1-0"));
  },
});

Deno.test({
  name: "all libraries found, or a system without ldd: the program starts, with its arguments",
  ignore: NOT_ON_WINDOWS,
  fn: async () => {
    for (const script of [archiveLauncherScript()]) {
      const found = await runLibraryCheck(script, "\tlibc.so.6 => /lib/libc.so.6 (0x1)", [], true);
      assertEquals([found.code, found.stdout.trim(), found.dialogs], [0, "started", ""]);
      const noLdd = await runLibraryCheck(script, null, ["zenity"], true);
      assertEquals([noLdd.code, noLdd.stdout.trim(), noLdd.dialogs], [0, "started", ""]);
    }
  },
});

Deno.test("every launcher carries the same library check, before it starts the program", () => {
  for (const script of [appRunScript(), debLauncherScript(), archiveLauncherScript()]) {
    assert(script.includes("sudo apt install libwebkit2gtk-4.1-0"));
    assert(script.includes("sudo dnf install webkit2gtk4.1"));
    assert(script.indexOf("ldd") < script.lastIndexOf("exec "));
    // Nothing the system says is ever put into a message or a command.
    assert(!script.includes('$notorious_missing" |'));
    assert(!/eval\s/.test(script));
  }
});
