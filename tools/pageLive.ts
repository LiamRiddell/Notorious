/**
 * @module
 * `deno task page:dev`: the app in a browser tab that updates itself while it is edited
 * (docs/architecture/desktop-shell.md, Debugging and development; docs/architecture/dev-feedback.md,
 * Live updates). It keeps `deno bundle --watch` running for the page's two scripts and a style
 * watcher for the Tailwind sheet, writes the build status and the ready marker beside the bundle
 * as each build ends, and runs `tools/pageDev.ts`, which pushes each change to every open tab.
 * A build that fails is shown in the page and the last good page keeps running; a watcher that
 * exits is started again.
 *
 * ```mermaid
 * flowchart LR
 *   Edit[Save a file] --> First[bundle --watch: page.js]
 *   Edit --> Second[bundle --watch: page.second.js]
 *   Edit --> Styles[style watcher: page.css]
 *   First --> Status[page.status.json, page.ready]
 *   Second --> Status
 *   Styles --> Status
 *   Status --> Server[pageDev.ts]
 *   Server -->|server-sent events| Tabs[Open tabs]
 * ```
 */
import { dirname, fromFileUrl, join } from "@std/path";
import { loggedFallback } from "@notorious/validation/errorReports";
import { stopOnSignals } from "../apps/desktop/stopSignals.ts";
import {
  BUNDLE_PATH,
  ENTRY,
  firstBundleImportMap,
  onDisk,
  READY_PATH,
  SECOND_BUNDLE_PATH,
  SHARED_PACKAGE,
  SHARED_SCREEN_PACKAGES,
  wrapSecondScript,
} from "./bundlePage.ts";
import { HotAnnouncer } from "./devLive/hotAnnouncer.ts";
import { hotApplyEnabled } from "./devLive/hotPlugin.ts";
import { HOT_PATH, patchEntry, refreshBaselines, writeHotEntry } from "./devLive/hotPatch.ts";
import { BuildOutput, type BuildReading, combineReadings } from "./devLive/buildOutput.ts";
import { STATUS_PATH, writeBuildStatus } from "./devLive/status.ts";
import { defaultStore } from "./devFeedback/cli.ts";
import { feedbackIsOff } from "./devFeedback/ensure.ts";
import { FEEDBACK_SWITCH_VARIABLE } from "./devFeedback/marker.ts";
import { runAgentLoop } from "./devLoop/agent.ts";
import { claudeIsReady } from "./devLoop/preflight.ts";
import {
  type IncrementalBuild,
  startFirstBuild,
  startSecondBuild,
  stopBuilds,
} from "./devLive/incrementalBuild.ts";
import { printLine } from "./terminal.ts";

const ROOT = fromFileUrl(new URL("../", import.meta.url));
const SECOND_ENTRY = fromFileUrl(
  new URL("../apps/desktop/plugins/secondScript.ts", import.meta.url),
);
const RAW_SECOND = `${SECOND_BUNDLE_PATH}.raw`;
const IMPORT_MAP = `${BUNDLE_PATH}.map.json`;

/**
 * How long a failed watcher waits before it is started again.
 */
const RESTART_MS = 2_000;

/**
 * How long style file changes are collected before the style sheet is built once.
 */
const STYLE_SETTLE_MS = 120;

const readings = new Map<string, BuildReading>();
/**
 * What can be stopped when the process stops: a child process, a watcher or the agent loop.
 */
const children = new Set<{ kill(): void }>();
let stopping = false;
let lastKey = "";

/**
 * Records one build's reading and, when the combined state changed, writes the status file and,
 * on ok, the ready marker the development server reads the new page by.
 */
async function record(name: string, reading: BuildReading): Promise<void> {
  readings.set(name, reading);
  const combined = combineReadings([...readings.values()]);
  const key = `${combined.state}:${combined.message}`;
  if (key === lastKey || readings.size < 3 && combined.state === "ok") return;
  lastKey = key;
  try {
    await writeBuildStatus(STATUS_PATH, combined);
    if (combined.state === "ok") await Deno.writeTextFile(READY_PATH, new Date().toISOString());
  } catch (error) {
    loggedFallback(error, undefined, "process");
  }
}

