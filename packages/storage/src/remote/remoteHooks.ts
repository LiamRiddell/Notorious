/**
 * @module
 * What a remote adapter is opened with besides the settings a person gives (#1447): how it
 * reaches the network, what clock it signs with, and how much of a listing it reads. The sync
 * worker hands over its fenced `fetch`; tests hand over a clock that is off and small listing
 * limits. None of it comes from a person or a server, so it is not read through a schema.
 */
import type { Fetcher } from "./remoteRequest.ts";

/**
 * The parts of a remote adapter a caller may replace.
 */
export interface RemoteHooks {
  /**
   * How requests reach the network; `fetch` when left out.
   */
  readonly fetcher?: Fetcher;
  /**
   * This machine's clock, in milliseconds since 1970; `Date.now` when left out.
   */
  readonly now?: () => number;
  /**
   * The most entries one folder's listing may hold before it is refused whole;
   * `MAX_LISTED_ENTRIES` when left out.
   */
  readonly maxListedEntries?: number;
  /**
   * The largest answer to one listing request, in bytes; `MAX_LISTING_BYTES` when left out.
   */
  readonly maxListingBytes?: number;
}

/**
 * The most entries a folder's listing holds before it is refused whole: far more than a vault
 * folder holds, so only a broken or hostile server reaches it.
 */
export const MAX_LISTED_ENTRIES = 1_000_000;

/**
 * The largest answer to one listing request: an S3 page of 1,000 keys is about 300 KB, and a
 * WebDAV folder answers in one, so 64 MB holds about 200,000 entries.
 */
export const MAX_LISTING_BYTES = 64 * 1024 * 1024;
