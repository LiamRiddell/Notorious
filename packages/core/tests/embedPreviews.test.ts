/**
 * The video previews the core keeps (#182, ADR-0268): off means no request and no read, only the
 * three providers' exact ids are asked for, what the worker sends and what a file holds are
 * checked again, the cache keeps to its limits, and a full disk, a damaged file or a worker that
 * lies is an honest "no preview" and never a crash.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { assert, assertEquals, assertNotEquals, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_EMBED_TITLE } from "@notorious/protocol";
import {
  decodeEmbedFile,
  EMBED_FETCHES,
  EMBED_FRESH_MS,
  EMBED_QUEUE,
  EMBED_RETRY_MS,
  type EmbedFile,
  embedFileName,
  EmbedPreviews,
  type EmbedStore,
  encodeEmbedFile,
  FolderEmbedStore,
  MAX_EMBED_FILE_BYTES,
  MemoryEmbedStore,
} from "../src/embedPreviews.ts";
import { fakeSource, jpegOf, pngOf, workerReply } from "./embedKit.ts";

const HREF = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const VIDEO = "dQw4w9WgXcQ";

/**
 * A store that counts what the keeper does to it.
 */
function spyStore(inner: EmbedStore = new MemoryEmbedStore()) {
  const counts = { reads: 0, writes: 0, sweeps: 0 };
  const store: EmbedStore = {
    read: (name) => (counts.reads++, inner.read(name)),
    write: (name, bytes) => (counts.writes++, inner.write(name, bytes)),
    sweep: (bytes, files) => (counts.sweeps++, inner.sweep(bytes, files)),
  };
  return { store, counts, inner };
}

function fileOf(fetchedAt = 1_000, title = "A video"): EmbedFile {
  return {
    provider: "youtube",
    video: VIDEO,
    title,
    fetchedAt,
    picture: { type: "image/jpeg", width: 480, height: 360, bytes: jpegOf(480, 360) },
  };
}

Deno.test("embed previews: a video is fetched once, kept, and answered with a plain title and its picture", async () => {
  const source = fakeSource(() => workerReply("Never gonna"));
  const { store, counts } = spyStore();
  const previews = new EmbedPreviews({ store, source });
  const view = await previews.view(HREF, true);
  assertEquals(view?.provider, "youtube");
  assertEquals(view?.title, "Never gonna");
  assertEquals(view?.picture?.type, "image/jpeg");
  assertEquals([view?.picture?.width, view?.picture?.height], [480, 360]);
  assertEquals(view?.picture?.data, encodeBase64(jpegOf(480, 360)));
  assertEquals(source.asked, [["youtube", VIDEO]]);
  assertEquals(counts.writes, 1);
  // The second time it is the kept file, not the network.
  assertEquals(await previews.view(HREF, true), view);
  assertEquals(source.asked.length, 1);
});

Deno.test("embed previews: with the setting off nothing is read, asked or answered", async () => {
  const source = fakeSource(() => workerReply("Never gonna"));
  const { store, counts } = spyStore();
  const previews = new EmbedPreviews({ store, source });
  await previews.view(HREF, true);
  const before = { ...counts };
  assertEquals(await previews.view(HREF, false), null);
  assertEquals(await previews.view("https://vimeo.com/76979871", false), null);
  assertEquals(counts, before);
  assertEquals(source.asked.length, 1);
  // A core that never had it on asks nothing, ever.
  const idle = fakeSource(() => workerReply("x"));
  const never = new EmbedPreviews({ store: new MemoryEmbedStore(), source: idle });
  for (let i = 0; i < 5; i++) assertEquals(await never.view(HREF, false), null);
  assertEquals(idle.asked.length, 0);
});

Deno.test("embed previews: an address that is not a listed video is never asked for", async () => {
  // Every address below is one a person, a page or an agent could paste; none is a listed video.
  const source = fakeSource(() => workerReply("x"));
  const previews = new EmbedPreviews({ store: new MemoryEmbedStore(), source });
  const hostile: unknown[] = [
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com.example.net/watch?v=dQw4w9WgXcQ",
    "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ",
    "https://user@www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/channel/dQw4w9WgXcQ",
    "https://127.0.0.1/watch?v=dQw4w9WgXcQ",
    "https://localhost/",
    "javascript:alert(1)",
    "file:///C:/Windows/win.ini",
    "mailto:a@b.example",
    "",
    "   ",
    null,
    undefined,
    5,
    {},
    [],
    ...PROTOTYPE_WORDS,
    "x".repeat(100_000),
  ];
  for (const href of hostile) assertEquals(await previews.view(href, true), null);
  assertEquals(source.asked.length, 0);
});

