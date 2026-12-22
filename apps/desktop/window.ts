/**
 * @module
 * The desktop app entry for `deno desktop`. The main thread is the shell host: it starts the
 * core in its own worker (coreHost.ts, #260), which runs the boards, the vaults and the MCP
 * endpoint agents work through, and opens the window on the app's page with two bound
 * functions that the host forwards to the core. Closing
 * the window leaves it running in the tray until Quit (ADR-0036), and a second start opens the
 * running copy's window instead (ADR-0037). With `--measure` it prints the start-up
 * measurements recorded in ADR-0005 and exits.
 */
import { PAGE_FONTS_BINDING, PAGE_SECOND_SCRIPT_BINDING } from "@notorious/protocol";
import { PAGE_WATCH_BINDING } from "@notorious/protocol/pageWatch";
import type { CrashAction } from "@notorious/protocol/crashLog";
import { detectShell, type Shell, type ShellWindow, writeStartupLine } from "@notorious/shell";
import { appDataFolder, type Platform } from "@notorious/vault";
import { type NotoriousError, toNotoriousError } from "@notorious/validation/errors";
import {
  captureErrors,
  logError,
  logFailure,
  loggedFallback,
  routeErrorLog,
  writeToStandardError,
} from "@notorious/validation/errorReports";
import {
  allowSourceTreeReads,
  APP_VERSION,
  CRASH_FOLDER,
  CrashLog,
  folderCrashFiles,
} from "@notorious/core";
import { join } from "@std/path";
import { CoreHost } from "./coreHost.ts";
import { watchPower } from "./powerWatch.ts";
import { openPageSource, PageSource, watchedPageFolder } from "./ui/pageSource.ts";
import { FontFiles } from "./ui/fontFiles.ts";
import { GROUND_COLORS } from "./ui/canvasPage.ts";
import { AppLifetime, type WindowHandlers } from "./appLifetime.ts";
import { takeClosedMark, writeClosedMark } from "./closedMark.ts";
import { type LaunchRequest, launchRequestOf } from "./launchRequest.ts";
import { claimInstance, type RunningInstance } from "./singleInstance.ts";
import { actOnLaunch, LateWindowRequests, wireWindows } from "./windowWiring.ts";
import { type WindowEnd, type WindowHost } from "./windowHost.ts";
import { LateRenderRequests, RenderWindows } from "./renderWindows.ts";
import { CoreWindowSessions } from "./coreSessions.ts";
import { stopOnSignals } from "./stopSignals.ts";
import { opensUnreleased, UNRELEASED_VARIABLE, type UnreleasedRun } from "./unreleasedSwitch.ts";
import { measureReopen, type ReopenMeasurement, type ReopenWindow } from "./reopenMeasure.ts";
import {
  NOT_RESTARTED,
  registersRestart,
  RestartRegistration,
  type RestartStart,
  takeRestart,
} from "./windowsRestart.ts";
import { watchedPage } from "./pageWatchdog.ts";
import { isCodeModeChecker, isCodeModeChild } from "./codeModeChild.ts";

/**
 * Set by `deno task dev` to the folder it bundles the page into as its sources change: the app
 * then reads the page from there, watches for each new bundle and moves its windows onto it
 * (ADR-0047).
 */
export const PAGE_WATCH_VARIABLE = "NOTORIOUS_PAGE_WATCH";

/**
 * The environment variable a developer sets to turn plugins on or off (ADR-0357):
 * `NOTORIOUS_PLUGINS="tables,-notes"`. Settings, Labs shows the flags it sets as locked.
 */
export const PLUGINS_VARIABLE = "NOTORIOUS_PLUGINS";

/**
 * The tray's icon, shipped with every build.
 */
const TRAY_ICON = new URL("../../packages/ui/brand/png/favicon-32.png", import.meta.url);

/**
 * Each visible window's own icon, the Clover the executable carries, shipped with every build so
 * the taskbar, Alt+Tab and the system menu show it rather than Windows' generic icon (#1224).
 */
const WINDOW_ICON = new URL("icons/notorious.ico", import.meta.url);

/**
 * The window icon's bytes, or null when the build does not carry it: the window then keeps the
 * runtime's own icon rather than failing to open. The file is about 40 KB, read once at start.
 */
