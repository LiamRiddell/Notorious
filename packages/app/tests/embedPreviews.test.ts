/**
 * The page's directory of video link previews (#182, ADR-0268): it asks the core only for listed
 * videos and a few at a time, reads every answer through the schema again, turns a thumbnail's
 * checked bytes into a blob address and lets it go with the preview, and never shows what a late
 * or hostile answer says.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BridgeError } from "../src/bridge.ts";
import {
  EmbedPreviewDirectory,
  type EmbedPreviewPorts,
  keptEmbedPreview,
  MAX_READS,
  MAX_SHOWN,
  MAX_WAITING,
  previewKey,
} from "../src/embedPreviews.ts";

const HREF = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const PICTURE = {
  type: "image/jpeg",
  width: 480,
  height: 360,
  // "AAAA" is three zero bytes: the page does not decode a picture, the core has checked it.
  data: "AAAA",
};

/**
 * Ports that answer from `answers` (by address) and record what happened.
 */
function ports(answer: (href: string) => unknown | Promise<unknown>) {
  const reads: string[] = [];
  const made: string[] = [];
  const revoked: string[] = [];
  // What the page did, for the tests to read back.
  const log = {
    reads,
    made,
    revoked,
    changed: 0,
    running: 0,
    most: 0,
  };
  const port: EmbedPreviewPorts = {
    read: async (href) => {
      log.reads.push(href);
      log.running++;
      log.most = Math.max(log.most, log.running);
      try {
        return await answer(href);
      } finally {
        log.running--;
      }
    },
    address: (bytes, type) => {
      const url = `blob:test/${log.made.length}-${type}-${bytes.length}`;
      log.made.push(url);
      return url;
    },
    revoke: (url) => void log.revoked.push(url),
    changed: () => void log.changed++,
  };
  return { port, log };
}

/**
 * Lets pending reads settle.
 */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("embed previews page: a card asks once and then shows the title and a blob picture", async () => {
  const { port, log } = ports(() => ({
    preview: { provider: "youtube", title: "Never gonna", picture: PICTURE },
  }));
  const directory = new EmbedPreviewDirectory(port);
  assertEquals(directory.get(HREF), undefined);
  directory.request(HREF);
  directory.request(HREF);
  await settle();
  assertEquals(log.reads, [HREF]);
  const shown = directory.get(HREF);
  assertEquals(shown?.title, "Never gonna");
  assertEquals(shown?.picture, "blob:test/0-image/jpeg-3");
  assert(log.changed >= 1);
  // Known now: asking again reads nothing.
  directory.request(HREF);
  await settle();
  assertEquals(log.reads.length, 1);
  // The same video from another address is the same preview.
  assertEquals(previewKey("https://youtu.be/dQw4w9WgXcQ"), previewKey(HREF));
  assertEquals(directory.get("https://youtu.be/dQw4w9WgXcQ")?.title, "Never gonna");
});

Deno.test("embed previews page: an address that is not a listed video is never asked for", async () => {
  const { port, log } = ports(() => ({ preview: null }));
  const directory = new EmbedPreviewDirectory(port);
  const hostile: unknown[] = [
    "https://example.com/",
    "https://youtube.com.example.net/watch?v=dQw4w9WgXcQ",
    "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "javascript:alert(1)",
    "",
    null,
    undefined,
    5,
    {},
    ...PROTOTYPE_WORDS,
  ];
  for (const href of hostile) {
    directory.request(href);
    assertEquals(directory.get(href), null);
  }
  await settle();
  assertEquals(log.reads, []);
  assertEquals(directory.size, 0);
});

Deno.test("embed previews page: a card with no preview is remembered as none and not asked again", async () => {
  const { port, log } = ports(() => ({ preview: null }));
  const directory = new EmbedPreviewDirectory(port);
  directory.request(HREF);
  await settle();
  assertEquals(directory.get(HREF), null);
  directory.request(HREF);
  await settle();
  assertEquals(log.reads.length, 1);
  // A core that cannot be reached is the same: none, once.
  const failing = ports(() => {
    throw new BridgeError("the core is not connected");
  });
  const other = new EmbedPreviewDirectory(failing.port);
  other.request(HREF);
  await settle();
  assertEquals(other.get(HREF), null);
  assertEquals(failing.log.reads.length, 1);
});

Deno.test("embed previews page: only a few reads run at once and the queue is bounded", async () => {
  let release: () => void = () => {};
  const wait = new Promise<void>((resolve) => release = resolve);
  const { port, log } = ports(async () => {
    await wait;
    return { preview: { provider: "vimeo", title: "A film", picture: null } };
  });
  const directory = new EmbedPreviewDirectory(port);
  const total = MAX_READS + MAX_WAITING + 20;
  for (let i = 0; i < total; i++) directory.request(`https://vimeo.com/${1000 + i}`);
  await settle();
  assertEquals(log.running, MAX_READS);
  release();
  await settle();
  assertEquals(log.most, MAX_READS);
  assertEquals(log.reads.length, MAX_READS + MAX_WAITING);
  // Past the queue nothing was asked; those cards ask again when next drawn.
  assertEquals(directory.get(`https://vimeo.com/${1000 + total - 1}`), undefined);
  directory.request(`https://vimeo.com/${1000 + total - 1}`);
  await settle();
  assertEquals(directory.get(`https://vimeo.com/${1000 + total - 1}`)?.title, "A film");
});

