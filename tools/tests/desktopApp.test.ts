/**
 * @module
 * Tests for the one command that runs and builds the app (#1204). `deno desktop` compiles the
 * app into a bundle, with or without `--hmr`, and finds a worker module only when the command
 * names it with `--include`. These tests hold the shared list to every thread the app starts,
 * hold every task, the VS Code launch configuration and the Desktop workflow to the shared
 * command, and read the script's arguments with ordinary, boundary and hostile input.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  GIO_LIBRARIES,
  KEYCHAIN_LIBRARIES,
  MAC_LINK_LIBRARIES,
  SECRET_TOOL,
  WIN32_FFI_FLAG,
} from "@notorious/shell";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import {
  EMBED_PREVIEW_WORKER_URL,
  EXPORT_THREAD,
  HISTORY_THREAD,
  LINK_PREVIEW_WORKER_URL,
  MODEL_WORKER_URL,
  THREAD_SPECIFICATIONS,
  UPDATE_WORKER_URL,
} from "@notorious/core";
import { SYNC_WORKER_URL } from "@notorious/sync";
import { STREAM_WORKER_URL } from "@notorious/ai-providers/host";
import { COMPACTION_WORKER_URL } from "@notorious/vault";
import { STORAGE_PROBE_WORKER_URL } from "../../apps/desktop/storageProbeThread.ts";
import { CORE_WORKER_URL } from "../../apps/desktop/coreWorkerUrl.ts";
import { BOARD_WORKER_URL } from "../../apps/desktop/plugins/boardWorkerUrl.ts";
import { APP_WORKER_ENTRIES } from "../../apps/desktop/workers/workerUrls.ts";
import { CHECKER_WORKER_URL } from "@notorious/mcp-code-mode";
import { DIALOG_THREAD } from "../../apps/desktop/dialogThread.ts";
import { CREDENTIAL_THREAD } from "../../apps/desktop/credentialThread.ts";
import { RATES_THREAD } from "../../apps/desktop/ratesThread.ts";
import {
  PAGE_BUNDLE_URL,
  PAGE_SECOND_URL,
  PAGE_STYLES_URL,
} from "../../apps/desktop/ui/appPage.ts";
import {
  BUILD_ICONS,
  BUILD_OUTPUT,
  BUILD_TARGETS,
  crossTarget,
  DESKTOP_ENTRY,
  DESKTOP_INCLUDES,
  DESKTOP_MODES,
  DESKTOP_PLATFORMS,
  desktopArguments,
  desktopPermissions,
  hostPlatform,
  LINUX_FFI_LIBRARIES,
  LINUX_RUN_PROGRAMS,
  MACOS_ARCHITECTURES,
  MACOS_FFI_LIBRARIES,
  MACOS_TARGETS,
  missingFiles,
  readDesktopRequest,
  WINDOWS_FFI_LIBRARIES,
} from "../desktopApp.ts";

const ROOT = new URL("../../", import.meta.url);

/**
 * Every worker module: the core worker, the app's board worker composed with the plugin packages
 * (ADR-0364), the threads started with the core, and the export,
 * history, dialog, credential, rates, model, link preview, update and sync workers started one at
 * a time, and Code Mode's checker worker (ADR-0413). The
 * model, link preview and update workers were in no list before #1204, which is how the workflow
 * lost them.
 */
const WORKERS = [
  CORE_WORKER_URL,
  STORAGE_PROBE_WORKER_URL,
  BOARD_WORKER_URL,
  ...Object.values(APP_WORKER_ENTRIES),
  MODEL_WORKER_URL,
  STREAM_WORKER_URL,
  EMBED_PREVIEW_WORKER_URL,
  LINK_PREVIEW_WORKER_URL,
  UPDATE_WORKER_URL,
  CHECKER_WORKER_URL,
  SYNC_WORKER_URL,
  COMPACTION_WORKER_URL,
  ...[
    ...THREAD_SPECIFICATIONS,
    EXPORT_THREAD,
    HISTORY_THREAD,
    DIALOG_THREAD,
    CREDENTIAL_THREAD,
    RATES_THREAD,
  ].map((specification) => specification.module),
];