function readWindowIcon(): Uint8Array | null {
  try {
    return Deno.readFileSync(WINDOW_ICON);
  } catch (error) {
    // A build without the icon keeps the runtime's own, as the comment above says; any other
    // failure to read it is logged, and the window keeps the runtime's icon all the same.
    return loggedFallback(error, null, "shell", Deno.errors.NotFound);
  }
}

/**
 * Captures every error the host leaves unhandled: each is logged as a typed error from the
 * process, with the home folder written as `~` (ADR-0321). Starting the process again after it
 * dies is Windows' Restart Manager's (#1276, `windowsRestart.ts`).
 */
function captureHostErrors(): void {
  routeErrorLog(writeToStandardError, Deno.env.get("USERPROFILE") ?? Deno.env.get("HOME"));
  captureErrors(globalThis, { part: "process" });
}

/**
 * The system as a crash report says it (#1272): "Windows 11 (26200)", "macOS 24.1.0" or "Linux
 * 6.8.0" when the release is known, the system's name alone ("Windows") when it is not, and
 * undefined for a system Notorious does not run on. Windows 11 still reports itself as 10.0; its
 * builds start at 22000.
 */
export function platformName(os: string, release: string): string | undefined {
  const name = os === "windows"
    ? "Windows"
    : os === "darwin"
    ? "macOS"
    : os === "linux"
    ? "Linux"
    : "";
  if (name === "") return undefined;
  const clean = release.replace(/[^\w.+-]/g, "").slice(0, 40);
  if (clean === "") return name;
  if (os !== "windows") return `${name} ${clean}`;
  const build = Number(clean.split(".")[2] ?? "");
  if (!Number.isInteger(build) || build <= 0) return `Windows (${clean})`;
  return `Windows ${build >= 22_000 ? "11" : "10"} (${build})`;
}

/**
 * This computer's system, as `platformName` says it. The release is read only where the run is
 * already allowed it (a development run started with every permission); the app as built holds
 * no system information grant, and none is asked for this (ADR-0322), so it says the system's
 * name alone.
 */
function thisPlatform(): string | undefined {
  const allowed =
    Deno.permissions.querySync({ name: "sys", kind: "osRelease" }).state === "granted";
  try {
    return platformName(Deno.build.os, allowed ? Deno.osRelease() : "");
  } catch (unreadable) {
    // A runtime that will not tell the release after all still names the system.
    logError(toNotoriousError(unreadable, "process"));
    return platformName(Deno.build.os, "");
  }
}

/**
 * The crash log the host writes when the core stops, and reads for the crash screen then
 * (#1272, ADR-0322): the same `crashes` folder the core writes, as its second writer.
 */
function hostCrashLog(folder: string, platform: string | undefined): CrashLog {
  return new CrashLog({
    files: folderCrashFiles(join(folder, CRASH_FOLDER)),
    writer: "host",
    version: APP_VERSION,
    platform,
    home: Deno.env.get("USERPROFILE") ?? Deno.env.get("HOME"),
  });
}

/**
 * The host's crash log in `folder` with this computer's system: the core host writes the core
 * stopping to it, and each window's watchdog what it recovered from (#1275).
 */
function hostCrashes(folder: string): HostCrashes {
  const platform = thisPlatform();
  const log = hostCrashLog(folder, platform);
  return { log, platform, record: (error, did) => void log.record(error, did) };
}

/**
 * The host's crash log, the system it names, and how a watchdog writes to it.
 */
interface HostCrashes extends PageCrashes {
  readonly log: CrashLog;
  readonly platform: string | undefined;
}

/**
 * The app data folder for this person on this computer.
 */
function appFolder(): string {
  const platform: Platform = Deno.build.os === "windows"
    ? "windows"
    : Deno.build.os === "darwin"
    ? "darwin"
    : "linux";
  return appDataFolder(platform, (name) => Deno.env.get(name));
}

/**
 * What `--measure` reports, one JSON object on standard output: the start, and the window coming
 * back from the tray (`reopenMeasure.ts`).
 */