Deno.test("embed previews page: the oldest previews go first, their pictures let go with them", async () => {
  const { port, log } = ports((href) => ({
    preview: { provider: "vimeo", title: href, picture: PICTURE },
  }));
  const directory = new EmbedPreviewDirectory(port);
  const count = MAX_SHOWN + 5;
  for (let i = 0; i < count; i++) {
    directory.request(`https://vimeo.com/${2000 + i}`);
    await settle();
  }
  assertEquals(directory.size, MAX_SHOWN);
  assertEquals(log.revoked.length, 5);
  assertEquals(log.revoked, log.made.slice(0, 5));
  assertEquals(directory.get("https://vimeo.com/2000"), undefined);
  assertEquals(directory.get(`https://vimeo.com/${2000 + count - 1}`) !== undefined, true);
});

Deno.test("embed previews page: clearing lets every picture go and forgets what was asked", async () => {
  const { port, log } = ports(() => ({
    preview: { provider: "youtube", title: "T", picture: PICTURE },
  }));
  const directory = new EmbedPreviewDirectory(port);
  directory.request(HREF);
  await settle();
  directory.clear();
  assertEquals(log.revoked, log.made);
  assertEquals(directory.size, 0);
  assertEquals(directory.get(HREF), undefined);
  // Clearing nothing tells nobody.
  const before = log.changed;
  directory.clear();
  assertEquals(log.changed, before);
  // After a clear the card can ask again.
  directory.request(HREF);
  await settle();
  assertEquals(log.reads.length, 2);
});

Deno.test("embed previews page: an answer that arrives after a clear is not shown, and makes no address", async () => {
  let release: () => void = () => {};
  const wait = new Promise<void>((resolve) => release = resolve);
  const { port, log } = ports(async () => {
    await wait;
    return { preview: { provider: "youtube", title: "Late", picture: PICTURE } };
  });
  const directory = new EmbedPreviewDirectory(port);
  directory.request(HREF);
  await settle();
  directory.clear();
  release();
  await settle();
  assertEquals(directory.get(HREF), undefined);
  assertEquals(log.made, []);
  assertEquals(directory.size, 0);
});

Deno.test("embed previews page: what the core answers is read again, and a lie is none", async () => {
  // Each answer below is wrong in one way; none is shown and no picture address is made.
  const lies: unknown[] = [
    null,
    "a title",
    [],
    {},
    { preview: "https://evil.example/x.png" },
    { preview: { provider: "evil", title: "x", picture: null } },
    { preview: { provider: "youtube", title: 5, picture: null } },
    {
      preview: { provider: "youtube", title: "x", picture: { ...PICTURE, type: "image/svg+xml" } },
    },
    { preview: { provider: "youtube", title: "x", picture: { ...PICTURE, data: "not base64!" } } },
    { preview: { provider: "youtube", title: "x", picture: "https://evil.example/x.png" } },
    { preview: { provider: "youtube", title: "x".repeat(500), picture: null } },
    { preview: { provider: "youtube", title: "x", picture: null, extra: 1 } },
    JSON.parse(`{"__proto__":{"preview":{"provider":"youtube","title":"x","picture":null}}}`),
  ];
  for (const lie of lies) {
    assertEquals(keptEmbedPreview(lie), null, JSON.stringify(lie)?.slice(0, 60));
    const { port, log } = ports(() => lie);
    const directory = new EmbedPreviewDirectory(port);
    directory.request(HREF);
    await settle();
    assertEquals(directory.get(HREF), null);
    assertEquals(log.made, [], "no address is made for a lie");
  }
  assertEquals(
    keptEmbedPreview({ preview: { provider: "loom", title: "Walk", picture: null } }),
    { provider: "loom", title: "Walk", picture: null },
  );
});

Deno.test("embed previews page: a title that is script-shaped stays text, and a picture is only ever a blob address", async () => {
  const title = "<img src=x onerror=alert(1)>";
  const { port, log } = ports(() => ({
    preview: { provider: "youtube", title, picture: PICTURE },
  }));
  const directory = new EmbedPreviewDirectory(port);
  directory.request(HREF);
  await settle();
  const shown = directory.get(HREF);
  assertEquals(shown?.title, title);
  assert(shown?.picture?.startsWith("blob:"));
  assertEquals(log.reads, [HREF]);
});

Deno.test("embed previews page: prototype words as addresses change nothing", async () => {
  const { port } = ports(() => ({ preview: null }));
  const directory = new EmbedPreviewDirectory(port);
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      directory.request(word);
      directory.get(word);
    }
    await settle();
  });
  assertEquals(directory.size, 0);
});

/**
 * The rejections nothing handled while `run` ran, which the page's watchdog hears: each is caught
 * here, so none ends the test.
 */
async function unhandled(run: () => Promise<void>): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: PromiseRejectionEvent) => {
    event.preventDefault();
    heard.push(event.reason);
  };
  globalThis.addEventListener("unhandledrejection", listener);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.removeEventListener("unhandledrejection", listener);
  }
  return heard;
}

Deno.test("hostile: a read that fails for a fault of the page is thrown on to the watchdog", async () => {
  const faulty = ports(() => {
    throw new TypeError("a fault of the page");
  });
  const directory = new EmbedPreviewDirectory(faulty.port);
  const heard = await unhandled(async () => {
    directory.request(HREF);
    await settle();
  });
  assertEquals(heard.map((reason) => reason instanceof TypeError), [true]);
});
