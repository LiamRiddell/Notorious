/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The search worker (ADR-0146): it holds the vault's search index (`SearchIndex`, ADR-0145) in
 * memory and answers the `search.*` requests in `@notorious/protocol` (search.ts), read field by
 * field, besides the core's pings. The core hands it each board's history as bytes and each
 * change's blocks. Given this device's search index folder (`search.start`), it keeps each
 * board's entries there and loads them back after a restart (ADR-0154); it may touch no other
 * folder.
 */
import { isSearchRequestType, readMessageId, serveWorker } from "@notorious/protocol";
import { SearchHost } from "./searchHost.ts";

const host = new SearchHost((reply) => self.postMessage(reply));

serveWorker("search", self, (data) => {
  if (!isSearchRequestType(data)) return false;
  host.receive(data, readMessageId(data));
  return true;
});
