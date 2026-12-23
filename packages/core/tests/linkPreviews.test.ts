/**
 * @module
 * The web page previews this device keeps (ADR-0433 §9 and §10), each rule by name: a kept preview
 * makes no request again, offline included; only the viewer's own links fetch (`auto`), a link
 * someone else or an agent added reads only what is kept (`cached`), and Link previews off reads
 * nothing; a week-old preview is fetched again while viewed and a refresh asked for fetches at
 * once, neither ever blanking what was kept; the least recently used go past the cache's room;
 * a damaged or forged file is refused and let go; and the files live in their own folder.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { encodeBase64 } from "@std/encoding";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { LINK_PREVIEW_FRESH_MS } from "@notorious/protocol/linkPreview";
import {
  decodeLinkFile,
  encodeLinkFile,
  FolderLinkStore,
  linkFileName,
  LinkPreviews,
  type LinkPreviewSource,
  MemoryLinkStore,
  readReply,
} from "../src/linkPreviews.ts";

/**
 * A 1 by 1 PNG.
 */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

const HREF = "https://example.com/ferries";

/**
 * A source that answers `title` and counts its fetches, or fails while `offline`.
 */
function source(title = "Ferry times") {
  const counts = { fetches: 0, offline: false, title };
  const answer: LinkPreviewSource = {
    available: true,
    fetch: () => {
      counts.fetches++;
      if (counts.offline) return Promise.reject(new Error("the network is down"));
      return Promise.resolve({
        title: counts.title,
        description: "Every sailing",
        picture: { type: "image/png", width: 1, height: 1, data: encodeBase64(PNG) },
      });
    },
  };
  return { answer, counts };
}

Deno.test("link previews: fetched once, then every later view is the kept one with no request, offline too", async () => {
  const { answer, counts } = source();
  let now = 1_000;
  const previews = new LinkPreviews({
    store: new MemoryLinkStore(),
    source: answer,
    now: () => now,
  });
  const first = await previews.view(HREF, "auto", true);
  assertEquals([first?.title, first?.description, first?.site, first?.picture?.type], [
    "Ferry times",
    "Every sailing",
    "example.com",
    "image/png",
  ]);
  assertEquals(counts.fetches, 1);
  now += 60_000;
  counts.offline = true;
  for (const mode of ["auto", "cached"] as const) {
    assertEquals((await previews.view(HREF, mode, true))?.title, "Ferry times", mode);
  }
  assertEquals(counts.fetches, 1, "a kept preview makes no request again");
});

Deno.test("link previews: only the viewer's own links fetch, and off reads nothing at all (review M3)", async () => {
  const { answer, counts } = source();
  const store = new MemoryLinkStore();
  const previews = new LinkPreviews({ store, source: answer });
  // A link someone else or an agent added: what is kept, never a fetch.
  assertEquals(await previews.view(HREF, "cached", true), null);
  assertEquals(counts.fetches, 0);
  // Link previews off: nothing read, nothing fetched, whatever the mode.
  for (const mode of ["cached", "auto", "refresh"] as const) {
    assertEquals(await previews.view(HREF, mode, false), null, mode);
  }
  assertEquals(counts.fetches, 0);
  assertEquals(store.files.size, 0);
  // An address that may not be previewed is never fetched either.
  for (
    const href of [
      "http://example.com/",
      "https://127.0.0.1/",
      "javascript:alert(1)",
      ...PROTOTYPE_WORDS,
      7,
    ]
  ) {
    assertEquals(await previews.view(href, "refresh", true), null, String(href));
  }
  assertEquals(counts.fetches, 0);
});

Deno.test("link previews: a week-old preview is fetched again while viewed, a refresh at once, neither blanking", async () => {
  const { answer, counts } = source();
  let now = 0;
  const previews = new LinkPreviews({
    store: new MemoryLinkStore(),
    source: answer,
    now: () => now,
  });
  await previews.view(HREF, "auto", true);
  counts.title = "New times";
  // Still fresh: kept. Past a week: fetched again on the next view.
  now = LINK_PREVIEW_FRESH_MS - 1;
  assertEquals((await previews.view(HREF, "auto", true))?.title, "Ferry times");
  now = LINK_PREVIEW_FRESH_MS + 1;
  assertEquals((await previews.view(HREF, "auto", true))?.title, "New times");
  assertEquals(counts.fetches, 2);
  // A refresh asked for fetches at once; one that fails answers what was kept, never nothing.
  counts.offline = true;
  assertEquals((await previews.view(HREF, "refresh", true))?.title, "New times");
  assertEquals(counts.fetches, 3);
  // A failure is not asked for again for ten minutes by a view.
  now += LINK_PREVIEW_FRESH_MS + 1;
  await previews.view(HREF, "auto", true);
  await previews.view(HREF, "auto", true);
  assertEquals(counts.fetches, 4);
});

