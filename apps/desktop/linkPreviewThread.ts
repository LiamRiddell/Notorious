/**
 * @module
 * Fetching a web page's preview for the core (ADR-0433). The core worker reaches no network beyond
 * this computer, so the shell host starts a link preview worker for each fetch, fenced to the one
 * host the address names on port 443 and nothing else, with nothing to read but its own code and
 * nothing to write, and hands back what it answers for the core to read again. A page's tags and
 * its picture are two fetches in two workers, each fenced to its own host: a page never reaches
 * the picture's host, and the picture's fetch never reaches the page's.
 *
 * The host never fetches. It checks the address as a preview address (`previewTarget`) before it
 * starts a worker, so an address that is not https on port 443 to a public host starts nothing.
 * At most `MAX_LINK_PREVIEW_WORKERS` run at once; a further fetch waits its turn.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Page as Worker fenced to the page's host
 *   participant Picture as Worker fenced to the picture's host
 *   Core->>Host: link.preview (address)
 *   Host->>Host: previewTarget(address)
 *   Host->>Page: link.preview.page
 *   Page-->>Host: title, description, picture address
 *   Host->>Host: previewTarget(picture address)
 *   Host->>Picture: link.preview.picture
 *   Picture-->>Host: checked bytes
 *   Host-->>Core: the preview, read again by the core
 * ```
 */
import {
  LINK_PREVIEW_WORKER_URL,
  type RunningThread,
  startThread,
  type ThreadSpecification,
} from "@notorious/core";
import { previewTarget } from "@notorious/protocol/linkPreview";
import { ArgumentError, LimitExceededError, NotSupportedError } from "@notorious/validation/errors";

/**
 * The most link preview workers that run at once; a further fetch waits its turn.
 */
export const MAX_LINK_PREVIEW_WORKERS = 3;

/**
 * How long the host waits for one worker, a little more than the worker's own limit.
 */
export const LINK_PREVIEW_WORKER_TIMEOUT_MS = 15_000;

/**
 * The link preview worker for one host: it may reach that host on port 443 and read nothing but
 * its own code. It belongs to the shell host, the one thread that may grant the network beyond
 * this computer.
 */
export function linkPreviewThread(host: string): ThreadSpecification {
  return {
    role: "preview",
    module: LINK_PREVIEW_WORKER_URL,
    access: () => ({ read: [], write: [], net: [`${host}:443`] }),
  };
}

/**
 * Starts the link preview worker for `host`; the tests pass their own.
 */
export type LinkPreviewStarter = (host: string) => Promise<RunningThread>;

/**
 * The most fetches waiting for a turn; one past it is refused (security review L4).
 */
export const MAX_LINK_PREVIEW_WAITING = 50;

/**
 * The most fetches from one host within `HOST_WINDOW_MS`; one past it is refused.
 */
export const MAX_HOST_FETCHES = 6;

/**
 * The window `MAX_HOST_FETCHES` is counted over, in milliseconds.
 */
export const HOST_WINDOW_MS = 60_000;

/**
 * Web page previews as the host fetches them: each fetch in its own worker fenced to its host, at
 * most MAX_LINK_PREVIEW_WORKERS at once and MAX_LINK_PREVIEW_WAITING waiting, one at a time to a
 * host and at most MAX_HOST_FETCHES to a host a minute, and one fetch shared by every request for
 * the same address while it runs.
 */
export class LinkPreviewFetcher {
  readonly available: boolean;
  readonly #start: LinkPreviewStarter;
  readonly #now: () => number;
  readonly #waiting: Array<() => void> = [];
  readonly #running = { count: 0 };
  readonly #shared = new Map<string, Promise<unknown>>();
  readonly #hostTurns = new Map<string, Promise<void>>();
  readonly #hostTimes = new Map<string, number[]>();

  constructor(available: boolean, start?: LinkPreviewStarter, now: () => number = Date.now) {
    this.available = available;
    this.#now = now;
    this.#start = start ??
      ((host) => startThread(linkPreviewThread(host), { vault: "", searchIndex: "" }));
  }

