/**
 * @module
 * The browser the check drives, as the small interface the core owns: open a page at a size, go
 * to an address and wait until it is drawn, run a script, press a key, move and press the pointer,
 * and take a picture. The core never imports a browser library; an adapter implements this over
 * Playwright, Puppeteer or anything else (`adapters/notorious/browser.ts` uses the repository's
 * own Playwright install).
 */
import { IOError, isNotoriousError } from "./validation.ts";

/**
 * One page of the browser.
 */
export interface CheckPage {
  /**
   * Goes to `url` and resolves once the page is drawn and settled.
   */
  open(url: string): Promise<void>;
  /**
   * Runs `script` in the page and answers its value, as an outside value.
   */
  evaluate(script: string): Promise<unknown>;
  pressKey(key: string): Promise<void>;
  pointerMove(x: number, y: number): Promise<void>;
  pointerDown(): Promise<void>;
  pointerUp(): Promise<void>;
  /**
   * Writes a PNG of the viewport to `path`.
   */
  screenshot(path: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * The browser: a source of pages at a given viewport size.
 */
export interface CheckBrowser {
  newPage(viewport: { readonly w: number; readonly h: number }): Promise<CheckPage>;
  close(): Promise<void>;
}

/**
 * `work`'s value, with a failure of the browser library answered as an `IOError` naming `what`
 * (the library's error kept as its cause); the check's own typed errors pass through as they are.
 */
export async function browserCall<Value>(what: string, work: () => Promise<Value>): Promise<Value> {
  try {
    return await work();
  } catch (error) {
    if (isNotoriousError(error)) throw error;
    throw new IOError({ message: `${what} failed in the browser`, cause: error });
  }
}
