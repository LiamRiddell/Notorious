/**
 * @module
 * `deno task dev`: runs the desktop app with hot reload on both sides (ADR-0047). The app's
 * Deno side reloads through `deno desktop --hmr`; this script keeps the page in step. It
 * bundles the page, starts the app (`deno task dev:app`) with NOTORIOUS_PAGE_WATCH naming the folder it bundles into, and
 * bundles again whenever a source file under `packages/` changes (an edit, a pull, a branch
 * switch). The app sees each finished bundle and reloads its windows onto it, so a page from
 * one build never talks to a core from another. It stops when the app exits.
 *
 * On Windows it also starts the app with WEBVIEW2_USER_DATA_FOLDER naming `webview` in the app
 * data folder (#1200, ADR-0329, `webviewDataFolder.ts`), so the webview's profile is never written
 * into Deno's copy of laufey, from where every build would carry it beside `notorious.exe`. A
 * folder that cannot be written stops the task with the reason before the app starts.
 *
 * This script runs other processes; the app itself still never may (`--allow-run` stays out
 * of every command that runs the app, as tools/tests/desktopApp.test.ts checks).
 *
 * ```mermaid
 * flowchart LR
 *   Sources[packages/ sources] -->|change| Dev[tools/dev.ts]
 *   Dev -->|deno task bundle| Bundle[generated page]
 *   Dev -->|starts| App[deno task dev:app]
 *   Bundle -->|page.ready| App
 *   App -->|app.build| Page[Each window reloads]
 * ```
 */
import { fromFileUrl, SEPARATOR } from "@std/path";
import { printError, printLine } from "./terminal.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  prepareWebviewFolder,
  WEBVIEW_DATA_VARIABLE,
  type WebviewFolderFiles,
} from "./webviewDataFolder.ts";
import type { Platform } from "@notorious/vault";

/**
 * The task that runs the app itself.
 */
export const DEV_APP_TASK = "dev:app";

/**
 * The variable that tells the app to watch for new bundles.
 */
export const PAGE_WATCH_VARIABLE = "NOTORIOUS_PAGE_WATCH";

/**
 * The folder `deno task bundle` writes the page into, which the app reads and watches.
 */
export const GENERATED_FOLDER = fromFileUrl(
  new URL("../apps/desktop/ui/generated/", import.meta.url),
);

/**
 * How long after the last change the page is bundled again, so a branch switch that touches
 * many files bundles once.
 */
export const REBUNDLE_SETTLE_MS = 300;

/**
 * The file kinds the page is built from.
 */
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".css", ".json"];

/**
 * Folders whose files never reach the page.
 */
const SKIPPED_FOLDERS = ["node_modules", "tests", "stories", "generated", ".git"];

/**
 * Whether a changed file can change the page's bundle: a script, style sheet or JSON file
 * outside tests, stories, dependencies and generated output.
 */
export function isPageSource(path: string): boolean {
  if (typeof path !== "string" || path.length === 0 || path.length > 4_096) return false;
  const parts = path.replaceAll("\\", "/").split("/");
  const name = parts.at(-1) ?? "";
  if (parts.some((part) => SKIPPED_FOLDERS.includes(part))) return false;
  if (/\.(?:test|bench)\.tsx?$/.test(name)) return false;
  return SOURCE_EXTENSIONS.some((extension) => name.endsWith(extension));
}

/**
 * Runs a bundle after changes settle, one at a time: a change during a bundle runs one more
 * once it finishes, never two at once and never a queue of them.
 */
export class Rebundler {
  readonly #bundle: () => Promise<boolean>;
  readonly #settleMs: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | null = null;
  #again = false;
  #stopped = false;

  constructor(bundle: () => Promise<boolean>, settleMs: number = REBUNDLE_SETTLE_MS) {
    this.#bundle = bundle;
    this.#settleMs = settleMs;
  }

