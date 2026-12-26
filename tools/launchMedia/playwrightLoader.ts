/**
 * @module
 * Loads Playwright for the launch media scripts. Playwright lives in Storybook's install
 * (`storybook/package.json`), not in the workspace's, so the module is imported by a file address
 * held in a variable, which the type check does not follow (ADR-0020), and the part of its API the
 * scripts use is typed here. The module is checked to export what the scripts call before any
 * script calls it. Nothing is ever downloaded: the browser is the installed Microsoft Edge, or the
 * Chromium at `NOTORIOUS_STORYBOOK_CHROMIUM` when that is set.
 */
import { fallbackWhenExpected, NotSupportedError } from "@notorious/validation/errors";

/**
 * One element the scripts point at: where it is and a press on it.
 */
export interface MediaLocator {
  boundingBox(): Promise<
    | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
    | null
  >;
  click(options?: { readonly timeout?: number }): Promise<void>;
  waitFor(
    options?: { readonly timeout?: number; readonly state?: "visible" | "hidden" },
  ): Promise<void>;
  first(): MediaLocator;
  or(other: MediaLocator): MediaLocator;
  count(): Promise<number>;
}

/**
 * The recording of one page.
 */
export interface MediaVideo {
  saveAs(path: string): Promise<void>;
}

/**
 * The part of a Playwright page the scripts use.
 */
export interface MediaPage {
  goto(
    url: string,
    options?: { readonly waitUntil?: "load" | "commit"; readonly timeout?: number },
  ): Promise<unknown>;
  reload(options?: { readonly waitUntil?: "load" }): Promise<unknown>;
  evaluate<Result>(script: string): Promise<Result>;
  waitForFunction(
    script: string,
    argument?: unknown,
    options?: { readonly timeout?: number },
  ): Promise<unknown>;
  waitForTimeout(milliseconds: number): Promise<void>;
  screenshot(
    options: {
      readonly path?: string;
      readonly animations?: "disabled";
      readonly clip?: {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
      };
    },
  ): Promise<unknown>;
  addStyleTag(options: { readonly content: string }): Promise<unknown>;
  setViewportSize(size: { readonly width: number; readonly height: number }): Promise<void>;
  getByText(text: string, options?: { readonly exact?: boolean }): MediaLocator;
  getByRole(
    role: string,
    options?: { readonly name?: string | RegExp; readonly exact?: boolean },
  ): MediaLocator;
  locator(selector: string): MediaLocator;
  readonly mouse: {
    move(x: number, y: number, options?: { readonly steps?: number }): Promise<void>;
    down(): Promise<void>;
    up(): Promise<void>;
    click(
      x: number,
      y: number,
      options?: {
        readonly clickCount?: number;
        readonly delay?: number;
        readonly button?: "left" | "right";
      },
    ): Promise<void>;
    wheel(deltaX: number, deltaY: number): Promise<void>;
  };
  readonly keyboard: {
    press(key: string): Promise<void>;
    type(text: string, options?: { readonly delay?: number }): Promise<void>;
    down(key: string): Promise<void>;
    up(key: string): Promise<void>;
  };
  video(): MediaVideo | null;
  on(event: "pageerror", listener: (error: Error) => void): void;
  close(): Promise<void>;
}

/**
 * The options of a browser context the scripts set.
 */
export interface MediaContextOptions {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly deviceScaleFactor: number;
  readonly colorScheme: "light" | "dark";
  readonly reducedMotion?: "no-preference";
  readonly recordVideo?: Readonly<Record<string, unknown>>;
}

/**
 * The part of a Playwright browser the scripts use.
 */
export interface MediaBrowser {
  newContext(options: MediaContextOptions): Promise<MediaContext>;
  close(): Promise<void>;
}

/**
 * The part of a browser context the scripts use.
 */
export interface MediaContext {
  newPage(): Promise<MediaPage>;
  addInitScript: (script: string) => Promise<void>;
  newCDPSession: (page: MediaPage) => Promise<MediaDevtools>;
  /**
   * The trace of what the context's pages did: started, then stopped and written to `path`, or
   * stopped and dropped when `path` is left out.
   */
  readonly tracing: {
    start(options: { readonly screenshots: boolean; readonly snapshots: boolean }): Promise<void>;
    stop(options?: { readonly path?: string }): Promise<void>;
  };
  close(): Promise<void>;
}

/**
 * A session with the browser's own devtools protocol: commands sent and events heard.
 */
export interface MediaDevtools {
  send(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  on(event: string, listener: (payload: unknown) => void): void;
}

/**
 * The part of the `playwright` package the scripts use.
 */
export interface MediaPlaywright {
  readonly chromium: {
    launch(
      options: {
        readonly channel?: string;
        readonly executablePath?: string;
        readonly headless: boolean;
        readonly args?: readonly string[];
      },
    ): Promise<MediaBrowser>;
  };
}

/**
 * An error saying Playwright is not installed where the scripts look for it.
 */
export class PlaywrightMissingError extends NotSupportedError {
  /**
   * Says what to run.
   */
  constructor() {
    super({ message: "Playwright is not installed: run `deno install` in the storybook folder" });
    this.name = "PlaywrightMissingError";
  }
}

/**
 * Whether `value` is the part of the `playwright` package the scripts use.
 */
export function isMediaPlaywright(value: unknown): value is MediaPlaywright {
  if (typeof value !== "object" || value === null) return false;
  const chromium = Reflect.get(value, "chromium");
  return typeof chromium === "object" && chromium !== null &&
    typeof Reflect.get(chromium, "launch") === "function";
}

/**
 * Where Playwright is installed, as a file address.
 */
export const PLAYWRIGHT_ADDRESS: string = new URL(
  "../../storybook/node_modules/playwright/index.mjs",
  import.meta.url,
).href;

/**
 * Loads Playwright, or throws a `PlaywrightMissingError`.
 */
export async function loadPlaywright(
  address: string = PLAYWRIGHT_ADDRESS,
): Promise<MediaPlaywright> {
  // An address in a variable is resolved when the script runs, not by the type check.
  const specifier: string = address;
  const module: unknown = await import(specifier).catch((error: unknown) =>
    fallbackWhenExpected(error, null, Error)
  );
  const loaded = typeof module === "object" && module !== null
    ? Reflect.get(module, "default") ?? module
    : null;
  if (!isMediaPlaywright(loaded)) throw new PlaywrightMissingError();
  return loaded;
}

/**
 * Flags that let the headless browser draw on the graphics card where there is one, so a zoom over
 * a large board draws as fast as the app does on a person's machine.
 */
const GPU_FLAGS: readonly string[] = [
  "--ignore-gpu-blocklist",
  "--enable-gpu-rasterization",
  "--enable-zero-copy",
  "--use-angle=d3d11",
];

/**
 * Launches the scripts' browser, headless, with the installed Microsoft Edge unless
 * `NOTORIOUS_STORYBOOK_CHROMIUM` names a Chromium.
 */
export async function launchMediaBrowser(): Promise<MediaBrowser> {
  const playwright = await loadPlaywright();
  const executable = Deno.env.get("NOTORIOUS_STORYBOOK_CHROMIUM")?.trim() ?? "";
  return await playwright.chromium.launch(
    executable === ""
      ? { channel: "msedge", headless: true, args: GPU_FLAGS }
      : { executablePath: executable, headless: true, args: GPU_FLAGS },
  );
}
