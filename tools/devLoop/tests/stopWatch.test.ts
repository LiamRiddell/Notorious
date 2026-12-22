import { assert, assertEquals, assertRejects } from "@std/assert";
import { NotFoundError } from "@notorious/validation/errors";
import { STOP_NOTE } from "../../devFeedback/schema.ts";
import { capture, temporaryStore } from "../../devFeedback/tests/fixtures.ts";
import { stopRequested } from "../stopWatch.ts";

/**
 * Counts the files read while `work` runs, by the folder they sit in.
 */
async function countReads(work: () => Promise<void>): Promise<{ items: number; events: number }> {
  const original = Deno.readTextFile;
  const counts = { items: 0, events: 0 };
  Deno.readTextFile = (path: string | URL, options?: Deno.ReadFileOptions) => {
    const text = String(path).replaceAll("\\", "/");
    if (text.includes("/items/")) counts.items += 1;
    if (text.includes("/events/")) counts.events += 1;
    return original(path, options);
  };
  try {
    await work();
  } finally {
    Deno.readTextFile = original;
  }
  return counts;
}

Deno.test("stopRequested: with 200 items one check reads one item, not the store", async () => {
  const { store, done } = await temporaryStore();
  try {
    let wanted = "";
    for (let index = 0; index < 200; index++) {
      const { id } = await store.add(capture(`item ${index}`));
      if (index === 150) wanted = id;
    }
    await store.addToThread(wanted, "noted", "owner", STOP_NOTE);
    let stopped = false;
    const counts = await countReads(async () => {
      stopped = await stopRequested(store, wanted, "2000-01-01T00:00:00.000Z");
    });
    assertEquals(stopped, true);
    assertEquals(counts.items, 1);
    assert(counts.events <= 2, `read ${counts.events} event files`);
  } finally {
    await done();
  }
});

Deno.test("stopRequested: the owner's note stops, an old note and another thread do not", async () => {
  const { store, done } = await temporaryStore();
  try {
    const first = await store.add(capture("one"));
    const second = await store.add(capture("two"));
    await store.addToThread(first.id, "noted", "owner", STOP_NOTE);
    assertEquals(await stopRequested(store, first.id, "2000-01-01T00:00:00.000Z"), true);
    assertEquals(await stopRequested(store, first.id, "2999-01-01T00:00:00.000Z"), false);
    assertEquals(await stopRequested(store, second.id, "2000-01-01T00:00:00.000Z"), false);
  } finally {
    await done();
  }
});

Deno.test("stopRequested: an unknown or hostile id is refused, not read through", async () => {
  const { store, done } = await temporaryStore();
  try {
    await assertRejects(() => stopRequested(store, "fb-00000000-abcdef", ""), NotFoundError);
    await assertRejects(() => stopRequested(store, "../../etc/passwd", ""));
    await assertRejects(() => stopRequested(store, "__proto__", ""));
  } finally {
    await done();
  }
});