Deno.test("embed previews: Vimeo and Loom are asked for by their exact ids, Loom's in lower case", async () => {
  const source = fakeSource(() => workerReply("A film"));
  const previews = new EmbedPreviews({ store: new MemoryEmbedStore(), source });
  await previews.view("https://vimeo.com/76979871", true);
  await previews.view("https://www.loom.com/share/0123456789ABCDEF0123456789abcdef", true);
  assertEquals(source.asked, [
    ["vimeo", "76979871"],
    ["loom", "0123456789abcdef0123456789abcdef"],
  ]);
});

Deno.test("embed previews: a kept preview is fresh for a week, then fetched again, and kept when the provider cannot be reached", async () => {
  let now = 1_000_000;
  let answer: () => unknown = () => workerReply("Old title");
  const source = fakeSource(() => answer());
  const previews = new EmbedPreviews({ store: new MemoryEmbedStore(), source, now: () => now });
  assertEquals((await previews.view(HREF, true))?.title, "Old title");
  now += EMBED_FRESH_MS - 1;
  await previews.view(HREF, true);
  assertEquals(source.asked.length, 1);
  now += 2;
  answer = () => workerReply("New title");
  assertEquals((await previews.view(HREF, true))?.title, "New title");
  assertEquals(source.asked.length, 2);
  // A week later the provider is down: the stale preview is still shown.
  now += EMBED_FRESH_MS + 1;
  answer = () => {
    throw new Error("down");
  };
  assertEquals((await previews.view(HREF, true))?.title, "New title");
});

Deno.test("embed previews: a video that failed is left alone for ten minutes", async () => {
  let now = 5_000_000;
  let fail = true;
  const source = fakeSource(() => {
    if (fail) throw new Error("the provider could not be reached");
    return workerReply("Back");
  });
  const previews = new EmbedPreviews({ store: new MemoryEmbedStore(), source, now: () => now });
  assertEquals(await previews.view(HREF, true), null);
  for (let i = 0; i < 20; i++) assertEquals(await previews.view(HREF, true), null);
  assertEquals(source.asked.length, 1);
  fail = false;
  now += EMBED_RETRY_MS - 1;
  assertEquals(await previews.view(HREF, true), null);
  now += 2;
  assertEquals((await previews.view(HREF, true))?.title, "Back");
  assertEquals(source.asked.length, 2);
});

Deno.test("embed previews: a core with no way to fetch answers nothing, and the kept file when there is one", async () => {
  const store = new MemoryEmbedStore();
  const none = new EmbedPreviews({ store, source: fakeSource(() => workerReply("x"), false) });
  assertEquals(await none.view(HREF, true), null);
  await store.write(embedFileName("youtube", VIDEO), encodeEmbedFile(fileOf(1)));
  const kept = new EmbedPreviews({
    store,
    source: fakeSource(() => workerReply("x"), false),
    now: () => 1_000 + EMBED_FRESH_MS * 3,
  });
  assertEquals((await kept.view(HREF, true))?.title, "A video");
});

Deno.test("embed previews: two requests for one video share one fetch", async () => {
  let release: () => void = () => {};
  const wait = new Promise<void>((resolve) => release = resolve);
  const source = fakeSource(async () => {
    await wait;
    return workerReply("Shared");
  });
  const previews = new EmbedPreviews({ store: new MemoryEmbedStore(), source });
  const first = previews.view(HREF, true);
  const second = previews.view(HREF, true);
  await Promise.resolve();
  release();
  assertEquals((await Promise.all([first, second])).map((view) => view?.title), [
    "Shared",
    "Shared",
  ]);
  assertEquals(source.asked.length, 1);
});