export interface Measurement extends ReopenMeasurement {
  readonly shell: string;
  readonly os: string;
  readonly arch: string;
  /**
   * Process start to the page's load event, in milliseconds.
   */
  readonly loadMs: number;
  /**
   * Process start to the first animation frame, or null when the page could not be asked.
   */
  readonly firstFrameMs: number | null;
  /**
   * Process start to the core being ready (the board worker answering).
   */
  readonly threadsMs: number;
  /**
   * How long starting the core took on its own, in milliseconds.
   */
  readonly threadsOwnMs: number;
  /**
   * Process start to the shell returning a window handle.
   */
  readonly windowOpenMs: number;
  /**
   * The core process's resident memory after three idle seconds, in megabytes.
   */
  readonly coreRssMb: number;
}

/**
 * The person's name from the operating system, for their cursor and changes.
 */
function personName(): string {
  const name = Deno.env.get("USERNAME") ?? Deno.env.get("USER") ?? "";
  return name.trim() === "" ? "You" : name.trim().slice(0, 80);
}

/**
 * Starts the core in its own worker, with the app's state in the app data folder. The host
 * reads the person's name and home folder here, so the core worker needs no environment.
 */
async function startCore(
  folder: string,
  build: string,
  windows: LateWindowRequests,
  renders: LateRenderRequests,
  restart: RestartStart,
  crash: { readonly log: CrashLog; readonly platform: string | undefined },
): Promise<CoreHost> {
  await Deno.mkdir(folder, { recursive: true });
  // A last session that Windows closed (Alt+F4) ended as the person asked: no crash.
  const closedByWindows = takeClosedMark(folder);
  const platform = crash.platform;
  const plugins = Deno.env.get(PLUGINS_VARIABLE);
  // Run from source, the host's own threads load their code from the checkout.
  if (Deno.env.get(PAGE_WATCH_VARIABLE) !== undefined) allowSourceTreeReads(Deno.cwd());
  return await CoreHost.start({
    appFolder: folder,
    crashLog: crash.log,
    ...(platform === undefined ? {} : { platform }),
    person: personName(),
    home: Deno.env.get("USERPROFILE") ?? Deno.env.get("HOME") ?? folder,
    build,
    agentPort: null,
    windows,
    renders,
    // `deno task dev` sets the watch variable; its hot reloads end the app at any moment.
    ...(Deno.env.get(PAGE_WATCH_VARIABLE) === undefined ? {} : { development: true }),
    // A developer's flags (ADR-0357): the core worker has no environment, so the host reads them.
    ...(plugins === undefined ? {} : { plugins }),
    // The developer switch that opens the unreleased plugins, never in the app as built (ADR-0403).
    ...(opensUnreleased(unreleasedRun()) ? { unreleasedPlugins: true } : {}),
    ...(closedByWindows ? { closedByWindows: true } : {}),
    // Windows started this copy again after a crash or a hang (#1276).
    ...(restart.restarted ? { restartedByWindows: true } : {}),
    // Work the app cannot stop ends only with a new process, which Windows starts (ADR-0451).
    restartApp: () => registration?.restartApp() ?? false,
  });
}

/**
 * This process's registration with Windows' Restart Manager, once it is made.
 */
let registration: RestartRegistration | null = null;

/**
 * Starts the core and says so on standard error, with where agents connect. A core worker that
 * fails is started again by the host's watchdog (#1273); one left stopped is reported, never
 * waited on: the page's requests are answered with why, and the reason is written where the
 * person or a developer running it sees it.
 */
async function startReportedCore(
  folder: string,
  build: string,
  started: number,
  windows: LateWindowRequests,
  renders: LateRenderRequests,
  restart: RestartStart,
  crash: { readonly log: CrashLog; readonly platform: string | undefined },
): Promise<CoreHost> {
  const core = await startCore(folder, build, windows, renders, restart, crash);
  core.onFailure((why) => {
    Deno.stderr.writeSync(new TextEncoder().encode(`Notorious core stopped: ${why}\n`));
  });
  // The core paints no previews in the background while the system saves power (ADR-0280); the
  // watch never keeps the app alive, so nothing stops it.
  watchPower(core);
  const elapsed = Math.round(performance.now() - started);
  writeStartupLine(
    `core: ready after ${elapsed} ms; agents at ${core.agentEndpoint ?? "no endpoint"}`,
  );
  return core;
}

/**
 * The page source, watching the folder the watch variable names when it is set. A value that
 * names no folder, or a folder that cannot be watched, is reported and the app runs on with
 * the page it has.
 */
