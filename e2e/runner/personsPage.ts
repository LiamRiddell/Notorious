/**
 * @module
 * The page of a person who has no browser (#4247): the app's own page bridge over the running
 * core, in a window that keeps its session storage the way WebView2 does on Windows. There each
 * value the page puts in is added to a file in the web view's folder, and a value taken out again
 * leaves its bytes in that file. So what the page hands to the browser can be looked for on disk.
 *
 * ```mermaid
 * flowchart LR
 *   PAGE["Bridge.fromWindow"] -->|"a request"| HOST["the host's queue"]
 *   HOST --> CORE["PageBridge, the real core"]
 *   PAGE -->|"session storage"| FILE["a file that only grows"]
 * ```
 */
import { dirname } from "@std/path";
import { Bridge } from "@notorious/app/coreClient";
import { type AppCore, PageBridge } from "@notorious/core";
import { ScenarioError } from "./gherkin.ts";

/**
 * Session storage that adds every value to the file at `path` and never takes one out of it.
 */
export class GrowingStorage {
  readonly #path: string;
  readonly #values = new Map<string, string>();

  constructor(path: string) {
    this.#path = path;
    Deno.mkdirSync(dirname(path), { recursive: true });
    Deno.writeTextFileSync(path, "");
  }

  /**
   * The value kept under `key`, or null.
   */
  getItem(key: string): string | null {
    return this.#values.get(key) ?? null;
  }

  /**
   * Keeps `value` under `key`, and adds both to the file.
   */
  setItem(key: string, value: string): void {
    this.#values.set(key, value);
    Deno.writeTextFileSync(this.#path, `${key}\n${value}\n`, { append: true });
  }

  /**
   * Forgets the value under `key`. The file still holds it.
   */
  removeItem(key: string): void {
    this.#values.delete(key);
  }
}

/**
 * The page over one core, and the host between them, which outlives a reload of the page.
 */
export class PersonsPage {
  readonly #host: PageBridge;
  readonly #storage: GrowingStorage;
  #queue: (() => void)[] | null = null;
  #load = 0;
  #bridge: Bridge;

  /**
   * Opens the page over `core`, its window writing session storage to the file at `storage`.
   */
  constructor(core: AppCore, storage: string) {
    this.#host = new PageBridge(core);
    this.#storage = new GrowingStorage(storage);
    this.#bridge = this.#loaded();
  }

  /**
   * The bridge of the page as it is loaded now.
   */
  get bridge(): Bridge {
    return this.#bridge;
  }

  /**
   * Keeps what the page sends from now on in the host's queue, so the core has not answered it.
   */
  holdsRequests(): void {
    this.#queue ??= [];
  }

  /**
   * Loads the page again, as a reload does: a new bridge on the same session storage. What the
   * last load sent is still in the host's queue and reaches the core now; its answers reach
   * nobody.
   */
  reloads(): void {
    this.#bridge.stop();
    this.#bridge = this.#loaded();
    const queued = this.#queue ?? [];
    this.#queue = null;
    for (const send of queued) send();
  }

  /**
   * Closes the page.
   */
  close(): void {
    this.#bridge.stop();
    this.#host.close();
  }

  /**
   * One load of the page, started from its window as the app starts it.
   */
  #loaded(): Bridge {
    const load = ++this.#load;
    const bridge = Bridge.fromWindow({
      sessionStorage: this.#storage,
      bindings: {
        notoriousRequest: (message: unknown) => this.#answered(message, load),
        notoriousEvents: (cursor: number) => this.#host.next(cursor),
      },
    });
    if (bridge === undefined) {
      throw new ScenarioError("scenario.invalid", "The page found no core in its window");
    }
    return bridge;
  }

  /**
   * The core's answer to `message`, sent by the page's load `load`. It never comes for a load
   * that has been reloaded since.
   */
  #answered(message: unknown, load: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const send = () => {
        this.#host.receive(message).then((reply) => {
          if (load === this.#load) resolve(reply);
        }, reject);
      };
      if (this.#queue === null) send();
      else this.#queue.push(send);
    });
  }
}