/**
 * Every file a build must carry, found from the code that loads it: the workers, the page's two
 * scripts and its style sheet (ADR-0167), the changelog What's new reads, the license and the
 * third-party notices Settings, About shows (#1201), the tray's icon, each window's icon (#1224)
 * and the font folder with the CJK slices and block faces inside it (ADR-0261, ADR-0263).
 */
const SHIPPED = [
  ...WORKERS,
  PAGE_BUNDLE_URL,
  PAGE_SECOND_URL,
  PAGE_STYLES_URL,
  new URL("CHANGELOG.md", ROOT),
  new URL("LICENSE", ROOT),
  new URL("THIRD_PARTY_NOTICES.md", ROOT),
  new URL("packages/ui/brand/png/favicon-32.png", ROOT),
  new URL("apps/desktop/icons/notorious.ico", ROOT),
  new URL("packages/ui/fonts", ROOT),
];

/**
 * The paths among `modules` a command leaves out, relative to `root`.
 */
function missingIncludes(args: readonly string[], modules: readonly URL[], root: URL): string[] {
  const included = new Set<string>();
  args.forEach((arg, index) => {
    if (arg === "--include") {
      const next = args[index + 1];
      if (next !== undefined) included.add(next.replaceAll("\\", "/"));
    } else if (arg.startsWith("--include=")) {
      included.add(arg.slice("--include=".length).replaceAll("\\", "/"));
    }
  });
  return modules
    .map((module) => module.href.slice(root.href.length))
    .filter((path) => !included.has(path));
}

/**
 * Every mode on every platform, with the arguments the script gives `deno desktop`.
 */
function everyCommand(): Array<[string, string[]]> {
  return DESKTOP_MODES.flatMap((mode) =>
    DESKTOP_PLATFORMS.map((platform): [string, string[]] => [
      `${mode} ${platform}`,
      desktopArguments(mode, platform),
    ])
  );
}

/**
 * A task's command from deno.json, split into words.
 */
async function task(name: string): Promise<string[]> {
  const config = JSON.parse(await Deno.readTextFile(new URL("deno.json", ROOT)));
  const command: unknown = config.tasks?.[name];
  if (typeof command !== "string") {
    throw new NotFoundError({ message: `deno.json has no task named ${name}` });
  }
  return command.split(/\s+/);
}

/**
 * The words after `tools/desktopApp.ts` in a task, up to the next `&&`, or null when the task
 * does not run it.
 */
function scriptArguments(words: readonly string[]): string[] | null {
  const index = words.indexOf("tools/desktopApp.ts");
  if (index === -1) return null;
  const rest = words.slice(index + 1);
  const end = rest.indexOf("&&");
  return end === -1 ? rest : rest.slice(0, end);
}

Deno.test("every worker module lies under the repository root", () => {
  for (const module of WORKERS) assertEquals(module.href.startsWith(ROOT.href), true);
});

Deno.test("the shared list includes exactly what the app carries, no more and no less", () => {
  const shipped = SHIPPED.map((url) => url.href.slice(ROOT.href.length)).sort();
  assertEquals([...DESKTOP_INCLUDES].sort(), shipped);
  assertEquals(new Set(DESKTOP_INCLUDES).size, DESKTOP_INCLUDES.length);
});

Deno.test("every mode on every platform includes every worker module and the fonts", () => {
  for (const [name, args] of everyCommand()) {
    assertEquals(missingIncludes(args, SHIPPED, ROOT), [], name);
    assertEquals(args.at(-1), DESKTOP_ENTRY, name);
  }
});

