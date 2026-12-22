/**
 * @module
 * Tests for `deno task dev`'s page watcher (#300): which changed files bundle the page again,
 * that a burst of changes bundles once and a change during a bundle bundles once more, never
 * two at a time, and that the task runs the app through it with the variable the app reads.
 * The app starts with the webview's profile folder in the app data folder, or not at all (#1200).
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PATH_ESCAPES, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { PAGE_WATCH_VARIABLE as APP_WATCH_VARIABLE } from "../../apps/desktop/window.ts";
import {
  DEV_APP_TASK,
  devAppEnvironment,
  GENERATED_FOLDER,
  isPageSource,
  PAGE_WATCH_VARIABLE,
  Rebundler,
  startApp,
} from "../dev.ts";
import { WEBVIEW_DATA_VARIABLE, type WebviewFolderFiles } from "../webviewDataFolder.ts";
import { isAbsolute } from "@std/path";

/**
 * Waits `milliseconds`.
 */
function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * A bundle the test finishes by hand, counting how many ran and how many ran at once.
 */
function manualBundle(): {
  run: () => Promise<boolean>;
  finish(success?: boolean): void;
  started(): number;
  most(): number;
} {
  let started = 0;
  let running = 0;
  let most = 0;
  const waiting: ((success: boolean) => void)[] = [];
  return {
    run: () => {
      started++;
      running++;
      most = Math.max(most, running);
      return new Promise<boolean>((resolve) => waiting.push(resolve)).finally(() => running--);
    },
    finish: (success = true) => waiting.shift()?.(success),
    started: () => started,
    most: () => most,
  };
}

Deno.test("isPageSource: scripts, style sheets and JSON under packages bundle again", () => {
  for (
    const path of [
      "/repo/packages/app/src/app.tsx",
      "/repo/packages/protocol/src/coreApi.ts",
      "/repo/packages/ui/src/kit/kit.css",
      "/repo/packages/ui/src/tokens.json",
      "C:/Source/Notorious/packages/app/src/bridge.ts",
      "x.ts",
    ]
  ) assertEquals(isPageSource(path), true, path);
});

Deno.test("isPageSource: tests, stories, dependencies, output and other files do not", () => {
  for (
    const path of [
      "/repo/packages/app/tests/bridge.test.ts",
      "/repo/packages/app/src/bridge.test.ts",
      "/repo/packages/canvas/src/scene.bench.ts",
      "/repo/packages/app/stories/screens.stories.tsx",
      "/repo/packages/ui/node_modules/react/index.json",
      "/repo/apps/desktop/ui/generated/page.css",
      "/repo/packages/app/README.md",
      "/repo/packages/app/src/app.tsx~",
      "/repo/packages/app/src/.app.tsx.swp",
      "/repo/.git/HEAD",
      "",
      "a".repeat(5_000) + ".ts",
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
      ...PATH_ESCAPES,
    ]
  ) assertEquals(isPageSource(path), false, path.slice(0, 60));
});

Deno.test("rebundler: a burst of changes bundles once, after they settle", async () => {
  const bundle = manualBundle();
  const rebundler = new Rebundler(bundle.run, 20);
  for (let index = 0; index < 10; index++) rebundler.changed();
  await wait(5);
  assertEquals(bundle.started(), 0, "nothing runs before the changes settle");
  await wait(40);
  assertEquals(bundle.started(), 1);
  bundle.finish();
  await rebundler.idle();
  assertEquals(bundle.started(), 1);
});

Deno.test("rebundler: changes during a bundle run one more, never two at once", async () => {
  const bundle = manualBundle();
  const rebundler = new Rebundler(bundle.run, 5);
  rebundler.changed();
  await wait(20);
  assertEquals(bundle.started(), 1);
  // Three changes while it runs: one more bundle follows, not three, and not alongside it.
  for (let index = 0; index < 3; index++) {
    rebundler.changed();
    await wait(15);
  }
  assertEquals(bundle.started(), 1);
  bundle.finish();
  await wait(5);
  assertEquals(bundle.started(), 2);
  bundle.finish();
  await rebundler.idle();
  assertEquals([bundle.started(), bundle.most()], [2, 1]);
});

Deno.test("rebundler: a failed or throwing bundle leaves it ready for the next change", async () => {
  let calls = 0;
  const rebundler = new Rebundler(() => {
    calls++;
    return calls === 1 ? Promise.reject(new Error("syntax error")) : Promise.resolve(false);
  }, 1);
  rebundler.changed();
  await wait(10);
  await rebundler.idle();
  rebundler.changed();
  await wait(10);
  await rebundler.idle();
  assertEquals(calls, 2);
});

Deno.test("rebundler: once stopped, no change starts a bundle", async () => {
  const bundle = manualBundle();
  const rebundler = new Rebundler(bundle.run, 1);
  rebundler.changed();
  await rebundler.stop();
  rebundler.changed();
  await wait(10);
  assertEquals(bundle.started(), 0);
});