async function watchedPageSource(value: string | undefined): Promise<PageSource> {
  const folder = watchedPageFolder(value);
  const { source, watching } = await openPageSource(folder);
  if (watching) writeStartupLine(`page: watching ${folder} for new bundles`);
  else if (value !== undefined) {
    writeStartupLine(
      `page: ${PAGE_WATCH_VARIABLE} names no folder to watch; windows keep their page`,
    );
  }
  return source;
}

/**
 * What a window's two bound functions reach: the core host in the app, a page bridge in the
 * tests.
 */
export interface PageEnd {
  receive(message: unknown): Promise<unknown>;
  next(cursor: unknown): Promise<unknown>;
  announceBuild(build: string): void;
}

/**
 * Claims this copy as the one running for this person, or hands over to the copy already running
 * and exits. Answers the instance and how this start began: Windows' restart is read only once
 * this copy is the one running, so a start that handed over never counts as one.
 */
async function claimThisCopy(
  folder: string,
  args: readonly string[],
  shell: Shell,
  opened: (launch: LaunchRequest) => void,
): Promise<{ instance: RunningInstance; restart: RestartStart }> {
  // The person started this copy, so it may let the running one come to the front.
  const claim = await claimInstance(
    folder,
    opened,
    (pid) => shell.allowForeground(pid),
    launchRequestOf(args, Deno.cwd()),
  );
  // The runtime keeps a process alive without a window, so a start that handed over exits.
  if (claim.kind === "handed-over") Deno.exit(0);
  return { instance: claim.instance, restart: takeRestart(folder, args) };
}

/**
 * Starts the app, or with `--measure` measures its start. The page server starts before any
 * other: deno desktop opens its window on the process's first server and waits up to 15 seconds
 * for it to answer, so a single instance server or the core worker's agent endpoint starting
 * first would hold the window back (#328).
 */
async function main(args: readonly string[]): Promise<void> {
  const threadsStart = performance.now();
  const folder = appFolder();
  await Deno.mkdir(folder, { recursive: true });
  const measuring = args.includes("--measure");
  const shell = detectShell();
  shell.preparePages();
  // One copy per person: a second start opens the running copy's window and stops here.
  let lifetime: AppLifetime | null = null;
  const { instance, restart } = measuring
    ? { instance: null, restart: NOT_RESTARTED }
    : await claimThisCopy(folder, args, shell, (launch) => lifetime?.openWindow(launch));
  const source = await watchedPageSource(Deno.env.get(PAGE_WATCH_VARIABLE));
  const windows = new LateWindowRequests(true);
  const renders = new LateRenderRequests(!measuring); // hidden pictures, none when measuring
  // The host's crash log, one writer for the core stopping and for the pages' watchdogs (#1275).
  const crash = hostCrashes(folder);
  const core = await startReportedCore(
    folder,
    source.build,
    threadsStart,
    windows,
    renders,
    restart,
    crash,
  );
  const threadsMs = performance.now();
  const shutDown = async () => {
    await source.close();
    await core.close();
  };
  const crashes = measuring ? measuringCrashes(crash, shutDown) : crash;
  const openWindow = windowOpener(shell, core, source, new FontFiles(), readWindowIcon(), crashes);
  // A measuring run opens its window here; an ordinary one through its lifetime, below.
  const window = measuring ? openWindow() : null;
  const windowOpenMs = performance.now();
  const loaded = window?.loaded.then(() => performance.now()) ?? Promise.resolve(0);
  // The core saves every board and ends each agent session before its worker ends (`shutDown`).
  // An ordinary run lasts until Quit (from the tray, or the window with quit chosen).
  if (!measuring) {
    lifetime = await runUntilQuit({
      registration: registerForRestart(restart),
      shell,
      openWindow,
      core,
      folder,
      shutDown,
      instance,
      windows,
      renders,
      openWindowFor: (handlers, end) => openWindow(handlers, end),
      openRenderFor: (handlers, end) => openWindow(handlers, end, { hidden: true }),
    });
    return;
  }
  if (window === null) return;
  await measure({ shell: shell.name, window, loaded, threadsStart, threadsMs, windowOpenMs });
  await exitAfterMeasuring(shutDown);
}

/**
 * The executable this process runs, or null when it cannot be read.
 */