Deno.test("each platform's libraries or program are the ones the shell loads, and no other", () => {
  assertEquals(`--allow-ffi=${WINDOWS_FFI_LIBRARIES.join(",")}`, WIN32_FFI_FLAG);
  // macOS: the Keychain's three and the one Core Services needs to open a link (ADR-0676).
  assertEquals([...MACOS_FFI_LIBRARIES], [
    ...Object.values(KEYCHAIN_LIBRARIES),
    MAC_LINK_LIBRARIES.coreServices,
  ]);
  for (const path of Object.values(MAC_LINK_LIBRARIES)) assert(MACOS_FFI_LIBRARIES.includes(path));
  // Linux: GIO in each place a distribution keeps it, and nothing else.
  assertEquals([...LINUX_FFI_LIBRARIES], [...GIO_LIBRARIES]);
  assertEquals([...LINUX_RUN_PROGRAMS], [SECRET_TOOL]);
  assertEquals(desktopPermissions("macos").filter((flag) => flag.startsWith("--allow-ffi")), [
    `--allow-ffi=${MACOS_FFI_LIBRARIES.join(",")}`,
  ]);
  assertEquals(desktopPermissions("linux").filter((flag) => flag.startsWith("--allow-ffi")), [
    `--allow-ffi=${GIO_LIBRARIES.join(",")}`,
  ]);
  // Every path is a full path to a file, never a bare name or a folder, which Deno reads against
  // the working folder or as a whole tree.
  for (const path of [...MACOS_FFI_LIBRARIES, ...LINUX_FFI_LIBRARIES]) {
    assert(path.startsWith("/") && !path.endsWith("/") && !path.includes(","), path);
  }
  // The host holds `--allow-run` whole, since the folder the app is installed in is unknown when it
  // is built (ADR-0490); each thread it starts is handed one program or none, never this.
  for (const platform of DESKTOP_PLATFORMS) {
    assertEquals(
      desktopPermissions(platform).filter((flag) => flag.startsWith("--allow-run")),
      ["--allow-run"],
      platform,
    );
  }
});

Deno.test("every command grants the same network, and each platform only its own libraries or program", () => {
  for (const [name, args] of everyCommand()) {
    const windows = name.endsWith("windows");
    const macos = name.endsWith("macos");
    assertEquals(
      args.filter((arg) => arg.startsWith("--allow-ffi")),
      windows
        ? [WIN32_FFI_FLAG]
        : macos
        ? [`--allow-ffi=${MACOS_FFI_LIBRARIES.join(",")}`]
        : [`--allow-ffi=${LINUX_FFI_LIBRARIES.join(",")}`],
      name,
    );
    // The host may run a program so that it can hand the core the one executable it was started
    // from for Code Mode's child processes (ADR-0490); the core and its threads are narrowed.
    assertEquals(args.filter((arg) => arg.startsWith("--allow-run")), ["--allow-run"], name);
    // Any host, for the models a person adds (ADR-0213); never the 127.0.0.1 the workflow drifted to.
    assertEquals(args.filter((arg) => arg.startsWith("--allow-net")), ["--allow-net"], name);
    // Of the system, the host name alone (ADR-0532): the `ai` package reads it when it loads, in the
    // chat's stream worker only, which is handed `sys: ["hostname"]` and nothing else.
    assertEquals(
      args.filter((arg) => arg.startsWith("--allow-sys")),
      ["--allow-sys=hostname"],
      name,
    );
    for (const flag of ["--allow-read", "--allow-write", "--allow-env"]) {
      assertEquals(args.includes(flag), true, `${name} lacks ${flag}`);
    }
    assertEquals(args.includes("-A") || args.includes("--allow-all"), false, name);
  }
});

