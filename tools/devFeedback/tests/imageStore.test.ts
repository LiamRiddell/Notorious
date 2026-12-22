import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { ArgumentError, LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import { FEEDBACK_IMAGE_LIMITS } from "../images.ts";
import { capture, temporaryStore } from "./fixtures.ts";
import { jpegBytes, pngBytes, textBytes } from "./imageFixtures.ts";

const details = { role: "picked", alt: "The Save button", by: "owner" } as const;

Deno.test("imageStore: a picture is kept, listed on its item and read back", async () => {
  const { store, root, done } = await temporaryStore();
  try {
    const item = await store.add(capture("hello"));
    const image = await store.addImage(item.id, pngBytes(50, 40, 200), details);
    assertEquals([image.width, image.height, image.mime, image.bytes], [50, 40, "image/png", 200]);
    const view = await store.get(item.id);
    assertEquals(view.images?.map((shown) => shown.id), [image.id]);
    const read = await store.images.read(item.id, image.id);
    assertEquals(read.bytes.byteLength, 200);
    // Both files are in the item's folder, and nothing else is.
    const names = [...Deno.readDirSync(join(root, "images", item.id))].map((entry) => entry.name);
    assertEquals(names.sort(), [`${image.id}.json`, `${image.id}.png`]);
  } finally {
    await done();
  }
});

Deno.test("imageStore: an item with no pictures shows none, and a missing item is refused", async () => {
  const { store, done } = await temporaryStore();
  try {
    const item = await store.add(capture("hello"));
    assertEquals((await store.get(item.id)).images, undefined);
    await assertRejects(
      () => store.addImage("fb-zzzzzzzz-000000", pngBytes(), details),
      NotFoundError,
    );
  } finally {
    await done();
  }
});

Deno.test("imageStore: a file that is not a picture, an empty one and an oversized one are refused", async () => {
  const { store, root, done } = await temporaryStore();
  try {
    const item = await store.add(capture("hello"));
    await assertRejects(() => store.addImage(item.id, textBytes(), details), ArgumentError);
    await assertRejects(() => store.addImage(item.id, new Uint8Array(0), details), ArgumentError);
    const big = pngBytes(40, 30, FEEDBACK_IMAGE_LIMITS.bytes + 1);
    await assertRejects(() => store.addImage(item.id, big, details), LimitExceededError);
    await assertRejects(
      () => store.addImage(item.id, pngBytes(), Object.assign({}, details, { role: "script" })),
      ArgumentError,
    );
    // Nothing was written for any of them.
    assertEquals([...Deno.readDirSync(join(root))].some((entry) => entry.name === "images"), false);
    // A picture exactly at the limit is kept.
    const exact = pngBytes(40, 30, FEEDBACK_IMAGE_LIMITS.bytes);
    assertEquals(
      (await store.addImage(item.id, exact, details)).bytes,
      FEEDBACK_IMAGE_LIMITS.bytes,
    );
  } finally {
    await done();
  }
});

Deno.test("imageStore: an item holds 50 pictures and refuses the 51st", async () => {
  const { store, done } = await temporaryStore();
  try {
    const item = await store.add(capture("hello"));
    for (let count = 0; count < FEEDBACK_IMAGE_LIMITS.perItem; count += 1) {
      await store.addImage(item.id, count % 2 === 0 ? pngBytes() : jpegBytes(), details);
    }
    assertEquals((await store.get(item.id)).images?.length, 50);
    await assertRejects(() => store.addImage(item.id, pngBytes(), details), LimitExceededError);
  } finally {
    await done();
  }
});

Deno.test("imageStore: ids that reach for another folder are refused and read nothing", async () => {
  const { store, root, done } = await temporaryStore();
  try {
    const item = await store.add(capture("hello"));
    // A secret file sits beside the store; no hostile id may reach it.
    const image = await store.addImage(item.id, pngBytes(), details);
    await Deno.writeTextFile(join(root, "secret.txt"), "private");
    for (
      const hostile of ["../items", "..", "../../x", "fb-aaaaaaaa-000000/../..", "a/b", "C:\\x", ""]
    ) {
      await assertRejects(() => store.images.list(hostile), ArgumentError);
      await assertRejects(() => store.images.read(hostile, image.id), ArgumentError);
      await assertRejects(
        () => store.images.add(hostile, pngBytes(), details),
        ArgumentError,
      );
    }
    for (
      const hostile of ["../secret", "..", "img-aaaaaaaa-000000/..", "constructor", "__proto__"]
    ) {
      await assertRejects(() => store.images.read(item.id, hostile), ArgumentError);
    }
    await assertRejects(() => store.images.read(item.id, "img-aaaaaaaa-000000"), NotFoundError);
  } finally {
    await done();
  }
});

Deno.test("imageStore: a description without its bytes, or a hand edit, is left out and never fatal", async () => {
  // One picture is kept, one loses its bytes, one file is not JSON and one claims a size past the limit.
  const { store, root, done } = await temporaryStore();
  try {
    const item = await store.add(capture("hello"));
    const kept = await store.addImage(item.id, pngBytes(), details);
    const lost = await store.addImage(item.id, pngBytes(), details);
    await Deno.remove(join(root, "images", item.id, `${lost.id}.png`));
    await Deno.writeTextFile(
      join(root, "images", item.id, "img-aaaaaaaa-111111.json"),
      "{not json",
    );
    await Deno.writeTextFile(
      join(root, "images", item.id, "img-aaaaaaaa-222222.json"),
      JSON.stringify({ ...kept, id: "img-aaaaaaaa-333333", width: 99_999 }),
    );
    assertEquals((await store.get(item.id)).images?.map((shown) => shown.id), [kept.id]);
    assert(await store.images.read(item.id, kept.id));
  } finally {
    await done();
  }
});

Deno.test("imageStore: two pictures added at once both land", async () => {
  const { store, done } = await temporaryStore();
  try {
    const item = await store.add(capture("hello"));
    await Promise.all([
      store.addImage(item.id, pngBytes(), details),
      store.addImage(item.id, jpegBytes(), { ...details, role: "after", by: "agent" }),
    ]);
    assertEquals((await store.get(item.id)).images?.length, 2);
  } finally {
    await done();
  }
});