Deno.test("embed previews: fetches run a few at a time and the queue is bounded", async () => {
  let running = 0;
  let most = 0;
  let release: () => void = () => {};
  const wait = new Promise<void>((resolve) => release = resolve);
  const source = fakeSource(async () => {
    running++;
    most = Math.max(most, running);
    await wait;
    running--;
    return workerReply("A video");
  });
  const previews = new EmbedPreviews({ store: new MemoryEmbedStore(), source });
  const total = EMBED_FETCHES + EMBED_QUEUE + 10;
  const asks = Array.from(
    { length: total },
    (_, index) => previews.view(`https://vimeo.com/${10_000 + index}`, true),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(running, EMBED_FETCHES);
  release();
  const views = await Promise.all(asks);
  assertEquals(most, EMBED_FETCHES);
  // Past the queue a request is answered with nothing and nothing is fetched for it.
  assertEquals(views.filter((view) => view !== null).length, EMBED_FETCHES + EMBED_QUEUE);
  assertEquals(source.asked.length, EMBED_FETCHES + EMBED_QUEUE);
});

Deno.test("embed previews: a worker that lies is an honest no preview and nothing is kept", async () => {
  // Each reply below is wrong in one way; none is kept and none reaches the page.
  const jpeg = encodeBase64(jpegOf(480, 360));
  const png = encodeBase64(pngOf(480, 360));
  const lies: Record<string, unknown> = {
    "not an object": "a title",
    "null": null,
    "no title": { picture: null },
    "title is a number": { title: 5, picture: null },
    "title far too long": { title: "x".repeat(10_001), picture: null },
    "nothing at all": { title: "", picture: null },
    "title of controls only": { title: "\u0000\u202e\u200b", picture: null },
    "picture is an address": { title: "A", picture: "https://evil.example/x.png" },
    "svg picture": {
      title: "",
      picture: {
        type: "image/svg+xml",
        width: 1,
        height: 1,
        data: encodeBase64(new TextEncoder().encode("<svg/>")),
      },
    },
    "png called jpeg and no title": {
      title: "",
      picture: { type: "image/jpeg", width: 480, height: 360, data: png },
    },
    "wrong size and no title": {
      title: "",
      picture: { type: "image/jpeg", width: 100, height: 100, data: jpeg },
    },
    "picture past 512 KB and no title": {
      title: "",
      picture: { type: "image/jpeg", width: 1, height: 1, data: "A".repeat(800_000) },
    },
    "picture that is not base64 and no title": {
      title: "",
      picture: { type: "image/png", width: 1, height: 1, data: "not base64!!" },
    },
    "html as a picture and no title": {
      title: "",
      picture: {
        type: "image/png",
        width: 1,
        height: 1,
        data: encodeBase64(new TextEncoder().encode("<html>")),
      },
    },
  };
  for (const [name, reply] of Object.entries(lies)) {
    const { store, counts } = spyStore();
    const previews = new EmbedPreviews({ store, source: fakeSource(() => reply) });
    assertEquals(await previews.view(HREF, true), null, name);
    assertEquals(counts.writes, 0, name);
  }
});

Deno.test("embed previews: a lying picture leaves the honest title", async () => {
  const reply = {
    title: "Honest",
    picture: { type: "image/jpeg", width: 5, height: 5, data: encodeBase64(pngOf(5, 5)) },
  };
  const previews = new EmbedPreviews({
    store: new MemoryEmbedStore(),
    source: fakeSource(() => reply),
  });
  const view = await previews.view(HREF, true);
  assertEquals(view?.title, "Honest");
  assertEquals(view?.picture, null);
});

Deno.test("embed previews: a script-shaped title reaches the page as plain text, tidied, never as markup", async () => {
  const title = `<img src=x onerror=alert(1)>\u202e   <script>alert(1)</script>\n${
    "y".repeat(400)
  }`;
  const previews = new EmbedPreviews({
    store: new MemoryEmbedStore(),
    source: fakeSource(() => ({ title, picture: null })),
  });
  const view = await previews.view(HREF, true);
  assert(view !== null);
  assert(view.title.startsWith("<img src=x onerror=alert(1)> <script>alert(1)</script> yyy"));
  assertEquals(view.title.includes("\u202e"), false);
  assertEquals(view.title.includes("\n"), false);
  assertEquals(Array.from(view.title).length <= MAX_EMBED_TITLE, true);
  assertEquals(view.picture, null);
});

Deno.test("embed previews: a reply with prototype-shaped fields is refused and pollutes nothing", async () => {
  const replies = [
    JSON.parse(`{"__proto__":{"title":"polluted"},"title":"Kept","picture":null}`),
    JSON.parse(`{"constructor":{"prototype":{"x":1}},"title":"Kept","picture":null}`),
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1, title: "Kept", picture: null })),
  ];
  for (const reply of replies) {
    const previews = new EmbedPreviews({
      store: new MemoryEmbedStore(),
      source: fakeSource(() => reply),
    });
    const view = await previews.view(HREF, true);
    assertEquals(view, null);
  }
  assertEquals(Reflect.get({}, "polluted"), undefined);
  assertEquals(Reflect.get({}, "title"), undefined);
});