Deno.test("a build takes its platform's icon and output, and a run reloads with --hmr", () => {
  for (const platform of DESKTOP_PLATFORMS) {
    const build = desktopArguments("build", platform);
    const icon = BUILD_ICONS[platform];
    assertEquals(build.includes("--hmr"), false);
    assertEquals(build.slice(build.indexOf("--output"), build.indexOf("--output") + 2), [
      "--output",
      BUILD_OUTPUT,
    ]);
    assertEquals(build.includes("--icon"), icon !== null, platform);
    if (icon !== null) assertEquals(build[build.indexOf("--icon") + 1], icon);
    const dev = desktopArguments("dev", platform);
    assertEquals(dev[0], "--hmr");
    assertEquals(dev.includes("--output") || dev.includes("--icon"), false, platform);
  }
});

Deno.test("each icon a build names is in the repository", async () => {
  const icons = Object.values(BUILD_ICONS).filter((icon) => icon !== null);
  assertEquals(await missingFiles(ROOT, icons), []);
});

Deno.test("dev:app, build:windows, build:linux and build:desktop all run the shared script", async () => {
  assertEquals(scriptArguments(await task("dev:app")), ["dev"]);
  assertEquals(scriptArguments(await task("build:windows")), ["build", "windows"]);
  assertEquals(scriptArguments(await task("build:linux")), ["build", "linux"]);
  assertEquals(scriptArguments(await task("build:desktop")), ["build"]);
  for (const name of ["dev:app", "build:windows", "build:linux", "build:desktop"]) {
    const words = await task(name);
    // The task spells out no deno desktop command of its own to drift.
    assertEquals(words.includes("desktop"), false, name);
    assertEquals(words.includes("--include"), false, name);
  }
  assertEquals((await task("build:windows")).slice(0, 4), ["deno", "task", "bundle", "&&"]);
  assertEquals((await task("build:desktop")).slice(0, 4), ["deno", "task", "bundle", "&&"]);
  assertEquals((await task("build:linux")).slice(0, 4), ["deno", "task", "bundle", "&&"]);
});

Deno.test("deno task build:linux builds from a clean folder, then packs the archive", async () => {
  // A Windows build left in dist/notorious would otherwise be refused by the packer (#1578).
  const steps = (await task("build:linux")).join(" ").split("&&").map((step) => step.trim());
  assertEquals(steps.length, 4);
  assertEquals(steps[1], `rm -rf ${BUILD_OUTPUT}`);
  assert(steps[2]?.endsWith("tools/desktopApp.ts build linux"));
  assertEquals(steps[3], "deno run --allow-read --allow-write=dist tools/packageLinux.ts");
});

Deno.test("a build for another platform names its target, and a build or run on its own computer none", () => {
  assertEquals(crossTarget("linux", "windows"), { ok: true, target: "x86_64-unknown-linux-gnu" });
  assertEquals(crossTarget("windows", "linux"), { ok: true, target: "x86_64-pc-windows-msvc" });
  for (const platform of DESKTOP_PLATFORMS) {
    assertEquals(crossTarget(platform, platform), { ok: true, target: null }, platform);
  }
  // A macOS build is cross-built like the rest (ADR-0651); an unknown computer cross-builds too.
  assertEquals(crossTarget("macos", "windows"), { ok: true, target: "aarch64-apple-darwin" });
  assertEquals(crossTarget("macos", null), { ok: true, target: BUILD_TARGETS.macos });
  assertEquals(crossTarget("linux", null), { ok: true, target: BUILD_TARGETS.linux });
  const cross = desktopArguments("build", "linux", "x86_64-unknown-linux-gnu");
  const at = cross.indexOf("--target");
  assertEquals(cross.slice(at, at + 4), [
    "--target",
    "x86_64-unknown-linux-gnu",
    "--output",
    BUILD_OUTPUT,
  ]);
  assertEquals(cross.at(-1), DESKTOP_ENTRY);
  assertEquals(missingIncludes(cross, SHIPPED, ROOT), []);
  // Without a target, and on every run, no --target is given.
  assertEquals(desktopArguments("build", "linux").includes("--target"), false);
  assertEquals(
    desktopArguments("dev", "linux", "x86_64-unknown-linux-gnu").includes("--target"),
    false,
  );
});

