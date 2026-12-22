/**
 * @module
 * What the core needs to fetch the title and thumbnail of a video link (#182, ADR-0268), and the
 * source that has none. The fetch reaches the network, which the core worker may not: the shell
 * host starts a preview worker fenced to the one provider's oEmbed and picture hosts for each
 * fetch (apps/desktop/embedPreviewThread.ts), and the core reaches it through the host
 * (coreService.ts). A core with no host to ask uses NO_EMBED_PREVIEW_SOURCE.
 */
import { NotSupportedError } from "@notorious/validation/errors";
import type { EmbedProvider } from "@notorious/protocol";

/**
 * The preview worker's module.
 */
export const EMBED_PREVIEW_WORKER_URL: URL = new URL("./embedPreviewWorker.ts", import.meta.url);

/**
 * How long the core waits for the host to answer one fetch; the worker's own limit is shorter.
 */
export const EMBED_PREVIEW_ASK_TIMEOUT_MS = 20_000;

/**
 * Where the core's video previews come from: whether they can be fetched here, and one fetch of
 * a video's title and thumbnail, answered as the preview worker sent it, for the core to read.
 */
export interface EmbedPreviewSource {
  readonly available: boolean;
  /**
   * The preview of the video `video` of `provider`, unread; rejects with why when it could not be
   * fetched.
   */
  fetch(provider: EmbedProvider, video: string, timeoutMs?: number): Promise<unknown>;
  /**
   * Any web page's preview at `href` (ADR-0433), unread, through the host's link preview worker
   * fenced to its one host; left out by a source that fetches no pages.
   */
  fetchPage?(href: string, timeoutMs?: number): Promise<unknown>;
}

/**
 * The source of a core with no host to fetch for it: never available, and every fetch refused by
 * name.
 */
export const NO_EMBED_PREVIEW_SOURCE: EmbedPreviewSource = {
  available: false,
  fetch: () =>
    Promise.reject(new NotSupportedError({ message: "video previews can't be fetched here" })),
};

/**
 * Where the link preview worker's code is (ADR-0433), for the shell host to start it.
 */
export const LINK_PREVIEW_WORKER_URL: URL = new URL("./linkPreviewWorker.ts", import.meta.url);