Deno.test("link previews: two views of one address while it is fetched share one fetch", async () => {
  const { answer, counts } = source();
  const previews = new LinkPreviews({ store: new MemoryLinkStore(), source: answer });
  const [one, two] = await Promise.all([
    previews.view(HREF, "auto", true),
    previews.view(`${HREF}#top`, "auto", true),
  ]);
  assertEquals([one?.title, two?.title, counts.fetches], ["Ferry times", "Ferry times", 1]);
});

Deno.test("link previews: the least recently used go past the cache's room, and Clear lets every one go", async () => {
  const { answer } = source();
  const store = new MemoryLinkStore();
  const one = await linkFileName("https://a.example/");
  // Room for two previews: a third sweeps the least recently used down to 80% of the room.
  const size = encodeLinkFile("https://a.example/", {
    title: "Ferry times",
    description: "Every sailing",
    site: "a.example",
    picture: { type: "image/png", width: 1, height: 1, data: encodeBase64(PNG) },
    fetched: 0,
  }).length;
  const previews = new LinkPreviews({ store, source: answer, limitBytes: size * 3 - 1 });
  await previews.view("https://a.example/", "auto", true);
  await previews.view("https://b.example/", "auto", true);
  await previews.view("https://a.example/", "cached", true);
  await previews.view("https://c.example/", "auto", true);
  assert(store.files.has(one), "the one read last stays");
  assertFalse(
    store.files.has(await linkFileName("https://b.example/")),
    "the least recently used went",
  );
  assertEquals(await previews.clear(), 2);
  assertEquals(store.files.size, 0);
});

Deno.test("link previews: a damaged, forged or misplaced file is refused and let go, then fetched again", async () => {
  const { answer, counts } = source();
  const store = new MemoryLinkStore();
  const previews = new LinkPreviews({ store, source: answer });
  const name = await linkFileName(HREF);
  // Each bad file is written where the good one would be, read once, refused and let go.
  const good = encodeLinkFile(HREF, {
    title: "Ferry times",
    description: "",
    site: "example.com",
    picture: null,
    fetched: 0,
  });
  for (
    const bad of [
      new TextEncoder().encode("not json"),
      new Uint8Array([0xff, 0xfe, 0x00]),
      new TextEncoder().encode(JSON.stringify({ href: HREF, title: 7 })),
      encodeLinkFile("https://elsewhere.example/", {
        title: "x",
        description: "",
        site: "",
        picture: null,
        fetched: 0,
      }),
      encodeLinkFile(HREF, {
        title: "x",
        description: "",
        site: "",
        picture: {
          type: "image/png",
          width: 1,
          height: 1,
          data: encodeBase64(new TextEncoder().encode("<svg onload=alert(1)>")),
        },
        fetched: 0,
      }),
      new Uint8Array(3_000_000),
    ]
  ) {
    await store.write(name, bad);
    assertEquals(await previews.view(HREF, "cached", true), null);
    assertFalse(store.files.has(name), "the bad file is let go");
  }
  assertEquals(decodeLinkFile(good, HREF)?.title, "Ferry times");
  assertEquals(counts.fetches, 0);
});

Deno.test("link previews: the host's answer is read again, its text plain and a bad picture dropped, never the words", () => {
  // A reordering mark goes, markup stays text, and a PNG claiming to be a JPEG drops the picture.
  const view = readReply(
    {
      title: "A‮B <b>x</b>",
      description: "d",
      picture: { type: "image/jpeg", width: 1, height: 1, data: encodeBase64(PNG) },
    },
    HREF,
    5,
  );
  assertEquals(view, {
    title: "AB <b>x</b>",
    description: "d",
    site: "example.com",
    picture: null,
    fetched: 5,
  });
  for (
    const reply of [
      null,
      7,
      "x",
      {},
      { title: 1, description: "", picture: null },
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(readReply(reply, HREF, 0), null, String(reply));
  }
});

Deno.test("link previews: a folder keeps them as files named by the address's hash, swept and cleared", async () => {
  const folder = await Deno.makeTempDir();
  try {
    const { answer, counts } = source();
    const previews = new LinkPreviews({
      store: new FolderLinkStore(join(folder, "linkPreviews")),
      source: answer,
    });
    await previews.view(HREF, "auto", true);
    const names = [...Deno.readDirSync(join(folder, "linkPreviews"))].map((entry) => entry.name);
    assertEquals(names, [await linkFileName(HREF)]);
    assert(/^[0-9a-f]{64}\.link$/.test(names[0] ?? ""), "no address is ever a path");
    // A second keeper over the same folder reads it with no request: it survives a restart.
    const again = new LinkPreviews({
      store: new FolderLinkStore(join(folder, "linkPreviews")),
      source: answer,
    });
    assertEquals((await again.view(HREF, "auto", true))?.title, "Ferry times");
    assertEquals(counts.fetches, 1);
    assertEquals(await again.clear(), 1);
    assertEquals([...Deno.readDirSync(join(folder, "linkPreviews"))].length, 0);
  } finally {
    await removeWithRetry(folder);
  }
});