Deno.test("embed previews: a file that is damaged, foreign or for another video reads as none and is replaced", async () => {
  const good = encodeEmbedFile(fileOf(1));
  const name = embedFileName("youtube", VIDEO);
  const damaged: Record<string, Uint8Array> = {
    empty: new Uint8Array(),
    "random bytes": crypto.getRandomValues(new Uint8Array(500)),
    "another magic": Uint8Array.from(good, (byte, index) => index === 0 ? 0 : byte),
    "another version": Uint8Array.from(good, (byte, index) => index === 4 ? 9 : byte),
    truncated: good.slice(0, good.length - 7),
    "extra bytes": new Uint8Array([...good, 1, 2, 3]),
    "header of zero": Uint8Array.from(good, (byte, index) => index === 5 || index === 6 ? 0 : byte),
    "header too long": Uint8Array.from(good, (byte, index) => index === 5 ? 0xff : byte),
    "header not json": (() => {
      const bytes = good.slice();
      bytes[7] = 0x7b;
      bytes[8] = 0x7b;
      return bytes;
    })(),
    "past the size limit": new Uint8Array(MAX_EMBED_FILE_BYTES + 1),
  };
  for (const [what, bytes] of Object.entries(damaged)) {
    assertEquals(decodeEmbedFile("youtube", VIDEO, bytes), null, what);
    const store = new MemoryEmbedStore();
    await store.write(name, bytes);
    const previews = new EmbedPreviews({
      store,
      source: fakeSource(() => workerReply("Fresh")),
      now: () => 2_000,
    });
    assertEquals((await previews.view(HREF, true))?.title, "Fresh", what);
    assertEquals(
      decodeEmbedFile("youtube", VIDEO, (await store.read(name)) ?? new Uint8Array())?.title,
      "Fresh",
    );
  }
  // A file made for one video is nothing for another, even under its name.
  assertEquals(decodeEmbedFile("youtube", "aaaaaaaaaaa", good), null);
  assertEquals(decodeEmbedFile("vimeo", VIDEO, good), null);
});