function executablePath(): string | null {
  try {
    return Deno.execPath();
  } catch (unreadable) {
    // Without its path the run cannot tell it is the app as built, so it does not register.
    logError(toNotoriousError(unreadable, "process"));
    return null;
  }
}

/**
 * This run, for whether it opens the unreleased plugins (ADR-0403).
 */
function unreleasedRun(): UnreleasedRun {
  return {
    value: Deno.env.get(UNRELEASED_VARIABLE),
    development: Deno.env.get(PAGE_WATCH_VARIABLE) !== undefined,
    executable: executablePath(),
  };
}

/**
 * Registers the app as built with Windows' Restart Manager (#1276): at once, or two minutes on
 * after a restart loop. A development run, a run under `deno` itself and any system but Windows
 * register nothing.
 */
function registerForRestart(restart: RestartStart): RestartRegistration {
  const made = new RestartRegistration();
  registration = made;
  return registerMade(made, restart);
}

/**
 * Registers `registration` when this run is one Windows restarts.
 */
function registerMade(
  registration: RestartRegistration,
  restart: RestartStart,
): RestartRegistration {
  const run = {
    os: Deno.build.os,
    development: Deno.env.get(PAGE_WATCH_VARIABLE) !== undefined,
    measuring: false,
    executable: executablePath(),
  };
  if (!registersRestart(run)) return registration;
  registration.start(restart);
  if (restart.loop) {
    writeStartupLine("restart: a second restart inside two minutes; registering in two minutes");
  } else if (registration.registered) {
    writeStartupLine("restart: Windows restarts it after a crash");
  }
  return registration;
}

/**
 * Runs the app until Quit, from the tray, from the window with quit chosen, or with Ctrl+C in a
 * terminal: the lifetime opens the window and the tray, and a close by Windows leaves its mark.
 */
async function runUntilQuit(parts: {
  readonly registration: RestartRegistration;
  readonly shell: Shell;
  readonly openWindow: (handlers?: WindowHandlers, end?: PageEnd, look?: WindowLook) => ShellWindow;
  readonly core: CoreHost;
  readonly folder: string;
  readonly shutDown: () => Promise<void>;
  readonly instance: RunningInstance | null;
  readonly windows: LateWindowRequests;
  readonly renders: LateRenderRequests;
  readonly openWindowFor: (handlers: WindowHandlers, end: WindowEnd) => ShellWindow;
  readonly openRenderFor: (handlers: WindowHandlers, end: WindowEnd) => ShellWindow;
}): Promise<AppLifetime> {
  let host: WindowHost | null = null;
  const renderWindows = new RenderWindows({
    openWindow: parts.openRenderFor,
    core: parts.core,
    log: writeStartupLine,
  });
  parts.renders.bind(renderWindows);
  // A restarted core has none of the old core's render sessions (#1273): their hidden windows go,
  // and a picture asked for again opens a new one.
  parts.core.onRecovery((state) => {
    writeStartupLine(`core: ${state}`);
    if (state !== "recovered") void renderWindows.closeAll();
  });
  const lifetime = new AppLifetime({
    shell: parts.shell,
    openWindow: (handlers, look) => parts.openWindow(handlers, undefined, look),
    // A build without the tray icon shows the runtime's own; any other failure is logged.
    trayIcon: await Deno.readFile(TRAY_ICON).catch((error: unknown) => {
      if (!(error instanceof Deno.errors.NotFound)) logError(toNotoriousError(error, "shell"));
      return null;
    }),
    core: parts.core,
    quit: async () => {
      await renderWindows.closeAll();
      await host?.closeAll();
      await parts.shutDown();
      await parts.instance?.release();
      // A clean quit is no failure: Windows is told not to start Notorious again.
      parts.registration.stop();
      Deno.exit(0);
    },
    closedByWindows: () => writeClosedMark(parts.folder),
    // The vault a later start names is brought forward or opened in a window of its own, when it
    // is one the person knows (ADR-0269).
    onLaunch: (launch) => {
      if (host !== null) void actOnLaunch(host, launch, writeStartupLine);
    },
    // Closing the first window leaves the others running (#246, ADR-0271).
    otherWindows: () => host?.openCount ?? 0,
  });
  lifetime.start();
  host = wireWindows(parts.core, parts.windows, {
    openWindow: (handlers, end) => parts.openWindowFor(handlers, end),
    sessions: new CoreWindowSessions(parts.core),
    focusMain: () => lifetime.openWindow(),
    quit: () => void lifetime.quit(),
    onEmpty: () => void lifetime.othersClosed(),
    caseInsensitive: Deno.build.os !== "linux",
    log: writeStartupLine,
  });
  // Ctrl+C or a closed terminal quits as the tray's Quit does, so it is no crash next time.
  stopOnSignals(() => lifetime.quit());
  return lifetime;
}