Deno.test("deno task build:windows puts the license and the notices beside the app", async () => {
  // The download is the folder the build writes, so both files are copied into it after the
  // build, as AGPL-3.0 and the packages' licenses ask of every copy (#1201).
  const steps = (await task("build:windows")).join(" ").split("&&").map((step) => step.trim());
  assertEquals(steps.at(-1), `cp LICENSE THIRD_PARTY_NOTICES.md ${BUILD_OUTPUT}`);
  assert(
    steps.at(-2)?.endsWith("tools/desktopApp.ts build windows"),
    "the copy comes after the build",
  );
});

Deno.test("deno task package:windows builds through build:windows, so the zip holds the shared list", async () => {
  const source = await Deno.readTextFile(new URL("tools/packageWindows.ts", ROOT));
  assert(source.includes(`args: ["task", "build:windows"]`));
  assertEquals((await task("package:windows")).includes("desktop"), false);
});

Deno.test("the VS Code launch configuration is the shared dev command on Windows, waiting for a debugger", async () => {
  const launch = JSON.parse(await Deno.readTextFile(new URL(".vscode/launch.json", ROOT)));
  const run = launch.configurations.find((configuration: { name: string }) =>
    configuration.name === "Notorious: run the app"
  );
  const args: string[] = run.runtimeArgs;
  assertEquals(args.filter((arg) => arg !== "--inspect-wait"), [
    "desktop",
    ...desktopArguments("dev", "windows"),
  ]);
});

Deno.test("the Desktop workflow builds every platform through the tasks, never its own command", async () => {
  const workflow = await Deno.readTextFile(new URL(".github/workflows/desktop.yml", ROOT));
  const commands = workflow.split("\n").map((line) => line.trim()).filter((line) =>
    !line.startsWith("#")
  );
  assertEquals(commands.some((line) => /\bdeno\s+desktop\b/.test(line)), false);
  assertEquals(commands.some((line) => line.includes("--include")), false);
  // Windows packs the download through package:windows, which runs build:windows.
  assertEquals(commands.includes("deno task package:windows"), true);
  assertEquals(commands.includes("deno task build:desktop"), true);
  // Linux builds and packs its download through build:linux (#1578).
  assertEquals(commands.includes("deno task build:linux"), true);
});

Deno.test("hostPlatform names the three platforms and nothing else", () => {
  assertEquals(hostPlatform("windows"), "windows");
  assertEquals(hostPlatform("darwin"), "macos");
  assertEquals(hostPlatform("linux"), "linux");
  for (const os of ["macos", "Windows", "freebsd", "android", "", ...PROTOTYPE_WORDS]) {
    assertEquals(hostPlatform(os), null, os);
  }
});

Deno.test("readDesktopRequest: a mode, then a platform or this computer's", () => {
  assertEquals(readDesktopRequest(["dev"], "windows"), {
    ok: true,
    mode: "dev",
    platform: "windows",
  });
  assertEquals(readDesktopRequest(["build"], "darwin"), {
    ok: true,
    mode: "build",
    platform: "macos",
  });
  assertEquals(readDesktopRequest(["build", "linux"], "windows"), {
    ok: true,
    mode: "build",
    platform: "linux",
  });
});

Deno.test("readDesktopRequest refuses missing, extra, mistyped and hostile arguments", () => {
  const refused = [
    [],
    ["build", "windows", "extra"],
    ["biuld"],
    ["Build"],
    ["build", "Windows"],
    ["build", "darwin"],
    ["build", "win"],
    ["--hmr"],
    ...PROTOTYPE_WORDS.map((word) => [word]),
    ...PROTOTYPE_WORDS.map((word) => ["build", word]),
    ...TEXT_EDGES.map((text) => [text]),
    ...TEXT_EDGES.map((text) => ["dev", text]),
    ...PATH_ESCAPES.map((path) => ["build", path]),
  ];
  for (const args of refused) {
    const request = readDesktopRequest(args, "windows");
    assertEquals(request.ok, false, JSON.stringify(args).slice(0, 80));
    if (!request.ok) assert(request.refusal.length > 0 && request.refusal.length < 200);
  }
});

