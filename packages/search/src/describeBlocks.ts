/**
 * @module
 * What a `search.describe` answers (ADR-0478): the title and the start of the text of the blocks a
 * page's results show, read from a board's history exactly as the index reads a block, so a
 * result's text is the text that was searched. It reads the history it is given and changes
 * nothing in the index; the host answers it at once, never behind a board being read.
 *
 * A request with no history asks only for the words the worker still holds (ADR-0501): the blocks
 * it holds current words of are answered, the others are named in `missing`, and the caller asks
 * again with the history for those. A history read fills what is held, at the version it read.
 */
import { CrdtError, type CrdtVersion, cutWhole, freeInTurn, SchemaError } from "@notorious/model";
import { logFailure } from "@notorious/validation/errorReports";
import type { DescribeCache } from "./describeCache.ts";
import {
  type ErrorReply,
  errorReply,
  MAX_SEARCH_DESCRIBED_TEXT,
  type SearchDescribeReply,
  type SearchDescribeRequest,
} from "@notorious/protocol";
import { readBoardState, searchBlockOf, searchConnectorsOf, tagNamesOf } from "./boardText.ts";

/**
 * The answer to `request`: each block asked for that the board still holds with its title and its
 * text cut on a whole character, or an error reply when the history is no board (a board of a
 * newer Notorious is named as such).
 */
export function describeReply(
  request: SearchDescribeRequest,
  cache: Pick<DescribeCache, "get" | "set">,
  version: CrdtVersion | null,
): SearchDescribeReply | ErrorReply {
  const state = request.state;
  if (state === undefined) return cachedReply(request, cache, version);
  let read: ReturnType<typeof readBoardState>;
  const started = performance.now();
  try {
    read = readBoardState(state, null);
  } catch (error) {
    if (error instanceof SchemaError && error.problem === "newer_schema") {
      return errorReply(request.id, "newer_format", "the board is from a newer Notorious");
    }
    if (!(error instanceof CrdtError) && !(error instanceof SchemaError)) throw error;
    return errorReply(
      request.id,
      "invalid_message",
      `the board could not be read: ${error.message}`,
    );
  }
  const imported = performance.now();
  const tagNames = tagNamesOf(read.board);
  const connectors = new Map(searchConnectorsOf(read.board).map((entry) => [entry.id, entry]));
  const blocks = request.blocks.flatMap((id) => {
    // A block is read as the index reads it; a connector by its labels; a block gone, not at all.
    const block = read.board.block(id);
    const entry = block === undefined ? connectors.get(id) : searchBlockOf(block, tagNames);
    if (entry === undefined) return [];
    return [{ id, title: entry.title, text: cutWhole(entry.text, MAX_SEARCH_DESCRIBED_TEXT) }];
  });
  freeInTurn(read.board);
  keepWords(cache, request.board, read.version, blocks);
  const workerMs = { import: imported - started, read: performance.now() - imported };
  return { type: "search.describe.answer", id: request.id, blocks, workerMs };
}

/**
 * Holds the words just read, at the version of the history they were read from. A cache that
 * fails to take them is logged and the answer goes on: it is the faster way, never the only one.
 */
function keepWords(
  cache: Pick<DescribeCache, "set">,
  board: string,
  version: CrdtVersion,
  blocks: readonly { readonly id: string; readonly title: string; readonly text: string }[],
): void {
  try {
    for (const block of blocks) cache.set(board, block.id, version, block.title, block.text);
  } catch (error) {
    logFailure(error);
  }
}

/**
 * The answer to a request with no history: the blocks the cache holds current words of, and the
 * rest named in `missing`. `version` is the version the index holds the board at now, null when it
 * holds none or is not settled, so nothing is served; a cache that fails is logged and every
 * block is missing, which the caller answers by sending the history.
 */
function cachedReply(
  request: SearchDescribeRequest,
  cache: Pick<DescribeCache, "get">,
  version: CrdtVersion | null,
): SearchDescribeReply {
  const blocks: { id: string; title: string; text: string }[] = [];
  const missing: string[] = [];
  try {
    for (const id of request.blocks) {
      const held = cache.get(request.board, id, version);
      if (held === undefined) missing.push(id);
      else blocks.push({ id, title: held.title, text: held.text });
    }
  } catch (error) {
    logFailure(error);
    return {
      type: "search.describe.answer",
      id: request.id,
      blocks: [],
      missing: [...request.blocks],
    };
  }
  return { type: "search.describe.answer", id: request.id, blocks, missing };
}