/**
 * How a window differs from a visible one: a hidden window is a render window (#564), and one
 * that starts hidden is the first window kept ready behind the tray (#1225).
 */
export interface WindowLook {
  readonly hidden?: boolean;
  readonly startsHidden?: boolean;
}

/**
 * Where the watchdogs of the windows' pages write the crashes they recover from (#1275).
 */
export interface PageCrashes {
  readonly record: (error: NotoriousError, did: CrashAction) => void;
  /**
   * Told when a window's page never loaded in its tries and the window shows its notice; none
   * unless given. A measuring run ends here, since it has nothing to measure.
   */
  readonly gaveUp?: () => void;
}

/**
 * Opens a window on the app's page with two bound functions that reach the core, telling the
 * app's lifetime about closes when it gives handlers (appLifetime.ts). When the page is
 * rebuilt, each open window is given the new page for its next load, and then each page is
 * told its build is out of date, so it reloads onto the new one.
 */
export function windowOpener(
  shell: Shell,
  bridge: PageEnd,
  source: PageSource,
  fonts: FontFiles = new FontFiles(),
  icon: Uint8Array | null = null,
  crashes: PageCrashes = { record: () => {} },
): (handlers?: WindowHandlers, end?: PageEnd, look?: WindowLook) => ShellWindow {
  const open = new Set<ShellWindow>();
  // The page ends the open windows reach: the core's, and one for each window with its own
  // session (ADR-0269).
  const ends = new Set<PageEnd>([bridge]);
  source.onChange((page) => {
    for (const window of open) window.setPage(page.html);
    for (const end of ends) end.announceBuild(page.build);
  });
  return (handlers, own = bridge, look = {}) => {
    const hidden = look.hidden === true;
    // A page the person sees is watched (#1275); a render window's is never shown.
    const watch = hidden ? null : watchedPage(crashes.record, undefined, crashes.gaveUp);
    const window = shell.openWindow({
      ...handlers,
      // A render window has its own title, so the custom frame of a visible window never finds it.
      title: hidden ? "Notorious render" : "Notorious",
      width: 1280,
      height: 820,
      html: source.html,
      ...(hidden ? { chrome: "native", hidden: true } : {
        chrome: "custom",
        titleBarColors: GROUND_COLORS,
        ...(look.startsHidden === true ? { startsHidden: true } : {}),
        ...(icon === null ? {} : { icon }),
      }),
      bindings: {
        notoriousRequest: (message) => own.receive(message),
        notoriousEvents: (cursor) => own.next(cursor),
        // The second script is the page source's to hand over, so it needs no core (ADR-0167).
        [PAGE_SECOND_SCRIPT_BINDING]: () => Promise.resolve(source.second),
        // A font file, by an id a manifest lists, only from the fonts folders the build carries:
        // a CJK slice (ADR-0261) or a block face (ADR-0263). The page checks it against the hash
        // its head names.
        [PAGE_FONTS_BINDING]: (request) =>
          fonts.handle({ cjk: source.fonts, faces: source.faces }, request),
        ...(watch === null ? {} : { [PAGE_WATCH_BINDING]: watch.binding }),
      },
    });
    watch?.attach(window);
    open.add(window);
    ends.add(own);
    void window.closed.then(() => {
      open.delete(window);
      if (own !== bridge) ends.delete(own);
    });
    return window;
  };
}

/**
 * Exits once the measurement is out. The window is left for the exit to take down: closing it
 * while the page has a call waiting on the core hung the Linux runner. A shutdown that stalls
 * must not keep the run from exiting either.
 */
