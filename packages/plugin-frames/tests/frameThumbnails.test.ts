/**
 * @module
 * The Frames panel's pictures (#104): only the frames asked for are painted, one at a time and in
 * order; a change marks every picture stale and the stale one keeps showing until the board has
 * been quiet; a frame the page cannot paint keeps what it had; pictures past the cap are let go
 * oldest first and every address is revoked on close. The scale fits the box at any size. One
 * board's pictures are made once and hear the board's changes and its closing (ADR-0399).
 * Hostile: prototype words as frame ids, sizes that are no number, and a frame removed while it
 * is waiting to be painted.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { FALLBACK_THEME, type SceneBlock } from "@notorious/canvas/plugin";
import type { FramePicturePorts, FramePictureWatcher } from "@notorious/app/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  FrameThumbnails,
  MAX_THUMBNAILS,
  QUIET_MS,
  THUMBNAIL_BOX,
  THUMBNAIL_DENSITY,
  thumbnailScale,
  thumbnailsOf,
} from "../src/frameThumbnails.ts";

/**
 * A frame `id` as the scene draws it.
 */
function frame(id: string): SceneBlock {
  return {
    id,
    kind: "frame",
    x: 0,
    y: 0,
    w: 800,
    h: 600,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * Ports over frames of `sizes`, with a clock the test moves, recording what is painted.
 */
function fakePorts(sizes: Map<string, { w: number; h: number }>) {
  const painted: string[] = [];
  const revoked: string[] = [];
  let now = 0;
  let made = 0;
  let failing = new Set<string>();
  const waits: Array<() => void> = [];
  // Each wait moves the clock on at once and resolves only when the test releases it, so a test
  // sees the stale picture before the quiet has passed.
  const ports: FramePicturePorts = {
    source: (ids) => ({ blocks: ids.map(frame), paths: [], theme: FALLBACK_THEME }),
    paint: (source) => {
      const id = source.blocks[0]?.id ?? "";
      painted.push(id);
      if (failing.has(id)) return Promise.resolve(null);
      return Promise.resolve({
        png: new Blob([id]),
        size: {
          width: 1,
          height: 1,
          scale: 1,
          area: { x: 0, y: 0, w: 1, h: 1 },
          scaledDown: false,
        },
      });
    },
    size: (id) => sizes.get(id),
    url: () => `blob:${++made}`,
    revoke: (url) => void revoked.push(url),
    now: () => now,
    wait: (ms) =>
      new Promise((resolve) => {
        waits.push(() => resolve());
        now += ms;
      }),
  };
  return {
    ports,
    painted,
    revoked,
    fail: (ids: readonly string[]) => (failing = new Set(ids)),
    release: () => {
      for (const wake of waits.splice(0)) wake();
    },
  };
}

/**
 * Lets the pictures' promises settle.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Frames f0 to f(n - 1), each 800 by 600.
 */
function frames(count: number): Map<string, { w: number; h: number }> {
  return new Map(Array.from({ length: count }, (_, at) => [`f${at}`, { w: 800, h: 600 }]));
}

Deno.test("thumbnails: only the frames asked for are painted, in order, once each", async () => {
  const fake = fakePorts(frames(5));
  const thumbnails = new FrameThumbnails(fake.ports);
  let heard = 0;
  thumbnails.subscribe(() => heard++);
  assertEquals(thumbnails.url("f1"), null);
  thumbnails.want(["f1", "f3"]);
  await settle();
  assertEquals(fake.painted, ["f1", "f3"]);
  assertEquals([thumbnails.url("f1"), thumbnails.url("f3")], ["blob:1", "blob:2"]);
  assertEquals([heard, thumbnails.version], [2, 2]);
  // Asking again paints nothing new.
  thumbnails.want(["f1", "f3"]);
  await settle();
  assertEquals(fake.painted, ["f1", "f3"]);
});

Deno.test("thumbnails: a change keeps the stale picture until the board is quiet", async () => {
  const fake = fakePorts(frames(2));
  const thumbnails = new FrameThumbnails(fake.ports);
  thumbnails.want(["f0"]);
  await settle();
  thumbnails.stale();
  await settle();
  // Still the old picture, painted again only once the quiet has passed.
  assertEquals(thumbnails.url("f0"), "blob:1");
  assertEquals(fake.painted, ["f0"]);
  fake.release();
  await settle();
  assertEquals(fake.painted, ["f0", "f0"]);
  assertEquals(thumbnails.url("f0"), "blob:2");
  assertEquals(fake.revoked, ["blob:1"], "the old address let go");
  assert(QUIET_MS > 0);
});

Deno.test("thumbnails: a frame the page cannot paint keeps what it had and is not retried", async () => {
  const fake = fakePorts(frames(2));
  fake.fail(["f1"]);
  const thumbnails = new FrameThumbnails(fake.ports);
  thumbnails.want(["f1"]);
  await settle();
  assertEquals(thumbnails.url("f1"), null);
  thumbnails.want(["f1"]);
  await settle();
  assertEquals(fake.painted, ["f1"], "tried once until the next change");
});

Deno.test("thumbnails: a frame removed before it is painted is passed over", async () => {
  const sizes = frames(2);
  const fake = fakePorts(sizes);
  const thumbnails = new FrameThumbnails(fake.ports);
  sizes.delete("f0");
  thumbnails.want(["f0", "f1", "gone"]);
  await settle();
  assertEquals(fake.painted, ["f1"]);
});

Deno.test("thumbnails: past the cap the oldest go, and close revokes every address", async () => {
  const fake = fakePorts(frames(MAX_THUMBNAILS + 5));
  const thumbnails = new FrameThumbnails(fake.ports);
  const ids = Array.from({ length: MAX_THUMBNAILS + 5 }, (_, at) => `f${at}`);
  // More rows than the cap: only the first MAX_THUMBNAILS are taken.
  thumbnails.want(ids);
  await settle();
  assertEquals([fake.painted.length, fake.revoked.length], [MAX_THUMBNAILS, 0]);
  // Scrolled on: the new rows are painted and the oldest pictures, out of view, let go.
  thumbnails.want(ids.slice(5));
  await settle();
  assertEquals(fake.revoked.length, 5);
  assertEquals(thumbnails.url("f0"), null, "the first asked for is let go");
  thumbnails.close();
  assertEquals(fake.revoked.length, MAX_THUMBNAILS + 5);
  // Nothing is painted after close.
  thumbnails.want(["f0"]);
  thumbnails.stale();
  await settle();
  assertEquals(fake.painted.length, MAX_THUMBNAILS + 5);
});

Deno.test("thumbnails: hostile: prototype words as frame ids are painted as any other", async () => {
  await expectPrototypeUntouched(async () => {
    const sizes = new Map(PROTOTYPE_WORDS.map((word) => [word, { w: 100, h: 100 }]));
    const fake = fakePorts(sizes);
    const thumbnails = new FrameThumbnails(fake.ports);
    thumbnails.want(PROTOTYPE_WORDS);
    await settle();
    assertEquals(fake.painted, [...PROTOTYPE_WORDS]);
  });
});

Deno.test("thumbnails: the scale fits the box at any size and is never zero", () => {
  // An 800 by 600 frame with its padding fits 130 high, at twice the density.
  const scale = thumbnailScale(800, 600);
  assertEquals(scale, Math.min(232 / 832, 130 / 632) * THUMBNAIL_DENSITY);
  assert((600 + 32) * scale <= THUMBNAIL_BOX.height * THUMBNAIL_DENSITY + 1e-9);
  // A tiny frame is never painted past the density; a huge one or a broken size still paints.
  assertEquals(thumbnailScale(1, 1), THUMBNAIL_DENSITY);
  for (const size of [1e9, Number.NaN, -5, Number.POSITIVE_INFINITY]) {
    const each = thumbnailScale(size, size);
    assert(each > 0 && each <= THUMBNAIL_DENSITY, `${size}: ${each}`);
  }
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
  } finally {
    globalThis.removeEventListener("unhandledrejection", listener);
  }
  return heard;
}

Deno.test("thumbnails: a canvas the page may not encode keeps what it had; a fault of the page is thrown on", async () => {
  const fake = fakePorts(frames(1));
  const refusing = new FrameThumbnails({
    ...fake.ports,
    paint: () => Promise.reject(new DOMException("tainted", "SecurityError")),
  });
  refusing.want(["f0"]);
  await settle();
  assertEquals(refusing.url("f0"), null);
  const faulty = new FrameThumbnails({
    ...fake.ports,
    paint: () => Promise.reject(new TypeError("a fault of the page")),
  });
  const heard = await unhandled(async () => {
    faulty.want(["f0"]);
    await settle();
  });
  assertEquals(heard.map((reason) => reason instanceof TypeError), [true]);
});

/**
 * A board's pictures over `ports`, keeping who watches them, closed already when `closed`.
 */
function watchedBoard(ports: FramePicturePorts, closed = false) {
  const watchers = new Set<FramePictureWatcher>();
  return {
    watchers,
    pictures: {
      ...ports,
      watch: (watcher: FramePictureWatcher) => {
        if (closed) {
          watcher.close();
          return () => {};
        }
        watchers.add(watcher);
        return () => void watchers.delete(watcher);
      },
    },
  };
}

Deno.test("thumbnails: one board's pictures are made once and hear its changes and closing", async () => {
  const fake = fakePorts(frames(2));
  const board = watchedBoard(fake.ports);
  const thumbnails = thumbnailsOf(board.pictures);
  assert(thumbnailsOf(board.pictures) === thumbnails, "the same pictures each time");
  assertEquals(board.watchers.size, 1);
  thumbnails.want(["f0"]);
  await settle();
  assertEquals(fake.painted, ["f0"]);
  // A change to the board makes the picture stale: it is painted again once the board is quiet.
  for (const watcher of board.watchers) watcher.stale();
  await settle();
  fake.release();
  await settle();
  assertEquals(fake.painted, ["f0", "f0"]);
  // The board closing lets every picture go, and nothing is painted after.
  for (const watcher of board.watchers) watcher.close();
  assertEquals(fake.revoked, ["blob:1", "blob:2"], "the first on repaint, the second on close");
  assertEquals(thumbnails.url("f0"), null);
  thumbnails.want(["f1"]);
  await settle();
  assertEquals(fake.painted, ["f0", "f0"]);
  // Another board's pictures are its own.
  assert(thumbnailsOf(watchedBoard(fake.ports).pictures) !== thumbnails);
});

Deno.test("thumbnails: a board already closed paints nothing for its pictures", async () => {
  const fake = fakePorts(frames(1));
  const thumbnails = thumbnailsOf(watchedBoard(fake.ports, true).pictures);
  thumbnails.want(["f0"]);
  await settle();
  assertEquals(fake.painted, []);
});