Deno.test("embed previews: a file whose picture is not the bitmap it says, or whose title is not plain, is none", () => {
  // Each file below is the good one with one part changed, and each change is refused.
  const file = fileOf(1);
  assertEquals(decodeEmbedFile("youtube", VIDEO, encodeEmbedFile(file))?.title, "A video");
  const swapped = encodeEmbedFile({
    ...file,
    picture: { type: "image/png", width: 480, height: 360, bytes: jpegOf(480, 360) },
  });
  assertEquals(decodeEmbedFile("youtube", VIDEO, swapped), null);
  const resized = encodeEmbedFile({
    ...file,
    picture: { type: "image/jpeg", width: 10, height: 10, bytes: jpegOf(480, 360) },
  });
  assertEquals(decodeEmbedFile("youtube", VIDEO, resized), null);
  const svg = encodeEmbedFile({
    ...file,
    picture: {
      type: "image/jpeg",
      width: 1,
      height: 1,
      bytes: new TextEncoder().encode(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>`,
      ),
    },
  });
  assertEquals(decodeEmbedFile("youtube", VIDEO, svg), null);
  const loud = encodeEmbedFile({ ...file, title: "a\u202eb" });
  assertEquals(decodeEmbedFile("youtube", VIDEO, loud), null);
  const untitled = encodeEmbedFile({ ...file, title: "", picture: null });
  assertEquals(decodeEmbedFile("youtube", VIDEO, untitled)?.picture, null);
  const stray = new Uint8Array([...untitled, 1]);
  assertEquals(decodeEmbedFile("youtube", VIDEO, stray), null);
});

Deno.test("embed previews: a full disk still answers the preview and keeps the old file whole", async () => {
  const inner = new MemoryEmbedStore();
  const name = embedFileName("youtube", VIDEO);
  const old = encodeEmbedFile(fileOf(1, "Old"));
  await inner.write(name, old);
  const full: EmbedStore = {
    read: (file) => inner.read(file),
    write: () => Promise.reject(new Error("There is not enough space on the disk")),
    sweep: () => Promise.reject(new Error("no")),
  };
  const previews = new EmbedPreviews({
    store: full,
    source: fakeSource(() => workerReply("New")),
    now: () => 1_000 + EMBED_FRESH_MS + 1,
  });
  assertEquals((await previews.view(HREF, true))?.title, "New");
  assertEquals(await inner.read(name), old);
  // A store that cannot even be read is the same as an empty one.
  const unreadable: EmbedStore = {
    read: () => Promise.reject(new Error("access denied")),
    write: () => Promise.resolve(),
    sweep: () => Promise.resolve(0),
  };
  const unread = new EmbedPreviews({
    store: unreadable,
    source: fakeSource(() => workerReply("Z")),
  });
  assertEquals((await unread.view(HREF, true))?.title, "Z");
});

Deno.test("embed previews: the cache keeps to its bytes and its files, the least recently used going first", async () => {
  const store = new MemoryEmbedStore();
  const previews = new EmbedPreviews({
    store,
    source: fakeSource(() => workerReply("A video")),
    limitBytes: 1_000_000,
    limitFiles: 10,
  });
  for (let index = 0; index < 40; index++) {
    await previews.view(`https://vimeo.com/${20_000 + index}`, true);
  }
  assert(store.size <= 10 + 8, `kept ${store.size}`);
  assertEquals(await store.sweep(1_000_000, 10) >= 0, true);
  assert(store.size <= 10);
  // The last asked for is still there; the first is gone.
  assertEquals(await store.read(embedFileName("vimeo", "20039")) !== null, true);
  assertEquals(await store.read(embedFileName("vimeo", "20000")), null);
});

Deno.test("embed previews: a file name is built from a provider and an exact id, in hex, and nothing else", () => {
  assertEquals(embedFileName("vimeo", "12"), "vimeo-3132.embed");
  assertNotEquals(embedFileName("youtube", "dQw4w9WgXcQ"), embedFileName("youtube", "dqw4w9wgxcq"));
  for (const id of ["../x", "a/b", "a\\b", "", "x".repeat(50), "dQw4w9WgXc.", "dQw4w9WgXcQ\0"]) {
    assertThrows(() => embedFileName("youtube", id), ArgumentError);
  }
  for (const provider of [...PROTOTYPE_WORDS, "evil", "../"]) {
    assertThrows(() => Reflect.apply(embedFileName, undefined, [provider, VIDEO]), ArgumentError);
  }
});

Deno.test("embed previews: the folder store reads back what it wrote, refuses a name that escapes, and sweeps by use", async () => {
  const folder = await Deno.makeTempDir({ prefix: "embedPreviews" });
  try {
    const store = new FolderEmbedStore(join(folder, "embedPreviews"));
    const name = embedFileName("youtube", VIDEO);
    assertEquals(await store.read(name), null);
    const bytes = encodeEmbedFile(fileOf(1));
    await store.write(name, bytes);
    assertEquals(await store.read(name), bytes);
    for (
      const bad of [
        "../x.embed",
        "..\\x.embed",
        "youtube-zz.embed",
        "youtube-61.embed/../../x",
        "youtube-61.txt",
        "C:\\Windows\\x.embed",
        "",
        "con.embed",
      ]
    ) {
      let refused = false;
      await store.read(bad).catch(() => refused = true);
      assert(refused, bad);
      refused = false;
      await store.write(bad, bytes).catch(() => refused = true);
      assert(refused, bad);
    }
    // Only the preview and nothing beside it was written.
    const names = [];
    for await (const entry of Deno.readDir(join(folder, "embedPreviews"))) names.push(entry.name);
    assertEquals(names, [name]);
    // A sweep under the limit does nothing; over it, the oldest file goes.
    const other = embedFileName("youtube", "aaaaaaaaaaa");
    await store.write(other, bytes);
    await Deno.utime(join(folder, "embedPreviews", name), new Date(1_000), new Date(1_000));
    assertEquals(await store.sweep(10_000_000, 10), 0);
    assertEquals(await store.sweep(bytes.length * 2 - 1, 10), 1);
    assertEquals(await store.read(name), null);
    assertEquals(await store.read(other), bytes);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("embed previews: the folder store never reads a link, a folder or a file too large to be a preview", async () => {
  const folder = await Deno.makeTempDir({ prefix: "embedPreviews" });
  try {
    const root = join(folder, "p");
    const store = new FolderEmbedStore(root);
    await Deno.mkdir(root);
    const big = embedFileName("youtube", "aaaaaaaaaaa");
    await Deno.writeFile(join(root, big), new Uint8Array(MAX_EMBED_FILE_BYTES + 1));
    assertEquals(await store.read(big), null);
    const directory = embedFileName("youtube", "bbbbbbbbbbb");
    await Deno.mkdir(join(root, directory));
    assertEquals(await store.read(directory), null);
    // A stale temporary file is swept; a fresh one is left for the write that made it.
    const stale = join(root, `${embedFileName("youtube", "ccccccccccc")}.1.tmp`);
    await Deno.writeFile(stale, new Uint8Array(4));
    await Deno.utime(stale, new Date(1_000), new Date(1_000));
    const fresh = join(root, `${embedFileName("youtube", "ddddddddddd")}.2.tmp`);
    await Deno.writeFile(fresh, new Uint8Array(4));
    assertEquals(await store.sweep(1_000_000, 100), 1);
    assertEquals(await Deno.stat(fresh).then(() => true), true);
    assertEquals(await Deno.stat(stale).then(() => true, () => false), false);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
