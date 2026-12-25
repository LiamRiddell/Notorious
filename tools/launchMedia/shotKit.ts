/**
 * @module
 * The moves every shot of the launch media is built from, done the way a person does them in the
 * real app's page: gliding the pointer to a control and pressing it, typing a message at a person's
 * speed, opening a board from Home, putting the chat at the side and fitting the board. A pointer
 * that the recording can see is drawn by a small element the page's own `mousemove` events move
 * (headless recordings draw no pointer); it takes no clicks and changes nothing in the app.
 *
 * ```mermaid
 * flowchart LR
 *   Open["openShot: a fresh demo vault, the page"] --> Board["openBoard: from Home"]
 *   Board --> Chrome["prepareChrome: hint away, sidebar closed, chat at the side, fit"]
 *   Chrome --> Moves["glideTo + press, typeSlowly, holdFor"]
 * ```
 */
import { IOError } from "@notorious/validation/errors";
import { printError } from "../printing.ts";
import { CoreBridge } from "./coreBridge.ts";
import { groupingCommands } from "./demoBoard.ts";
import { type DemoVault, makeDemoVault } from "./demoVault.ts";
import { holdMilliseconds, WINDOW } from "./mediaPlan.ts";
import type { MediaBrowser, MediaDevtools, MediaLocator, MediaPage } from "./playwrightLoader.ts";

/**
 * The composer of the chat: the one text field that carries the chat's shortcut, Ctrl+J.
 */
export const COMPOSER = 'textarea[aria-keyshortcuts="Control+J"]';

/**
 * The pointer's picture and the script that moves it with the page's own mouse events. The tip of
 * the arrow, at 3 by 2 in its picture, is drawn exactly where the mouse is, and a press shrinks the
 * picture alone, towards that tip. The element around it holds the place and is never scaled, since
 * CSS applies `scale` outside `transform` and would pull the place towards the window's corner too.
 */
export const CURSOR_SCRIPT = `(() => {
  const place = () => {
    if (document.getElementById("media-pointer") || !document.body) return;
    const pointer = document.createElement("div");
    pointer.id = "media-pointer";
    pointer.style.cssText = "position:fixed;left:-3px;top:-2px;width:22px;height:22px;pointer-events:none;z-index:2147483647;transform:translate(-100px,-100px);filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))";
    pointer.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 17 L7 13.5 L9.6 19.5 L12.2 18.4 L9.6 12.6 L15 12.4 Z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
    const picture = pointer.firstElementChild;
    picture.style.cssText = "display:block;transform-origin:3px 2px;transition:scale 80ms";
    document.body.appendChild(pointer);
    addEventListener("mousemove", (event) => { pointer.style.transform = "translate(" + event.clientX + "px," + event.clientY + "px)"; }, true);
    addEventListener("mousedown", () => { picture.style.scale = "0.85"; }, true);
    addEventListener("mouseup", () => { picture.style.scale = "1"; }, true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", place); else place();
})()`;

/**
 * How long a glide of the pointer takes, in steps of one frame.
 */
const GLIDE_STEPS = 28;

/**
 * Waits `milliseconds`.
 */
export function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Waits until `offsetMs` after `startedAt`, or not at all when that moment has passed.
 */
export function holdUntil(startedAt: number, offsetMs: number): Promise<void> {
  return wait(holdMilliseconds(startedAt, offsetMs, Date.now()));
}

/**
 * How long a control may take to have a place on the page, in milliseconds.
 */
const PLACE_WAIT_MS = 15_000;

/**
 * How long a person waits for a control to stand still before pressing it where it is.
 */
const REST_WAIT_MS = 5_000;

/**
 * How often in a row a control is found in the same place before it is taken to stand still.
 */
const STILL_LOOKS = 2;

/**
 * The most a control's middle is off by, in pixels, and still in the same place.
 */
const SAME_PLACE = 0.5;

/**
 * Two frames of the page, so a control that moves has moved between two looks however slowly the
 * page draws. A page that draws nothing at all is not waited for.
 */
const NEXT_FRAMES = `new Promise((done) => {
  setTimeout(done, 500);
  requestAnimationFrame(() => requestAnimationFrame(done));
}).then(() => null)`;

/**
 * A place on the page.
 */
interface Place {
  readonly x: number;
  readonly y: number;
}

/**
 * Whether two places are the same to a person.
 */
function samePlace(one: Place, other: Place): boolean {
  return Math.abs(one.x - other.x) <= SAME_PLACE && Math.abs(one.y - other.y) <= SAME_PLACE;
}

/**
 * The middle of `target` as it is now, or null when it is not to be seen.
 */