/**
 * Reads `stream` as lines and hands each to `onLine`.
 */
async function eachLine(
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void,
): Promise<void> {
  let rest = "";
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    rest += decoder.decode(chunk, { stream: true });
    const parts = rest.split("\n");
    rest = parts.pop() ?? "";
    parts.forEach(onLine);
  }
  if (rest !== "") onLine(rest);
}

/**
 * Keeps `deno bundle --watch` running with `args`, feeding its output to the build named `name`.
 * `onOk` runs when a build wrote its bundle, and may turn the reading into an error.
 */
async function keepBundling(
  name: string,
  args: readonly string[],
  onOk: () => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  // Each pass runs one watcher process until it exits, then starts it again after a pause.
  while (!stopping) {
    const child = new Deno.Command(Deno.execPath(), {
      args: ["bundle", "--watch", ...args],
      cwd: onDisk(new URL(`file:///${ROOT.replaceAll("\\", "/")}`)),
      env: { NO_COLOR: "1" },
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    children.add(child);
    const output = new BuildOutput();
    const handle = async (line: string) => {
      const reading = output.push(line);
      if (reading === null) return;
      if (reading.state !== "ok") return await record(name, reading);
      try {
        await onOk();
        await record(name, reading);
      } catch (error) {
        loggedFallback(error, undefined, "process");
        await record(name, { state: "error", message: "The bundle could not be finished." });
      }
    };
    let chain = Promise.resolve();
    const feed = (line: string) => {
      chain = chain.then(() => handle(line));
    };
    await Promise.all([eachLine(child.stdout, feed), eachLine(child.stderr, feed)]);
    await child.status;
    children.delete(child);
    await chain;
    if (stopping) return;
    await record(name, {
      state: "error",
      message: "The build watcher stopped and is starting again.",
    });
    await new Promise((done) => setTimeout(done, RESTART_MS));
  }
}

/**
 * The earlier build path: a `deno bundle --watch` for each script, each rebuilding the whole graph.
 */
function startDenoBundles(): void {
  // The first script takes the import map's stand-ins; the second is an IIFE that gets wrapped.
  void keepBundling("first", [
    "--platform",
    "browser",
    "--import-map",
    IMPORT_MAP,
    "--output",
    BUNDLE_PATH,
    onDisk(ENTRY),
  ]);
  void keepBundling("second", [
    "--platform",
    "browser",
    "--format",
    "iife",
    ...[SHARED_PACKAGE, ...SHARED_SCREEN_PACKAGES].flatMap((name) => ["--external", name]),
    "--output",
    RAW_SECOND,
    SECOND_ENTRY,
  ], async () => {
    await Deno.writeTextFile(
      SECOND_BUNDLE_PATH,
      wrapSecondScript(await Deno.readTextFile(RAW_SECOND)),
    );
  });
}

/**
 * The folders whose files change the page's scripts, watched for saves.
 */
const SCRIPT_FOLDERS = ["packages", "apps/desktop"];

/**
 * How long saves are collected before the scripts are rebuilt once.
 */
const SCRIPT_SETTLE_MS = 25;

/**
 * Whether a changed path can change the page's scripts: source files, outside generated output,
 * dependencies and version control.
 */
export function changesScripts(path: string): boolean {
  const plain = path.replaceAll("\\", "/");
  if (/\/(node_modules|generated|\.git|tests?)\//.test(plain)) return false;
  return /\.(ts|tsx|js|jsx|json|css)$/.test(plain);
}

/**
 * Keeps the two scripts built by esbuild's incremental contexts: one rebuild at a time, and a save
 * that arrives during a rebuild runs the next one right after it. A failure of the bundler itself
 * is logged and shown as an error in the page.
 */
async function keepBuilding(): Promise<void> {
  // Steps: start both contexts, build once, then rebuild after each settled burst of saves.
  const builds: [string, IncrementalBuild][] = [];
  // Host elements carry their source (data-nv-src) while the dev feedback tool is on.
  const anchors = !feedbackIsOff(Deno.env.get(FEEDBACK_SWITCH_VARIABLE));
  const starts = [["first", () => startFirstBuild(anchors)], ["second", startSecondBuild]] as const;
  for (const [name, start] of starts) {
    await record(name, { state: "building", message: "" });
    builds.push([name, await start()]);
  }
  let running = false;
  let again = true;
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    // Each pass rebuilds both scripts together; saves that came in meanwhile get another pass.
    while (again && !stopping) {
      again = false;
      await Promise.all(builds.map(([name]) => record(name, { state: "building", message: "" })));
      await Promise.all(builds.map(async ([name, build]) => {
        const began = performance.now();
        try {
          await record(name, await build.rebuild());
          if (Deno.env.get("NOTORIOUS_PAGE_TRACE") === "on") {
            printLine(
              `trace: ${name} script rebuilt in ${Math.round(performance.now() - began)} ms`,
            );
          }
        } catch (error) {
          loggedFallback(error, undefined, "process");
          await record(name, {
            state: "error",
            message: "The bundler stopped; save again to retry.",
          });
        }
      }));
    }
    running = false;
  };
  children.add({ kill: () => void stopBuilds() });
  await run();
  await watchScriptSaves(() => {
    again = true;
    void run();
  });
}

/**
 * Watches the script folders and calls `onBurst` once for each settled burst of saves, after
 * telling hot apply which files the burst saved (ADR-0641).
 */
async function watchScriptSaves(onBurst: () => void): Promise<void> {
  const watcher = Deno.watchFs(SCRIPT_FOLDERS.map((folder) => join(ROOT, folder)), {
    recursive: true,
  });
  children.add({ kill: () => watcher.close() });
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The scripts saved since the last settled burst, so a burst of one component file can be
  // swapped into the open page while the rebuild runs.
  const saved = new Set<string>();
  for await (const event of watcher) {
    if (event.kind === "access" || !event.paths.some(changesScripts)) continue;
    for (const path of event.paths.filter(changesScripts)) saved.add(path);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const burst = [...saved];
      saved.clear();
      void announceHot(burst);
      onBurst();
    }, SCRIPT_SETTLE_MS);
  }
}

