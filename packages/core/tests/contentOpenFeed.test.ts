/**
 * What search hears as a content document opens (#1667, ADR-0414 addendum): a document opened
 * exactly as saved is indexed already, by the walk at attach (#2079), so the content worker does not
 * read all of it (which decoded every bucket of a table, 11 MB of WebAssembly memory that never
 * goes back); a state only the crash journal held, a stale or foreign or missing version, still
 * feeds search; and every edit after an open that fed nothing feeds as before. The decision is a
 * pure comparison that fails safe: when it is not certain the versions match, search hears.
 */
import { assert, assertEquals } from "@std/assert";
import { ProtocolError } from "@notorious/protocol";
import { CrdtDocument, createContentDocument, joinContentType } from "@notorious/model";
import { FIXTURE_CARDS } from "#content-fixtures";
import { needsOpenFeed } from "@notorious/collaboration-server";
import { newId } from "@notorious/vault";
import { CONTENT_THREAD, ContentPool } from "../src/contentPool.ts";
import type { ContentSearchEntries } from "../src/contentSearchEntries.ts";
import { startThread } from "../src/threads.ts";
import { eventually } from "#test-kit";

joinContentType("timers", FIXTURE_CARDS);

const FIXTURE_WORKER = new URL("./fixtures/contentFixtureWorker.ts", import.meta.url);
const PERSON = { id: "person", agent: false };

/**
 * A content worker that knows the fixture type, in the content worker's fence.
 */
function startFixtureWorker() {
  return startThread({ ...CONTENT_THREAD, module: FIXTURE_WORKER }, {
    vault: ".",
    searchIndex: ".",
  });
}

/**
 * The vault worker's end of a document's port, keeping and telling kept every batch.
 */
function vaultEnd(): MessagePort {
  const channel = new MessageChannel();
  channel.port1.onmessage = (event) => {
    if (event.data instanceof Uint8Array) channel.port1.postMessage({ kept: 1 });
    else if (typeof event.data?.save?.number === "number") {
      channel.port1.postMessage({ chunked: event.data.save.number });
    }
  };
  return channel.port2;
}

const STATE = createContentDocument(FIXTURE_CARDS, 1).exportSince(null);

/**
 * The version `STATE` is at, as the worker names it when it opens it.
 */
function stateVersion(): Uint8Array {
  const document = CrdtDocument.create();
  document.import(STATE);
  return document.version();
}

/**
 * Opens a document of `STATE` with `saved` and answers what search heard of it within a moment.
 */
async function heardAfterOpen(saved: Uint8Array | null): Promise<ContentSearchEntries[]> {
  const pool = await ContentPool.start(1, startFixtureWorker);
  const heard: ContentSearchEntries[] = [];
  const stop = pool.onSearchEntries((entries) => heard.push(entries));
  try {
    const document = newId();
    await pool.open(newId(), {
      document,
      type: FIXTURE_CARDS.type,
      state: STATE,
      installed: 1,
      floor: 0,
      saved,
      changes: vaultEnd(),
    });
    // A feed at open arrives within a few milliseconds of the open's answer; waiting past the
    // feed's own pause shows that none is coming.
    await new Promise((resolve) => setTimeout(resolve, 600));
    return heard.filter((each) => each.document === document);
  } finally {
    stop();
    pool.close();
  }
}

Deno.test("open feed: a document opened exactly as saved feeds search nothing, and one edit then feeds it", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  const heard: ContentSearchEntries[] = [];
  const stop = pool.onSearchEntries((entries) => heard.push(entries));
  try {
    // Opened exactly as saved: the worker is told the version the state is at.
    const board = newId();
    const document = newId();
    await pool.open(board, {
      document,
      type: FIXTURE_CARDS.type,
      state: STATE,
      installed: 1,
      floor: 0,
      saved: stateVersion(),
      changes: vaultEnd(),
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    assertEquals(heard.filter((each) => each.document === document), [], "nothing at open");
    // One edit afterwards is heard at its new version, so skipping the open lost nothing.
    const token = await pool.grant(document, board, PERSON);
    assert(
      (await pool.edit(token, document, "timers", [
        { operation: "set", root: "cells", key: "k", value: "harbor" },
      ])).ok,
    );
    const edited = await eventually(
      () => heard.find((each) => each.document === document),
      "the edit",
    );
    assert(edited.entries.some((entry) => entry.text.includes("harbor")));
  } finally {
    stop();
    pool.close();
  }
});

Deno.test("open feed: a state only the journal held, or no saved version, feeds search at open", async () => {
  // No saved version given: the worker cannot tell, so search hears.
  assert((await heardAfterOpen(null)).length > 0, "no version");
  // A version older than the state, as after a crash between a save and the journal's replay.
  const behind = CrdtDocument.create();
  assert((await heardAfterOpen(behind.version())).length > 0, "a stale version");
});

Deno.test("open feed: a version of another document feeds search at open", async () => {
  const other = createContentDocument(FIXTURE_CARDS, 1);
  other.commit("x");
  assert((await heardAfterOpen(other.version())).length > 0, "another document's version");
});

Deno.test("open feed: an empty or damaged saved version is refused at the open or feeds, never skipped", async () => {
  for (
    const saved of [new Uint8Array(0), new Uint8Array([1, 2, 3]), new Uint8Array(64).fill(255)]
  ) {
    const outcome = await heardAfterOpen(saved).then(
      (heard) => heard.length > 0 ? "fed" : "skipped",
      (error: unknown) => error instanceof ProtocolError ? "refused" : "failed",
    );
    assert(outcome === "fed" || outcome === "refused", `${saved.byteLength} bytes: ${outcome}`);
  }
});

Deno.test("open feed: the comparison skips only on equal bytes, and fails safe on anything else", () => {
  const version = new Uint8Array([1, 2, 3, 4]);
  assertEquals(needsOpenFeed(new Uint8Array([1, 2, 3, 4]), version), false);
  assertEquals(needsOpenFeed(null, version), true);
  assertEquals(needsOpenFeed(undefined, version), true);
  assertEquals(needsOpenFeed(new Uint8Array(0), version), true);
  assertEquals(needsOpenFeed(new Uint8Array([1, 2, 3]), version), true);
  assertEquals(needsOpenFeed(new Uint8Array([1, 2, 3, 5]), version), true);
  assertEquals(needsOpenFeed(new Uint8Array([1, 2, 3, 4, 5]), version), true);
  // Not bytes at all, from a caller outside the types.
  for (const odd of ["1234", 1234, {}, [1, 2, 3, 4]]) {
    assertEquals(Reflect.apply(needsOpenFeed, undefined, [odd, version]), true);
  }
  // Two empty versions are the same document with nothing in it: nothing to index either way, but
  // an empty saved version is never trusted.
  assertEquals(needsOpenFeed(new Uint8Array(0), new Uint8Array(0)), true);
});