async function exitAfterMeasuring(shutDown: () => Promise<void>): Promise<never> {
  const finished = await Promise.race([
    shutDown().then(() => true),
    new Promise<false>((done) => setTimeout(() => done(false), MEASURE_SHUTDOWN_MS)),
  ]);
  if (!finished) {
    const line = `shutdown did not finish within ${MEASURE_SHUTDOWN_MS} ms\n`;
    Deno.stderr.writeSync(new TextEncoder().encode(line));
  }
  Deno.exit(0);
}

/**
 * The crash handling of a measuring run: a page that never loads has nothing to measure, so the
 * run says so and ends with a failure.
 */
function measuringCrashes(crash: PageCrashes, shutDown: () => Promise<void>): PageCrashes {
  return { record: crash.record, gaveUp: () => void failMeasuring(shutDown) };
}

/**
 * Ends a measuring run whose page never loaded: says so on standard error and exits with a
 * failure once the app has shut down, or after `MEASURE_SHUTDOWN_MS` if it will not.
 */
async function failMeasuring(shutDown: () => Promise<void>): Promise<never> {
  writeStartupLine("window: the page never loaded in its tries; there is nothing to measure");
  await Promise.race([
    shutDown().catch((error) => logFailure(error, "shell")),
    new Promise((done) => setTimeout(done, MEASURE_SHUTDOWN_MS)),
  ]);
  Deno.exit(1);
}

/**
 * How long a measuring run waits for the app to shut down before it exits anyway.
 */
const MEASURE_SHUTDOWN_MS = 10_000;

/**
 * Prints the start-up measurements.
 */
async function measure(run: {
  shell: string;
  window: ReopenWindow;
  loaded: Promise<number>;
  threadsStart: number;
  threadsMs: number;
  windowOpenMs: number;
}): Promise<void> {
  const loadMs = await run.loaded;
  let firstFrameMs: number | null = null;
  try {
    await run.window.evaluate("new Promise((done) => requestAnimationFrame(() => done(1)))");
    firstFrameMs = performance.now();
  } catch (error) {
    // A window that cannot report its first frame is measured without it, and why is logged.
    logFailure(error, "shell");
    firstFrameMs = null;
  }
  await new Promise((done) => setTimeout(done, 3_000));
  const coreRssMb = Math.round(Deno.memoryUsage().rss / 1024 / 1024);
  const start: StartMeasurement = {
    shell: run.shell,
    os: Deno.build.os,
    arch: Deno.build.arch,
    loadMs: Math.round(loadMs),
    firstFrameMs: firstFrameMs === null ? null : Math.round(firstFrameMs),
    threadsMs: Math.round(run.threadsMs),
    threadsOwnMs: Math.round(run.threadsMs - run.threadsStart),
    windowOpenMs: Math.round(run.windowOpenMs),
    coreRssMb,
  };
  // The start is printed before the window is hidden: on macOS the process ended when its only
  // window was hidden, and a run that ended there printed nothing. The reopen follows as the full
  // line, the one a reader takes (it reads the last line that parses), and a run that ends first
  // still leaves the start behind.
  printMeasurement({ ...start, reopenFirstFrameMs: null, reopenKeptPage: null });
  // Last, once the start is measured: the window hides and comes back as from the tray.
  printMeasurement({ ...start, ...await measureReopen(run.window) });
}

/**
 * The start-up part of a measurement: everything but the window's return from the tray.
 */
type StartMeasurement = Omit<Measurement, keyof ReopenMeasurement>;

/**
 * Prints `measurement` as one JSON line on standard output.
 */
function printMeasurement(measurement: Measurement): void {
  Deno.stdout.writeSync(new TextEncoder().encode(`${JSON.stringify(measurement)}\n`));
}

if (import.meta.main) {
  if (isCodeModeChild(Deno.args)) {
    // The app started again by Code Mode to run one agent script (ADR-0490): it opens nothing,
    // takes away every permission it was started with, and serves the loader's pipe.
    const { runCodeModeChild } = await import("@notorious/mcp-code-mode/child");
    await runCodeModeChild();
  } else if (isCodeModeChecker(Deno.args)) {
    // The app started again by Code Mode to check one script's types (ADR-0626): the same, with
    // no permission and a heap cap, serving the loader's pipe.
    const { runSemanticChecker } = await import("@notorious/mcp-code-mode/child");
    await runSemanticChecker();
  } else {
    captureHostErrors();
    await main(Deno.args);
  }
}