/**
 * Writes the hot file for each settled burst of saves, one at a time and in order (ADR-0641).
 */
const hotAnnouncer = new HotAnnouncer({
  patch: (file, id) => patchEntry(ROOT, file, id),
  refresh: (files) => refreshBaselines(ROOT, files),
  write: (entry) => writeHotEntry(HOT_PATH, entry),
  trace: (entry, milliseconds) => {
    if (Deno.env.get("NOTORIOUS_PAGE_TRACE") === "on") {
      printLine(`trace: hot entry ${entry.covers ? "patch" : "refused"} in ${milliseconds} ms`);
    }
  },
});

/**
 * Announces one settled burst of saves to hot apply, unless it is turned off.
 */
function announceHot(burst: readonly string[]): Promise<void> {
  return hotApplyEnabled() ? hotAnnouncer.announce(burst) : Promise.resolve();
}

/**
 * Builds the Tailwind sheet once, as `deno task bundle` does, and records the result.
 */
async function buildStyles(): Promise<void> {
  await record("styles", { state: "building", message: "" });
  const result = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", join(ROOT, "tools", "tailwindPage.ts")],
    cwd: ROOT,
    stdout: "null",
    stderr: "piped",
  }).output();
  const message = new TextDecoder().decode(result.stderr);
  await record(
    "styles",
    result.success
      ? { state: "ok", message: "" }
      : { state: "error", message: `The style sheet failed.\n${message}`.slice(0, 3_000) },
  );
}

/**
 * Rebuilds the style sheet after the source folders change, once per burst of changes.
 */