  /**
   * The page's tags, then its picture's bytes when it names one, unread, for the core to read
   * again; rejects with why when the page could not be fetched or its address may not be. A
   * picture that could not be fetched is left out, never the page. A second request for the same
   * address while the first runs shares its answer.
   */
  fetch(href: string, timeoutMs: number = LINK_PREVIEW_WORKER_TIMEOUT_MS): Promise<unknown> {
    const key = previewTarget(href)?.href ?? href;
    const running = this.#shared.get(key);
    if (running !== undefined) return running;
    const fetched = this.#fetchPreview(href, timeoutMs).finally(() => this.#shared.delete(key));
    this.#shared.set(key, fetched);
    return fetched;
  }

  /**
   * The page and then its picture, each asked of its own worker.
   */
  async #fetchPreview(href: string, timeoutMs: number): Promise<unknown> {
    const page = await this.#ask("link.preview.page", href, timeoutMs);
    const pictureHref = page["picture"];
    if (typeof pictureHref !== "string" || previewTarget(pictureHref) === null) {
      return { title: page["title"], description: page["description"], picture: null };
    }
    let picture: unknown = null;
    try {
      picture = (await this.#ask("link.preview.picture", pictureHref, timeoutMs))["picture"];
    } catch (error) {
      // A picture the host could not fetch leaves the page's title and description standing.
      if (!(error instanceof Error)) throw error;
      picture = null;
    }
    return { title: page["title"], description: page["description"], picture };
  }

  /**
   * One message to a worker fenced to `href`'s host, started for it and closed after it, once the
   * host's own turn and a free slot come.
   */
  async #ask(
    type: "link.preview.page" | "link.preview.picture",
    href: string,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    if (!this.available) {
      throw new NotSupportedError({ message: "link previews can't be fetched here" });
    }
    const target = previewTarget(href);
    if (target === null) {
      throw new ArgumentError({
        message: "that link may not be fetched for a preview",
        context: { argument: "href" },
      });
    }
    // The host's minute count first, then its own turn, then a free slot: a site that is asked
    // too often is refused before it waits, and two fetches never reach one site at once.
    this.#countHost(target.hostname);
    const release = await this.#hostTurn(target.hostname);
    try {
      await this.#turn();
      let thread: RunningThread | undefined;
      try {
        thread = await this.#start(target.hostname);
        return await thread.channel.call({ type, href: target.href }, [], timeoutMs);
      } finally {
        thread?.channel.close();
        this.#running.count -= 1;
        this.#waiting.shift()?.();
      }
    } finally {
      release();
    }
  }

  /**
   * Counts a fetch to `host`, refusing one past MAX_HOST_FETCHES within HOST_WINDOW_MS.
   */
  #countHost(host: string): void {
    const now = this.#now();
    const recent = (this.#hostTimes.get(host) ?? []).filter((at) => now - at < HOST_WINDOW_MS);
    if (recent.length >= MAX_HOST_FETCHES) {
      throw new LimitExceededError({
        message: "too many previews asked of one site",
        context: { limit: MAX_HOST_FETCHES },
      });
    }
    recent.push(now);
    this.#hostTimes.set(host, recent);
  }

  /**
   * Waits until no other fetch to `host` runs; answers how to let the next one go.
   */
  async #hostTurn(host: string): Promise<() => void> {
    const before = this.#hostTurns.get(host) ?? Promise.resolve();
    let release = () => {};
    const mine = new Promise<void>((resolve) => (release = resolve));
    const chained = before.then(() => mine);
    this.#hostTurns.set(host, chained);
    await before;
    return () => {
      release();
      if (this.#hostTurns.get(host) === chained) this.#hostTurns.delete(host);
    };
  }

  /**
   * Waits for a free slot, refusing past MAX_LINK_PREVIEW_WAITING waiting.
   */
  async #turn(): Promise<void> {
    if (this.#running.count >= MAX_LINK_PREVIEW_WORKERS) {
      if (this.#waiting.length >= MAX_LINK_PREVIEW_WAITING) {
        throw new LimitExceededError({
          message: "too many previews are waiting",
          context: { limit: MAX_LINK_PREVIEW_WAITING },
        });
      }
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    this.#running.count += 1;
  }
}