Deno.test("readDesktopRequest refuses a computer the app is not built for unless a platform is named", () => {
  const request = readDesktopRequest(["dev"], "freebsd");
  assertEquals(request.ok, false);
  if (!request.ok) assert(request.refusal.includes("freebsd"));
  assertEquals(readDesktopRequest(["dev", "linux"], "freebsd").ok, true);
  assertEquals(readDesktopRequest(["dev"], "__proto__").ok, false);
});

Deno.test("missingFiles names each path absent under the root, in order", async () => {
  assertEquals(await missingFiles(ROOT, ["deno.json", "tools/desktopApp.ts"]), []);
  assertEquals(await missingFiles(ROOT, ["deno.json", "no/such/file.ts", "nor/this"]), [
    "no/such/file.ts",
    "nor/this",
  ]);
  assertEquals(await missingFiles(ROOT, []), []);
  // A folder counts as present, as the font folder must.
  assertEquals(await missingFiles(ROOT, ["packages/ui/fonts", "tools"]), []);
});

Deno.test("missingFiles refuses a name with a null character instead of calling it missing", async () => {
  await assertRejects(() => missingFiles(ROOT, ["deno.json", "a\u0000b"]), ArgumentError);
});

Deno.test("missingIncludes: ordinary, boundary and hostile commands", () => {
  const root = new URL("file:///repo/");
  const modules = [new URL("file:///repo/a/worker.ts"), new URL("file:///repo/b/worker.ts")];
  assertEquals(
    missingIncludes(["--include", "a/worker.ts", "--include=b/worker.ts"], modules, root),
    [],
  );
  assertEquals(missingIncludes([], modules, root), ["a/worker.ts", "b/worker.ts"]);
  // A trailing --include with no value names nothing.
  assertEquals(missingIncludes(["--include"], modules, root), ["a/worker.ts", "b/worker.ts"]);
  // The module given as the entry point, not as an include, does not count.
  assertEquals(missingIncludes(["a/worker.ts", "--include", "b/worker.ts"], modules, root), [
    "a/worker.ts",
  ]);
  assertEquals(
    missingIncludes(["--include", "a\\worker.ts", "--include", "b\\worker.ts"], modules, root),
    [],
  );
  // A path that only resembles the module, or escapes the root, does not count.
  assertEquals(
    missingIncludes(
      ["--include", "a/worker.ts.bak", "--include", "../repo/b/worker.ts"],
      modules,
      root,
    ),
    ["a/worker.ts", "b/worker.ts"],
  );
  assertEquals(
    missingIncludes(["--include", "__proto__", "--include=constructor"], modules, root),
    ["a/worker.ts", "b/worker.ts"],
  );
});

Deno.test("the model worker that will load the AI SDK adapter is in the include list, so its npm graph is carried (ADR-0530)", async () => {
  // `--include` of a worker module embeds its whole module graph, the npm packages it imports
  // among them; the model worker reaches the SDK through `@notorious/ai-providers`, never a file
  // of its own, so no new include is needed when the adapter is wired in (the spike built a
  // program with `deno compile` and `deno desktop` and ran its worker with the SDK inside).
  assertEquals(DESKTOP_INCLUDES.includes("packages/core/src/modelWorker.ts"), true);
  const manifest = JSON.parse(await Deno.readTextFile(new URL("deno.json", ROOT)));
  const imports: Record<string, string> = manifest.imports;
  assertEquals(
    imports["@ai-sdk/openai-compatible"]?.startsWith("npm:@ai-sdk/openai-compatible@"),
    true,
  );
  assertEquals(imports["@ai-sdk/anthropic/internal"]?.endsWith("/internal"), true);
  // The `ai` package is pinned beside the provider packages. Its entry reads the host name when it
  // loads, which the host's `--allow-sys=hostname` and the stream worker's one scoped entry allow
  // (ADR-0532).
  assertEquals(imports["ai"]?.startsWith("npm:ai@"), true);
});