Deno.test("deno task dev runs the app through the page watcher, which tells it to watch", async () => {
  const config = JSON.parse(await Deno.readTextFile(new URL("../../deno.json", import.meta.url)));
  assertEquals(
    config.tasks.dev,
    "deno run --allow-read --allow-run --allow-env=APPDATA,WEBVIEW2_USER_DATA_FOLDER --allow-write tools/dev.ts",
  );
  assertEquals(typeof config.tasks[DEV_APP_TASK], "string");
  // The task runs the app through the shared command, which adds --hmr (desktopApp.test.ts).
  assertEquals(
    config.tasks[DEV_APP_TASK],
    "deno run --allow-read --allow-run tools/desktopApp.ts dev",
  );
  assertEquals(PAGE_WATCH_VARIABLE, APP_WATCH_VARIABLE);
});

Deno.test("deno task dev tells the app the folder it bundles into, by its absolute path", () => {
  assert(isAbsolute(GENERATED_FOLDER));
  assert(GENERATED_FOLDER.replaceAll("\\", "/").endsWith("/apps/desktop/ui/generated/"));
});

/**
 * Files that make every folder and check file, or fail to make the folder.
 */
function fakeFiles(failure?: Error): WebviewFolderFiles {
  return {
    makeFolder: () => failure === undefined ? Promise.resolve() : Promise.reject(failure),
    makeCheckFile: (folder) => Promise.resolve(`${folder}\\.write-check`),
    remove: () => Promise.resolve(),
  };
}

/**
 * One start of a task the runner below was asked for.
 */
interface TaskRun {
  readonly name: string;
  readonly env: Record<string, string>;
}

/**
 * A task runner that records what it was asked to run.
 */
function recordingRunner(answer = true): {
  run: (name: string, env: Record<string, string>) => Promise<boolean>;
  runs: TaskRun[];
} {
  const runs: TaskRun[] = [];
  return { runs, run: (name, env) => (runs.push({ name, env }), Promise.resolve(answer)) };
}

/**
 * The only run recorded, failing the test when there is not exactly one.
 */
function onlyRun(runs: readonly TaskRun[]): TaskRun {
  assertEquals(runs.length, 1);
  return present(runs[0], "run");
}

Deno.test("startApp: on Windows the app starts with the webview's profile in the app data folder", async () => {
  const runner = recordingRunner();
  const ran = await startApp(runner.run, {
    env: (name) => name === "APPDATA" ? "C:\\Users\\a\\AppData\\Roaming" : undefined,
    platform: "windows",
    files: fakeFiles(),
  });
  assertEquals(ran, true);
  const run = onlyRun(runner.runs);
  assertEquals(run.name, DEV_APP_TASK);
  assertEquals(
    run.env[WEBVIEW_DATA_VARIABLE],
    "C:\\Users\\a\\AppData\\Roaming\\Notorious\\webview",
  );
  assertEquals(run.env[PAGE_WATCH_VARIABLE], GENERATED_FOLDER);
});

Deno.test("startApp: an app that fails is answered as a failure", async () => {
  const runner = recordingRunner(false);
  const ran = await startApp(runner.run, {
    env: (name) => name === "APPDATA" ? "C:\\AppData" : undefined,
    platform: "windows",
    files: fakeFiles(),
  });
  assertEquals(ran, false);
  onlyRun(runner.runs);
});

Deno.test("startApp: an app data folder that cannot be written stops before the app starts, and says why", async () => {
  const runner = recordingRunner();
  const said: string[] = [];
  const ran = await startApp(runner.run, {
    env: (name) => name === "APPDATA" ? "C:\\Locked" : undefined,
    platform: "windows",
    files: fakeFiles(new Deno.errors.PermissionDenied("Access is denied. (os error 5)")),
    report: (line) => said.push(line),
  });
  assertEquals(ran, false);
  assertEquals(runner.runs, []);
  assertEquals(said.length, 1);
  assertStringIncludes(present(said[0], "line"), "C:\\Locked\\Notorious\\webview");
});

Deno.test("startApp: with no APPDATA the app is not started rather than given no folder", async () => {
  const runner = recordingRunner();
  const said: string[] = [];
  const ran = await startApp(runner.run, {
    env: () => undefined,
    platform: "windows",
    files: fakeFiles(),
    report: (line) => said.push(line),
  });
  assertEquals(ran, false);
  assertEquals(runner.runs, []);
  assertStringIncludes(present(said[0], "line"), "APPDATA");
});

Deno.test("startApp: off Windows the app starts without the WebView2 variable", async () => {
  const runner = recordingRunner();
  await startApp(runner.run, { env: () => "/home/a", platform: "linux", files: fakeFiles() });
  assertEquals(Object.hasOwn(onlyRun(runner.runs).env, WEBVIEW_DATA_VARIABLE), false);
});

Deno.test("devAppEnvironment: holds the page folder and, when given, the webview folder", () => {
  assertEquals(devAppEnvironment(null), { [PAGE_WATCH_VARIABLE]: GENERATED_FOLDER });
  assertEquals(devAppEnvironment("C:\\w"), {
    [PAGE_WATCH_VARIABLE]: GENERATED_FOLDER,
    [WEBVIEW_DATA_VARIABLE]: "C:\\w",
  });
});

Deno.test("deno task dev starts the app through startApp, so the webview variable is never left out", async () => {
  const source = await Deno.readTextFile(new URL("../dev.ts", import.meta.url));
  assert(source.includes("await startApp(denoTask)"));
  assertEquals(source.match(/denoTask\(DEV_APP_TASK/g), null);
});
