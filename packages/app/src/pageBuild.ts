/**
 * @module
 * Keeps the page on the build the core serves (ADR-0047). The page carries its own build in a
 * `<meta>` element beside its script; the core says which build it serves on the app topic,
 * right after the app's snapshot and again whenever the bundle is rebuilt. A page from another
 * build tells the person and reloads, rather than talking to a core whose messages it no longer
 * matches and failing on the next click.
 */
import { APP_BUILD, PAGE_BUILD_META } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { type PageEvent, readEventData } from "./bridge.ts";

/**
 * How long the notice shows before the page reloads, in milliseconds.
 */
export const RELOAD_DELAY_MS = 1_500;

/**
 * What the build watch needs from the page around it.
 */
export interface BuildHost {
  /**
   * The page's own build, or null when it carries none (a story, a test), which never reloads.
   */
  readonly build: string | null;
  /**
   * Tells the person the window is about to reload (the reload toast).
   */
  announce(): void;
  /**
   * Reloads the page after `milliseconds`.
   */
  reloadAfter(milliseconds: number): void;
}

/**
 * The part of a document the build is read from.
 */
export interface BuildDocument {
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
}

/**
 * Reads the build a document carries in its build `<meta>` element, or null when it has none
 * or it is not a build id.
 */
export function documentBuild(document: BuildDocument | null | undefined): string | null {
  const meta = document?.querySelector(`meta[name="${PAGE_BUILD_META}"]`);
  const read = check(APP_BUILD, { build: meta?.getAttribute("content") });
  return read.ok ? read.value.build : null;
}

/**
 * Hears the app topic's build events and reloads the page once when the core serves another
 * build.
 */
export class BuildWatch {
  readonly #host: BuildHost;
  #reloading = false;

  constructor(host: BuildHost) {
    this.#host = host;
  }

  /**
   * Whether a reload is on its way.
   */
  get reloading(): boolean {
    return this.#reloading;
  }

  /**
   * Hears one app event; answers true when it started a reload. Any event but a readable
   * `app.build` for another build changes nothing.
   */
  hear(event: PageEvent): boolean {
    if (event.name !== "app.build" || this.#reloading || this.#host.build === null) return false;
    const served = readEventData(APP_BUILD, event)?.build;
    if (served === undefined || served === this.#host.build) return false;
    this.#reloading = true;
    this.#host.announce();
    this.#host.reloadAfter(RELOAD_DELAY_MS);
    return true;
  }
}