async function keepStyling(): Promise<void> {
  await buildStyles();
  const folders = ["packages/ui/src", "packages/app/src"].map((folder) => join(ROOT, folder));
  for await (const entry of Deno.readDir(join(ROOT, "packages"))) {
    if (entry.isDirectory && entry.name.startsWith("plugin-")) {
      folders.push(join(ROOT, "packages", entry.name, "src"));
    }
  }
  const watcher = Deno.watchFs(folders.filter(existing), { recursive: true });
  children.add({ kill: () => watcher.close() });
  let timer: ReturnType<typeof setTimeout> | undefined;
  for await (const event of watcher) {
    if (event.kind === "access") continue;
    clearTimeout(timer);
    timer = setTimeout(() => void buildStyles(), STYLE_SETTLE_MS);
  }
}

function existing(folder: string): boolean {
  try {
    return Deno.statSync(folder).isDirectory;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

/**
 * The permissions the page server runs with: the real core's own (read, write, environment and the
 * network, which each worker is then fenced inside), `git` and `deno` to run for the feedback panel's
 * Done and Revert (ADR-0619), and the host name alone of the system, which the chat's stream worker
 * is handed on because the `ai` package reads it when it loads (ADR-0532). A worker can hold no more
 * than its parent, so without the last one every chat turn on the development page failed to start
 * its worker. It is the same single reading the packaged app grants (`desktopPermissions`), nothing
 * wider, and no other program may be run.
 */
export const PAGE_SERVER_PERMISSIONS: readonly string[] = Object.freeze([
  "--allow-read",
  "--allow-write",
  "--allow-env",
  "--allow-net",
  "--allow-run=git,deno",
  "--allow-sys=hostname",
]);

/**
 * Starts the page server once the first build is in place, and answers its exit code.
 */
async function serve(): Promise<number> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ["run", ...PAGE_SERVER_PERMISSIONS, join(ROOT, "tools", "pageDev.ts")],
    cwd: ROOT,
    env: { NOTORIOUS_PAGE_LIVE: "on" },
    stdin: "null",
    stdout: "inherit",
    stderr: "inherit",
  }).spawn();
  children.add(child);
  return (await child.status).code;
}

if (import.meta.main) {
  await Deno.mkdir(dirname(BUNDLE_PATH), { recursive: true });
  await Deno.writeTextFile(IMPORT_MAP, firstBundleImportMap());
  // The feedback overlay's script, built once (ADR-0562).
  await new Deno.Command(Deno.execPath(), {
    args: ["task", "feedback:bundle"],
    cwd: ROOT,
    stdout: "null",
    stderr: "inherit",
  }).output();
  stopOnSignals(() => {
    stopping = true;
    for (const child of children) {
      try {
        child.kill();
      } catch (error) {
        loggedFallback(error, undefined, "process");
      }
    }
    return Promise.resolve();
  });
  printLine("Building the page the first time; it stays live after that.");
  // The agent: the owner's own Claude Code answers what is said in the panel. Turned off with
  // NOTORIOUS_DEV_AGENT=off, for an owner who runs their own session on the feedback tool.
  if (Deno.env.get("NOTORIOUS_DEV_AGENT") !== "off") {
    const ready = await claudeIsReady(ROOT);
    if (ready === null) {
      const stop = new AbortController();
      children.add({ kill: () => stop.abort() });
      void runAgentLoop({
        store: defaultStore(),
        root: ROOT,
        signal: stop.signal,
        statusPath: STATUS_PATH,
      })
        .catch((error: unknown) => loggedFallback(error, undefined, "process"));
      printLine("The dev agent is on: comments and messages in the panel go to your Claude Code.");
    } else {
      printLine(`The dev agent is off: ${ready}`);
    }
  }
  if (Deno.env.get("NOTORIOUS_PAGE_BUNDLER") === "deno") {
    // The earlier path, a whole `deno bundle --watch` for each script, for when esbuild cannot run.
    startDenoBundles();
  } else {
    void keepBuilding();
  }
  void keepStyling();
  // The server starts when every part has built once.
  while (readings.size < 3 || [...readings.values()].some((reading) => reading.state !== "ok")) {
    await new Promise((done) => setTimeout(done, 100));
  }
  Deno.exit(await serve());
}