Deno.test("a macOS build names its architecture's target on every computer, an Intel one included", () => {
  assertEquals(crossTarget("macos", "macos", "arm64"), {
    ok: true,
    target: "aarch64-apple-darwin",
  });
  assertEquals(crossTarget("macos", "macos", "x64"), { ok: true, target: "x86_64-apple-darwin" });
  assertEquals(crossTarget("macos", "windows", "x64"), { ok: true, target: "x86_64-apple-darwin" });
  assertEquals(crossTarget("macos", "linux", "arm64"), {
    ok: true,
    target: "aarch64-apple-darwin",
  });
  assertEquals(Object.keys(MACOS_TARGETS), [...MACOS_ARCHITECTURES]);
  // Only a macOS build has architectures.
  for (const platform of ["windows", "linux"] as const) {
    assertEquals(crossTarget(platform, "windows", "arm64").ok, false, platform);
  }
});

Deno.test("a macOS build made off a Mac carries no icon, since only a Mac can turn the png into an icns", () => {
  const onMac = desktopArguments("build", "macos", "aarch64-apple-darwin", "macos");
  assertEquals(onMac[onMac.indexOf("--icon") + 1], BUILD_ICONS.macos);
  for (const host of ["windows", "linux", null] as const) {
    const off = desktopArguments("build", "macos", "aarch64-apple-darwin", host);
    assertEquals(off.includes("--icon"), false, String(host));
    assertEquals(missingIncludes(off, SHIPPED, ROOT), []);
  }
  // The other platforms keep theirs wherever they are built.
  assertEquals(desktopArguments("build", "windows", null, "linux").includes("--icon"), true);
});

Deno.test("readDesktopRequest: a macOS build may name arm64 or x64, nothing else does", () => {
  for (const architecture of MACOS_ARCHITECTURES) {
    assertEquals(readDesktopRequest(["build", "macos", architecture], "windows"), {
      ok: true,
      mode: "build",
      platform: "macos",
      architecture,
    });
  }
  // An architecture the build does not know, on a platform that has none, in a run, or a fourth word.
  const refused = [
    ["build", "macos", "arm"],
    ["build", "macos", "ARM64"],
    ["build", "macos", "x86_64"],
    ["build", "macos", ""],
    ["build", "windows", "x64"],
    ["build", "linux", "arm64"],
    ["dev", "macos", "arm64"],
    ["build", "macos", "arm64", "x64"],
    ...PROTOTYPE_WORDS.map((word) => ["build", "macos", word]),
    ...PATH_ESCAPES.map((path) => ["build", "macos", path]),
    ...TEXT_EDGES.map((text) => ["build", "macos", text]),
  ];
  // Each is refused with a reason, whichever computer asks.
  for (const args of refused) {
    assertEquals(readDesktopRequest(args, "windows").ok, false, JSON.stringify(args).slice(0, 80));
  }
});

Deno.test("deno task build:mac builds from a clean bundle and names an architecture after it", async () => {
  const steps = (await task("build:mac")).join(" ").split("&&").map((step) => step.trim());
  assertEquals(steps.length, 3);
  assertEquals(steps[0], "deno task bundle");
  assertEquals(steps[1], "rm -rf dist/notorious.app");
  assert(steps[2]?.endsWith("tools/desktopApp.ts build macos"));
  assertEquals((await task("build:mac")).includes("desktop"), false);
});
