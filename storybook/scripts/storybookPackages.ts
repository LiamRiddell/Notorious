/**
 * @module
 * Loads the packages only Storybook's own install holds (storybook/package.json): Playwright,
 * Vitest and Storybook's Vitest plugin. The scripts run inside that install, where Deno finds
 * them in storybook/node_modules, but the workspace's type check reads these files too and
 * cannot see that install, so each package is imported by a name held in a variable and typed
 * here by the small part of its API the scripts use (ADR-0020). A loaded package is checked to
 * export the functions that part names before a script calls one, so a changed package is
 * refused by name rather than failing on a missing function partway through a run.
 */
import { fallbackWhenExpected, NotSupportedError } from "../../packages/validation/errors.ts";

/**
 * The packages the scripts load from Storybook's install.
 */
export type StorybookPackage =
  | "playwright"
  | "vitest/node"
  | "@storybook/addon-vitest/vitest-plugin"
  | "@vitest/browser-playwright";

/**
 * An error naming a Storybook package that does not export what the scripts use.
 */
export class StorybookPackageError extends NotSupportedError {
  /**
   * Names the package that was refused.
   */
  constructor(name: StorybookPackage) {
    super({ message: `${name} does not export the functions the Storybook scripts use` });
    this.name = "StorybookPackageError";
  }
}

/**
 * Whether `value` is an object or function whose fields at each of `paths` are functions, a
 * dotted name reaching into a field (`chromium.launch`). Fields are read as a module's exports
 * are, and a value that throws when read has none.
 */
export function hasFunctions(
  value: unknown,
  paths: readonly string[],
): boolean {
  return paths.every((path) => {
    let at: unknown = value;
    for (const name of path.split(".")) {
      // A module's export may be an object or a function that carries fields of its own.
      if (typeof at !== "function" && (typeof at !== "object" || at === null)) {
        return false;
      }
      try {
        at = Reflect.get(at, name);
      } catch (error) {
        // An export whose getter throws (a binding not yet made, a proxy that refuses) does not
        // export what the scripts use.
        return fallbackWhenExpected(error, false, Error);
      }
    }
    return typeof at === "function";
  });
}

/**
 * Whether `error` is Playwright's TimeoutError: a navigation or a wait that ran out of time.
 * Playwright is loaded by a name in a variable (ADR-0020), so its error class is known by the
 * name it gives the errors it throws.
 */
export function isPlaywrightTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

/**
 * Answers `fallback` when `error` is Playwright's TimeoutError, and throws anything else on, so a
 * wait that may run out does not hide a page that crashed or a browser that went away.
 */
export function fallbackWhenTimedOut<Value>(error: unknown, fallback: Value): Value {
  if (!isPlaywrightTimeout(error)) throw error;
  return fallback;
}

/**
 * Loads one of Storybook's packages and checks it with `isModule`, refusing with a
 * StorybookPackageError when it is not what the scripts use.
 */
export async function loadStorybookPackage<Module>(
  name: StorybookPackage,
  isModule: (value: unknown) => value is Module,
): Promise<Module> {
  // A specifier in a variable is resolved when the script runs, not by the type check.
  const specifier: string = name;
  const module: unknown = await import(specifier);
  if (!isModule(module)) throw new StorybookPackageError(name);
  return module;
}

/**
 * How the scripts launch a browser: the installed Microsoft Edge by default, the engine of the
 * WebView2 the app ships in.
 */
export interface BrowserLaunch {
  readonly channel?: string;
  readonly executablePath?: string;
  readonly headless: boolean;
  readonly args?: readonly string[];
}

/**
 * The browser the scripts use: Edge through its channel, or the Chromium at the path in
 * NOTORIOUS_STORYBOOK_CHROMIUM when that is set (CI machines without Edge). Nothing is ever
 * downloaded.
 */
export function browserLaunch(
  executablePath: string | undefined,
  headless: boolean,
): BrowserLaunch {
  const path = executablePath?.trim();
  return path === undefined || path === ""
    ? { channel: "msedge", headless }
    : { executablePath: path, headless };
}

/**
 * The part of a Playwright page the scripts use.
 */
export interface PlaywrightPage {
  goto(
    url: string,
    options?: { readonly waitUntil?: "load"; readonly timeout?: number },
  ): Promise<unknown>;
  waitForFunction(
    script: string,
    argument?: unknown,
    options?: { readonly timeout?: number; readonly polling?: number | "raf" },
  ): Promise<unknown>;
  evaluate<Result>(script: string): Promise<Result>;
  screenshot(
    options?: { readonly animations?: "disabled"; readonly caret?: "hide" },
  ): Promise<Uint8Array>;
  readonly mouse: {
    move(
      x: number,
      y: number,
      options?: { readonly steps?: number },
    ): Promise<void>;
    down(
      options?: { readonly button?: "left" | "middle" | "right" },
    ): Promise<void>;
    up(
      options?: { readonly button?: "left" | "middle" | "right" },
    ): Promise<void>;
    wheel(deltaX: number, deltaY: number): Promise<void>;
  };
  readonly keyboard: {
    down(key: string): Promise<void>;
    up(key: string): Promise<void>;
  };
  on(event: "pageerror", listener: (error: Error) => void): void;
  close(): Promise<void>;
}

/**
 * The part of a Playwright browser the scripts use.
 */
export interface PlaywrightBrowser {
  newContext(options: {
    readonly viewport: { readonly width: number; readonly height: number };
    readonly deviceScaleFactor?: number;
    readonly colorScheme?: "light" | "dark";
    /**
     * Emulates Windows high contrast (#230).
     */
    readonly forcedColors?: "active" | "none";
    /**
     * The time zone and the language the pages read, whatever the machine's (#1413).
     */
    readonly timezoneId?: string;
    readonly locale?: string;
  }): Promise<{
    newPage(): Promise<PlaywrightPage>;
    /**
     * Runs `script` in every page of the context before the page's own scripts.
     */
    addInitScript: (script: string) => Promise<void>;
    /**
     * A session of Chromium's developer tools protocol on a page of the context.
     */
    newCDPSession(page: PlaywrightPage): Promise<{
      send(
        method: string,
        parameters?: Record<string, unknown>,
      ): Promise<unknown>;
      on?(event: string, listener: (data: unknown) => void): unknown;
    }>;
    close(): Promise<void>;
  }>;
  /**
   * A session of the developer tools protocol on the browser itself, which lists its processes.
   */
  newBrowserCDPSession(): Promise<{
    send(
      method: string,
      parameters?: Record<string, unknown>,
    ): Promise<unknown>;
  }>;
  version(): string;
  close(): Promise<void>;
}

/**
 * The part of the `playwright` package the scripts use.
 */
export interface PlaywrightModule {
  readonly chromium: {
    launch(options: BrowserLaunch): Promise<PlaywrightBrowser>;
  };
}

/**
 * Whether `value` is the part of the `playwright` package the scripts use.
 */
export function isPlaywrightModule(value: unknown): value is PlaywrightModule {
  return hasFunctions(value, ["chromium.launch"]);
}

/**
 * Launches the scripts' browser through Playwright, with any extra command line switches.
 */
export async function launchBrowser(
  headless: boolean,
  args: readonly string[] = [],
): Promise<PlaywrightBrowser> {
  const playwright = await loadStorybookPackage(
    "playwright",
    isPlaywrightModule,
  );
  return await playwright.chromium.launch(
    {
      ...browserLaunch(Deno.env.get("NOTORIOUS_STORYBOOK_CHROMIUM"), headless),
      ...(args.length > 0 ? { args } : {}),
    },
  );
}