async function placeOf(target: MediaLocator): Promise<Place | null> {
  const box = await target.first().boundingBox();
  return box === null ? null : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * How long a control that was there a moment ago has to say where it is, in milliseconds. The browser
 * itself looks for one that is gone for 30 seconds, and then fails.
 */
const GONE_MS = 2_000;

/**
 * Where `target` is now, or null when it is gone, also when it goes between the two questions.
 */
async function placeIfThere(target: MediaLocator): Promise<Place | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gone = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), GONE_MS);
  });
  try {
    return await Promise.race([
      isShowing(target).then((there) => there ? placeOf(target) : null),
      gone,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The part of a page that pointing at something needs.
 */
export interface PointedPage {
  readonly evaluate: MediaPage["evaluate"];
  readonly mouse: Pick<MediaPage["mouse"], "move">;
}

/**
 * The middle of `target` once a person can see it, looked for as long as `forMs`. A control that is
 * drawn again between being seen and being measured has no place for a moment, and a person looks
 * again. Fails when it never has one, by the browser's own time limit when the control is gone.
 */
export async function middleOf(
  target: MediaLocator,
  forMs: number = PLACE_WAIT_MS,
): Promise<Place> {
  const end = performance.now() + forMs;
  while (true) {
    const left = Math.max(1, end - performance.now());
    await target.first().waitFor({ state: "visible", timeout: left });
    const middle = await placeOf(target);
    if (middle !== null) return middle;
    if (performance.now() >= end) {
      throw new IOError({ message: "the control to press has no place on the page" });
    }
    await wait(50);
  }
}

/**
 * The middle of `target` once it stands still. A panel that slides in passes places where it is
 * gone again before a hand gets there, some of them off the page (#4536). One that never stands
 * still within `forMs`, or goes away meanwhile, is taken where it was last seen.
 */
export async function restingMiddleOf(
  page: Pick<PointedPage, "evaluate">,
  target: MediaLocator,
  forMs: number = REST_WAIT_MS,
): Promise<Place> {
  let seen = await middleOf(target);
  const end = performance.now() + forMs;
  for (let still = 0; still < STILL_LOOKS && performance.now() < end;) {
    await page.evaluate<null>(NEXT_FRAMES);
    const now = await placeIfThere(target);
    if (now === null) break;
    still = samePlace(now, seen) ? still + 1 : 0;
    seen = now;
  }
  return seen;
}

/**
 * Glides the pointer to the middle of `target` in small steps, so the recording shows it travel. It
 * waits for a control that is on its way in, and never follows one that stood still and then jumps:
 * a person who is already pressing hits what is there now, and a scenario has to fail for that.
 */
export async function glideTo(page: PointedPage, target: MediaLocator): Promise<void> {
  const middle = await restingMiddleOf(page, target);
  await page.mouse.move(middle.x, middle.y, { steps: GLIDE_STEPS });
  await wait(220);
}

/**
 * Glides to `target` and presses it with the mouse.
 */
export async function press(page: MediaPage, target: MediaLocator): Promise<void> {
  await glideTo(page, target);
  await page.mouse.down();
  await wait(70);
  await page.mouse.up();
}

/**
 * Types `words` into the focused field at a person's pace.
 */
export async function typeSlowly(page: MediaPage, words: string): Promise<void> {
  await page.keyboard.type(words, { delay: 48 });
}

/**
 * Whether anything on the page matches `locator`.
 */
export async function isShowing(locator: MediaLocator): Promise<boolean> {
  return (await locator.count()) > 0;
}

/**
 * One shot's page: the page, its bridge to the core, the demo vault and when the recording began.
 */
export interface OpenShot {
  readonly page: MediaPage;
  readonly bridge: CoreBridge;
  readonly demo: DemoVault;
  /**
   * The time the recording began, as `Date.now()` reads it.
   */
  readonly recordingStartedAt: number;
  /**
   * A session with the page's devtools, for a screencast at the page's own pixel density.
   */
  devtools(): Promise<MediaDevtools>;
  /**
   * Ends the recording and answers the path of the raw video, or null when none was recorded.
   */
  finish(rawName: string): Promise<string | null>;
}

/**
 * What a shot needs of the run: the browser, the app's address, the scripted model's address and
 * the folder demo vaults are made in.
 */
export interface ShotRun {
  readonly browser: MediaBrowser;
  readonly origin: string;
  readonly modelAddress: string;
  readonly vaultFolder: string;
  readonly videoFolder: string;
  /**
   * Told of each demo vault a shot makes, so the scripted model can name its board.
   */
  readonly onVault: (demo: DemoVault) => void;
  /**
   * The scripted provider's id once it is set up, kept for the run's later vaults.
   */
  readonly provider: { id: string | null };
}

/**
 * Makes a fresh demo vault from a window of its own that is then closed, so the page a shot works in
 * starts with no history of its own: the person's Undo and a turn's Undo then see only what the
 * shot does. With `grouped` the ideas are already sorted into their frames.
 */
async function seedVault(
  run: ShotRun,
  grouped: boolean,
  seed: SeedHook | undefined,
): Promise<DemoVault> {
  const context = await run.browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 1,
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    await page.goto(run.origin, { waitUntil: "load" });
    await page.waitForFunction(
      "window.bindings && typeof window.bindings.notoriousRequest === 'function'",
    );
    const bridge = new CoreBridge(page);
    const location = `${run.vaultFolder}/${Date.now()}`;
    await Deno.mkdir(location, { recursive: true });
    const demo = await makeDemoVault(bridge, location, run.modelAddress, run.provider);
    run.onVault(demo);
    if (grouped) await bridge.boardRun(demo.heroBoard, groupingCommands());
    if (seed !== undefined) await seed(bridge, demo);
    return demo;
  } finally {
    await context.close();
  }
}

/**
 * Makes more of the demo vault in the seeding window: the bridge to the core and the vault made.
 */
export type SeedHook = (bridge: CoreBridge, demo: DemoVault) => Promise<void>;

/**
 * How a shot opens: whether it records, the pixel density of its window, whether the ideas start
 * grouped, more to seed, and the scale of the recorded video (its pixels per window pixel, which
 * is `scale` unless it says otherwise).
 */
export interface OpenOptions {
  readonly record: boolean;
  readonly scale: number;
  readonly grouped?: boolean;
  readonly seed?: SeedHook;
  readonly videoScale?: number;
  /**
   * The window's size in CSS pixels when a shot wants a smaller one than the standard window, so
   * its whole picture is the part in use and the app's own text reads larger in a small panel.
   */
  readonly viewport?: Viewport;
}

/**
 * A window's size in CSS pixels.
 */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/**
 * The size of the recorded video: the window at `videoScale` pixels per window pixel.
 */
function videoSize(options: OpenOptions): { readonly width: number; readonly height: number } {
  const factor = options.videoScale ?? 1;
  return { width: WINDOW.width * factor, height: WINDOW.height * factor };
}

/**
 * Opens a page for one shot: a fresh demo vault made in a window of its own, then a fresh context
 * (recording when `record` is true, at twice the pixel density when `scale` is 2) on the app. The
 * returned `recordingStartedAt` is when the context began, so a shot can cut away what came before.
 */
export async function openShot(run: ShotRun, options: OpenOptions): Promise<OpenShot> {
  // The vault is seeded in a window of its own, so the recorded window starts with no history.
  const demo = await seedVault(run, options.grouped === true, options.seed);
  const recordingStartedAt = Date.now();
  const context = await run.browser.newContext({
    viewport: options.viewport ?? WINDOW,
    deviceScaleFactor: options.scale,
    colorScheme: "light",
    ...(options.record
      ? {
        recordVideo: Object.fromEntries([["dir", run.videoFolder], ["size", videoSize(options)]]),
      }
      : {}),
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => printError(`page error: ${error.message}`));
  await context.addInitScript(CURSOR_SCRIPT);
  await page.goto(run.origin, { waitUntil: "load" });
  await page.waitForFunction(
    "window.bindings && typeof window.bindings.notoriousRequest === 'function'",
  );
  return {
    page,
    bridge: new CoreBridge(page),
    demo,
    recordingStartedAt,
    devtools: () => context.newCDPSession(page),
    async finish(rawName: string): Promise<string | null> {
      const video = page.video();
      await page.close();
      const path = video === null ? null : `${run.videoFolder}/${rawName}.raw.webm`;
      if (video !== null && path !== null) await video.saveAs(path);
      await context.close();
      return path;
    },
  };
}

/**
 * Opens the board named `name` from Home, as a person presses its card, and waits for its blocks.
 */
export async function openBoard(page: MediaPage, name: string): Promise<void> {
  const card = page.getByText(name, { exact: true });
  await card.first().waitFor({ state: "visible", timeout: 30_000 });
  await card.first().click();
  await page.waitForFunction(
    "document.querySelectorAll('[aria-label=\"Fit to screen\"]').length > 0",
    undefined,
    { timeout: 30_000 },
  );
  await wait(1200);
}

/**
 * Puts the page as every shot starts: the hint about scrolling away, the sidebar closed, the chat
 * at the side of the board and the board fitted to what is left of the window.
 */
export async function prepareChrome(
  page: MediaPage,
  withChat: boolean,
  viewport: Viewport = WINDOW,
): Promise<void> {
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  if (await isShowing(dismiss)) await dismiss.first().click();
  // The sidebar's own button says whether it is open; it closes it, and the board gets the room.
  const open = await page.evaluate<boolean>(
    "document.querySelector('[aria-label=\"Navigation\"]')?.getAttribute('aria-expanded') === 'true'",
  );
  if (open) {
    await page.getByRole("button", { name: "Navigation" }).click();
    await wait(700);
  }
  if (withChat) {
    await page.keyboard.press("Control+j");
    await wait(700);
    const dock = page.getByRole("button", { name: "Dock to the side" });
    if (await isShowing(dock)) await dock.first().click();
    await wait(1000);
  }
  if (viewport.width < WINDOW.width) {
    // In a small window the ask bar over the board's foot covers the button, so the fit is asked
    // for through the button's own handler.
    await page.evaluate("document.querySelector('[aria-label=\"Fit to screen\"]')?.click()");
  } else {
    await page.getByRole("button", { name: "Fit to screen" }).click();
  }
  await wait(1200);
  await page.evaluate(
    "document.activeElement instanceof HTMLElement && document.activeElement.blur()",
  );
  // The pointer waits over the chat when there is one, so no block shows a hover.
  await page.mouse.move(withChat ? viewport.width - 200 : viewport.width / 2, viewport.height / 2);
}
