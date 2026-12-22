/**
 * @module
 * Starts the built `notorious.exe` for the everyday run (#1379) in the scratch folders, connects
 * to its page over DevTools, and waits for it to end. The app is started with the scratch
 * environment alone (`scratchEnvironment`), its output written to a log in the scratch folder.
 * The run reads the DevTools port WebView2 chose from the profile, waits for the app's page and
 * opens a session on it. A start that never opens DevTools, a page that never shows and an app
 * that does not end after Exit each stop the run with a `TimeoutError` naming what was waited
 * for; an app that ends while the run waits is reported with its exit code.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Everyday run
 *   participant App as notorious.exe
 *   participant Profile as webview profile
 *   Run->>Profile: remove an old DevToolsActivePort
 *   Run->>App: start, scratch environment only
 *   App->>Profile: DevToolsActivePort
 *   Run->>App: GET /json, then a WebSocket to the page
 *   Run->>App: Exit, through the page
 *   App-->>Run: exit code
 * ```
 */
import { join } from "@std/path";
import { fallbackWhenExpected, ignoreExpected } from "@notorious/validation/errors";
import { InvalidOperationError, NotFoundError, TimeoutError } from "@notorious/validation/errors";
import {
  ACTIVE_PORT_FILE,
  activePort,
  DevToolsSession,
  findAppPage,
  openWebSocket,
} from "./devTools.ts";
import { PageDriver, pause, waitFor } from "./pageDriver.ts";
import { readPortFile } from "./portFile.ts";
import { scratchEnvironment, type ScratchLayout } from "./scratchFolders.ts";

/**
 * How long the app may take to open DevTools and show its page after it starts.
 */
export const START_TIMEOUT_MS = 60_000;

/**
 * How long the app may take to end after Exit.
 */
export const EXIT_TIMEOUT_MS = 30_000;

/**
 * The app running for one part of the run.
 */
export interface RunningApp {
  /**
   * The process.
   */
  readonly process: Deno.ChildProcess;
  /**
   * The page, driven over DevTools.
   */
  readonly page: PageDriver;
  /**
   * The DevTools session the page is driven through.
   */
  readonly session: DevToolsSession;
  /**
   * The port the app's DevTools listens on, for a diagnostic run that opens the browser's own target.
   */
  readonly port: number;
}

/**
 * The profile file WebView2 writes its DevTools port into.
 */
export function activePortFile(layout: ScratchLayout): string {
  return join(layout.webview, "EBWebView", ACTIVE_PORT_FILE);
}

/**
 * The port in the profile's DevTools file, or null while there is none.
 */
async function readActivePort(layout: ScratchLayout): Promise<number | null> {
  const text = await readPortFile(activePortFile(layout));
  return text === null ? null : activePort(text);
}

/**
 * Copies what `stream` carries into `log` as it comes.
 */
async function copyInto(stream: ReadableStream<Uint8Array>, log: Deno.FsFile): Promise<void> {
  for await (const chunk of stream) await log.write(chunk);
}

/**
 * Starts the app at `executable` in the scratch environment, what it prints going to `logFile`.
 */
async function spawnApp(
  executable: string,
  layout: ScratchLayout,
  logFile: string,
): Promise<Deno.ChildProcess> {
  // A port from an earlier start would name a browser that is gone.
  await Deno.remove(activePortFile(layout))
    .catch((error) => fallbackWhenExpected(error, undefined, Deno.errors.NotFound));
  const log = await Deno.open(logFile, { create: true, append: true });
  const process = new Deno.Command(executable, {
    env: scratchEnvironment(Deno.env.toObject(), layout),
    clearEnv: true,
    cwd: layout.root,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  void Promise.all([copyInto(process.stdout, log), copyInto(process.stderr, log)])
    .finally(() => log.close());
  return process;
}

/**
 * Waits for the app's page over DevTools and opens a session on it.
 */
async function connect(process: Deno.ChildProcess, layout: ScratchLayout): Promise<RunningApp> {
  let ended = false;
  void process.status.then(() => ended = true);
  const port = await waitFor("WebView2 opening DevTools", async () => {
    if (ended) throw new InvalidOperationError({ message: "the app ended as it started" });
    return await readActivePort(layout);
  }, START_TIMEOUT_MS);
  const target = await waitFor(
    "the app's page",
    () =>
      findAppPage(port).catch((error) =>
        fallbackWhenExpected(error, null, NotFoundError, TypeError)
      ),
    START_TIMEOUT_MS,
  );
  const session = new DevToolsSession(await openWebSocket(target.webSocketDebuggerUrl ?? ""));
  return { process, page: new PageDriver(session), session, port };
}

/**
 * Starts the app at `executable`, writing what it prints to `logFile`, and answers once its page
 * is open and driven over DevTools. An app whose page cannot be reached is ended before the
 * error is thrown on, so no start leaves one running.
 */
export async function startApp(
  executable: string,
  layout: ScratchLayout,
  logFile: string,
): Promise<RunningApp> {
  const process = await spawnApp(executable, layout, logFile);
  try {
    return await connect(process, layout);
  } catch (error) {
    // Ended here and thrown on: the caller has no app to end.
    endProcess(process);
    await Promise.race([process.status, pause(EXIT_TIMEOUT_MS)]);
    throw error;
  }
}

/**
 * Ends `process` at once; one that has already ended is left as it is.
 */
function endProcess(process: Deno.ChildProcess): void {
  try {
    process.kill();
  } catch (error) {
    // Deno refuses to kill a process that has already ended, which is the outcome wanted.
    ignoreExpected(error, TypeError);
  }
}

/**
 * Waits for the app to end, and answers its exit code. Throws a `TimeoutError` when it is still
 * running after `timeoutMs`.
 */
export async function waitForExit(
  app: RunningApp,
  timeoutMs: number = EXIT_TIMEOUT_MS,
): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new TimeoutError({ message: `the app was still running ${timeoutMs} ms after Exit` }),
        ),
      timeoutMs,
    );
  });
  try {
    return (await Promise.race([app.process.status, late])).code;
  } finally {
    clearTimeout(timer);
    app.session.close();
  }
}

/**
 * Ends the app at once, for a run that stopped with it still running. An app that has already
 * ended is left as it is.
 */
export async function stopApp(app: RunningApp): Promise<void> {
  app.session.close();
  endProcess(app.process);
  await Promise.race([app.process.status, pause(EXIT_TIMEOUT_MS)]);
}