  /**
   * Notes a change; the bundle runs once changes have settled.
   */
  changed(): void {
    if (this.#stopped) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#start(), this.#settleMs);
  }

  /**
   * Resolves once no bundle is running or waiting to run again.
   */
  async idle(): Promise<void> {
    while (this.#running !== null) await this.#running;
  }

  /**
   * Stops: no new bundle starts, and the one running is waited for.
   */
  async stop(): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#timer);
    await this.idle();
  }

  #start(): void {
    if (this.#running !== null) {
      this.#again = true;
      return;
    }
    this.#running = this.#run().finally(() => (this.#running = null));
  }

  async #run(): Promise<void> {
    do {
      this.#again = false;
      // A failed bundle (a syntax error mid-edit) keeps the page served now; the next save
      // bundles again. A bundle that throws instead (the task could not start) is logged.
      await this.#bundle().catch((error: unknown) => loggedFallback(error, false, "process"));
    } while (this.#again && !this.#stopped);
  }
}

/**
 * Runs `deno task <name>`, answering whether it succeeded.
 */
async function denoTask(name: string, env: Record<string, string> = {}): Promise<boolean> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["task", name],
    env,
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  return output.success;
}

/**
 * Runs a `deno task` by name with variables added to this process's environment, answering
 * whether it succeeded.
 */
export type TaskRunner = (name: string, env: Record<string, string>) => Promise<boolean>;

/**
 * The variables `deno task dev:app` starts with: the folder the page is bundled into, and on
 * Windows the folder the webview keeps its profile in.
 */
export function devAppEnvironment(webviewFolder: string | null): Record<string, string> {
  const env: Record<string, string> = { [PAGE_WATCH_VARIABLE]: GENERATED_FOLDER };
  if (webviewFolder !== null) env[WEBVIEW_DATA_VARIABLE] = webviewFolder;
  return env;
}

/**
 * Starts the app through `run` once the webview's data folder is ready, and answers whether it
 * ran and ended well. A folder that cannot be had is said through `report`, and the app is not
 * started: WebView2 would otherwise fall back to a folder beside its program.
 */
export async function startApp(
  run: TaskRunner,
  options: {
    readonly env?: (name: string) => string | undefined;
    readonly platform?: Platform;
    readonly files?: WebviewFolderFiles;
    readonly report?: (line: string) => void;
  } = {},
): Promise<boolean> {
  const webview = await prepareWebviewFolder(
    options.env ?? ((name) => Deno.env.get(name)),
    options,
  );
  if (webview.kind === "refused") {
    (options.report ?? printError)(`The app was not started: ${webview.reason}.`);
    return false;
  }
  return await run(
    DEV_APP_TASK,
    devAppEnvironment(webview.kind === "ready" ? webview.folder : null),
  );
}

/**
 * Bundles, starts the app, and bundles again on every change until the app exits.
 */
async function main(): Promise<number> {
  if (!await denoTask("bundle")) return 1;
  const packages = fromFileUrl(new URL("../packages/", import.meta.url));
  const rebundler = new Rebundler(async () => {
    const built = await denoTask("bundle");
    if (built) printLine("The page was bundled again; the app reloads its windows onto it.");
    else printError("The page could not be bundled; the windows keep the page they have.");
    return built;
  });
  const watcher = Deno.watchFs(packages, { recursive: true });
  void (async () => {
    for await (const event of watcher) {
      if (event.paths.some((path) => isPageSource(path.split(SEPARATOR).join("/")))) {
        rebundler.changed();
      }
    }
  })().catch((error: unknown) =>
    // A watcher closed while it waits ends with BadResource; anything else is logged and the app
    // keeps running without page reloads.
    loggedFallback(error, undefined, "process", Deno.errors.BadResource)
  );
  const app = await startApp(denoTask);
  watcher.close();
  await rebundler.stop();
  return app ? 0 : 1;
}

if (import.meta.main) Deno.exit(await main());
