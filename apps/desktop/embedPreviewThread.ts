/**
 * @module
 * Fetching the title and thumbnail of a video link for the core (#182, ADR-0268). The core worker
 * reaches no network beyond this computer, so when it asks for a preview the shell host starts a
 * preview worker for that one fetch, fenced to the provider's oEmbed host and picture host and
 * nothing else (`embedPreviewHosts`), with nothing to read but its own code and nothing to write,
 * and hands back what it answers. The core reads the answer as a preview again before using it,
 * and asks only while the person has Link previews turned on.
 *
 * The host never fetches. It checks the provider and the video's id against the provider's own
 * pattern before it starts a worker, so a request that is not a listed video starts nothing. At
 * most `MAX_PREVIEW_WORKERS` run at once; a further request waits its turn.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Worker as Preview worker
 *   Core->>Host: embed.preview (provider, video id)
 *   Host->>Host: provider and id checked
 *   Host->>Worker: start, fenced to the provider's two hosts
 *   Host->>Worker: embed.preview.fetch
 *   Worker-->>Host: embed.preview.fetched (title, thumbnail), or why not
 *   Host->>Worker: close
 *   Host-->>Core: the preview, or why not
 * ```
 */
import {
  EMBED_PREVIEW_WORKER_URL,
  type EmbedPreviewSource,
  type RunningThread,
  startThread,
  type ThreadSpecification,
} from "@notorious/core";
import { embedPreviewHosts, type EmbedProvider, isEmbedId } from "@notorious/protocol";
import { ArgumentError, NotSupportedError } from "@notorious/validation/errors";

/**
 * The most preview workers that run at once; a further fetch waits its turn.
 */
export const MAX_PREVIEW_WORKERS = 3;

/**
 * How long the host waits for one worker, a little more than the worker's own limit.
 */
export const PREVIEW_WORKER_TIMEOUT_MS = 15_000;

/**
 * The preview worker for one provider: it may reach that provider's oEmbed host and picture
 * host and read nothing but its own code. It belongs to the shell host, the one thread that may
 * grant the network beyond this computer.
 */
export function previewThread(provider: EmbedProvider): ThreadSpecification {
  return {
    role: "preview",
    module: EMBED_PREVIEW_WORKER_URL,
    access: () => ({ read: [], write: [], net: [...embedPreviewHosts(provider)] }),
  };
}

/**
 * True when this process may reach a host beyond this computer, so it can start a worker that
 * does.
 */
export function previewsAvailable(): boolean {
  return Deno.permissions.querySync({ name: "net", host: "i.ytimg.com" }).state === "granted";
}

/**
 * Starts the preview worker for `provider`; the tests pass their own.
 */
export type PreviewStarter = (provider: EmbedProvider) => Promise<RunningThread>;

/**
 * The video previews as the host fetches them: each fetch in its own fenced worker, at most
 * MAX_PREVIEW_WORKERS at once.
 */
export class EmbedPreviewFetcher implements EmbedPreviewSource {
  readonly available: boolean;
  readonly #start: PreviewStarter;
  readonly #waiting: Array<() => void> = [];
  #running = 0;

  constructor(available: boolean = previewsAvailable(), start?: PreviewStarter) {
    this.available = available;
    this.#start = start ??
      ((provider) => startThread(previewThread(provider), { vault: "", searchIndex: "" }));
  }

  /**
   * The title and thumbnail the worker answered, for the core to read; rejects with why when
   * they could not be fetched, or for a provider or an id that is not a listed video's.
   */
  async fetch(
    provider: EmbedProvider,
    video: string,
    timeoutMs: number = PREVIEW_WORKER_TIMEOUT_MS,
  ): Promise<unknown> {
    if (!this.available) {
      throw new NotSupportedError({ message: "video previews can't be fetched here" });
    }
    if (!isEmbedId(provider, video)) {
      throw new ArgumentError({
        message: "that is not a video this can preview",
        context: { argument: "video" },
      });
    }
    // At most MAX_PREVIEW_WORKERS previews are fetched at once, each in a worker of its own
    // fenced to its provider.
    await this.#turn();
    let thread: RunningThread | undefined;
    try {
      thread = await this.#start(provider);
      const reply = await thread.channel.call(
        { type: "embed.preview.fetch", provider, video },
        [],
        timeoutMs,
      );
      return { title: reply["title"], picture: reply["picture"] };
    } finally {
      thread?.channel.close();
      this.#running -= 1;
      this.#waiting.shift()?.();
    }
  }

  async #turn(): Promise<void> {
    if (this.#running >= MAX_PREVIEW_WORKERS) {
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    this.#running += 1;
  }
}
