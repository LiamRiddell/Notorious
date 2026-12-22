/**
 * @module
 * The content actor's change stream to search (#1675): a hosted document's entries are posted as
 * it opens, a burst of edits is read once after a pause, the same state is never posted twice, a
 * slower earlier read never posts over a later one, a closed document or feed posts nothing, and a
 * reader that throws is logged and posts nothing. The version names the state, the same for the
 * same state.
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import {
  applyContentEdits,
  type ContentTypePart,
  createContentDocument,
  DOCUMENT_ENTRY_KEY,
  joinContentType,
} from "@notorious/model";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { FIXTURE_CARDS } from "#content-document";
import { ContentSearchFeed, contentVersionName, type SearchEntriesNotice } from "../module.ts";

joinContentType("timers", FIXTURE_CARDS);

const DOCUMENT = "01JD0000000000000000000001";

/**
 * A hosted document of the card fixture, and a way to type into its title.
 */
function hosted() {
  const document = createContentDocument(FIXTURE_CARDS, 1);
  // The fixture's title starts as "Cards".
  let typed = "Cards";
  // Each call adds to the title's end, as typing does.
  const type = (insert: string) => {
    applyContentEdits(document, FIXTURE_CARDS, [{
      operation: "text",
      root: "title",
      changes: [{ retain: typed.length }, { insert }],
    }]);
    typed += insert;
  };
  return { fed: { document, type: FIXTURE_CARDS.type }, type, document };
}

/**
 * Waits `ms` milliseconds.
 */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

Deno.test("content search feed: an opened document's entries are posted, named by its state", async () => {
  const posted: SearchEntriesNotice[] = [];
  const feed = new ContentSearchFeed((notice) => posted.push(notice), 10);
  const { fed, type, document } = hosted();
  type("harbor budget");
  await feed.now(DOCUMENT, fed);
  assertEquals(posted.length, 1);
  const [notice] = posted;
  assert(notice !== undefined);
  assertEquals(notice.document, DOCUMENT);
  assertEquals(notice.entries.map((entry) => entry.key), [DOCUMENT_ENTRY_KEY]);
  assert(notice.entries[0]?.text.includes("harbor budget"));
  assertMatch(notice.version, /^v\.[0-9a-f]{64}$/);
  assertEquals(
    notice.version,
    await contentVersionName(document.version()),
    "the same state, the same name",
  );
  // Read again at the same state: nothing new is posted.
  await feed.now(DOCUMENT, fed);
  assertEquals(posted.length, 1);
  feed.close();
});

Deno.test("content search feed: a burst of edits is read once after the pause", async () => {
  const posted: SearchEntriesNotice[] = [];
  const feed = new ContentSearchFeed((notice) => posted.push(notice), 20);
  const { fed, type } = hosted();
  for (const letter of "harbor") {
    type(letter);
    feed.changed(DOCUMENT, fed);
  }
  assertEquals(posted, [], "nothing while the typing goes on");
  await pause(80);
  assertEquals(posted.length, 1, "one read for the burst");
  assert(posted[0]?.entries[0]?.text.includes("harbor"));
  feed.close();
});

Deno.test("content search feed: a closed document or feed posts nothing more", async () => {
  const posted: SearchEntriesNotice[] = [];
  const feed = new ContentSearchFeed((notice) => posted.push(notice), 10);
  const { fed, type } = hosted();
  type("one");
  feed.changed(DOCUMENT, fed);
  feed.forget(DOCUMENT);
  await pause(40);
  assertEquals(posted, [], "the pending read went with the document");
  feed.changed(DOCUMENT, fed);
  feed.close();
  await pause(40);
  feed.changed(DOCUMENT, fed);
  await feed.now(DOCUMENT, fed);
  assertEquals(posted, [], "a closed feed posts nothing");
});

Deno.test("content search feed: a slower earlier read never posts over a later one", async () => {
  const posted: SearchEntriesNotice[] = [];
  const feed = new ContentSearchFeed((notice) => posted.push(notice), 10);
  const { fed, type } = hosted();
  type("first");
  const earlier = feed.now(DOCUMENT, fed);
  type(" second");
  const later = feed.now(DOCUMENT, fed);
  await Promise.all([earlier, later]);
  assertEquals(posted.length, 1);
  assert(posted[0]?.entries[0]?.text.includes("first second"));
  feed.close();
});

Deno.test("content search feed: a reader that throws is logged, and its document posts no entries", async () => {
  const broken: ContentTypePart = {
    ...FIXTURE_CARDS,
    type: "brokenFeedCards",
    searchText: () => {
      throw new TypeError("a broken reader");
    },
  };
  joinContentType("timers", broken);
  const posted: SearchEntriesNotice[] = [];
  const feed = new ContentSearchFeed((notice) => posted.push(notice), 10);
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    await feed.now(DOCUMENT, { document: createContentDocument(broken, 1), type: broken.type });
  } finally {
    unroute();
  }
  // The core's reader logs the plugin's failure and answers no entries: nothing to find, posted.
  assertEquals(posted.length, 1);
  assertEquals(posted[0]?.entries, []);
  assertEquals(lines.length, 1);
  // A type no plugin registers reads as no entries, whatever its name.
  for (const name of ["__proto__", "constructor", "nobodysType"]) {
    const other = new ContentSearchFeed((notice) => posted.push(notice), 10);
    await other.now(`01JD000000000000000000000${posted.length % 10}`, {
      document: createContentDocument(FIXTURE_CARDS, 1),
      type: name,
    });
    assertEquals(posted.at(-1)?.entries, [], name);
    other.close();
  }
  feed.close();
});
