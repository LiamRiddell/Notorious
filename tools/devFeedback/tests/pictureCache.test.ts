import { assertEquals, assertNotEquals } from "@std/assert";
import { PICTURE_CACHE_LIMIT, PictureCache } from "../overlay/kit/pictureCache.ts";

const PNG = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

Deno.test("a picture is read once and kept for the next time", async () => {
  let reads = 0;
  const cache = new PictureCache(() => {
    reads += 1;
    return Promise.resolve(PNG);
  });
  assertEquals(cache.loaded("fb-1", "img-1"), undefined);
  const first = await cache.load("fb-1", "img-1");
  const second = await cache.load("fb-1", "img-1");
  assertEquals(reads, 1);
  assertEquals(first, second);
  assertEquals(cache.loaded("fb-1", "img-1"), first);
});

Deno.test("two asks for one picture at once make one read", async () => {
  let reads = 0;
  const cache = new PictureCache(async () => {
    reads += 1;
    await Promise.resolve();
    return PNG;
  });
  const both = await Promise.all([cache.load("fb-1", "img-1"), cache.load("fb-1", "img-1")]);
  assertEquals(reads, 1);
  assertEquals(both[0], both[1]);
});

Deno.test("a missing picture answers null and is asked for again next time", async () => {
  let reads = 0;
  const cache = new PictureCache(() => {
    reads += 1;
    return Promise.resolve(null);
  });
  assertEquals(await cache.load("fb-1", "img-gone"), null);
  assertEquals(await cache.load("fb-1", "img-gone"), null);
  assertEquals(reads, 2);
  assertEquals(cache.loaded("fb-1", "img-gone"), undefined);
});

Deno.test("a read that throws is not kept and lets the next ask try again", async () => {
  let reads = 0;
  const cache = new PictureCache(() => {
    reads += 1;
    return reads === 1 ? Promise.reject(new TypeError("the network went")) : Promise.resolve(PNG);
  });
  let failed = false;
  await cache.load("fb-1", "img-1").catch((error: unknown) => {
    failed = error instanceof TypeError;
  });
  assertEquals(failed, true);
  assertNotEquals(await cache.load("fb-1", "img-1"), null);
});

Deno.test("fifty pictures of one thread all load, and the cache never holds more than its limit", async () => {
  const cache = new PictureCache(() => Promise.resolve(PNG));
  for (let number = 0; number < 50; number++) await cache.load("fb-1", `img-${number}`);
  assertEquals(cache.loaded("fb-1", "img-0") !== undefined, true);
  for (let number = 0; number < PICTURE_CACHE_LIMIT + 5; number++) {
    await cache.load("fb-2", `img-${number}`);
  }
  // The oldest were let go; the newest are still there.
  assertEquals(cache.loaded("fb-1", "img-0"), undefined);
  assertNotEquals(cache.loaded("fb-2", `img-${PICTURE_CACHE_LIMIT + 4}`), undefined);
});

Deno.test("ids that look like paths are only keys, never opened", async () => {
  const asked: string[] = [];
  const cache = new PictureCache((item, image) => {
    asked.push(`${item}|${image}`);
    return Promise.resolve(null);
  });
  assertEquals(await cache.load("../..", "..%2f..%2fsecret"), null);
  assertEquals(asked, ["../..|..%2f..%2fsecret"]);
});
