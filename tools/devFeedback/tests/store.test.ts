import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import { ArgumentError, ConflictError, NotFoundError } from "@notorious/validation/errors";
import { foldItem, nextStatus } from "../store.ts";
import { capture, temporaryStore } from "./fixtures.ts";

Deno.test("store: a comment is kept and listed with its status and number", async () => {
  const { store, done } = await temporaryStore();
  try {
    const first = await store.add(capture("first"));
    const second = await store.add(capture("second"));
    const views = await store.list();
    assertEquals(views.map((view) => [view.number, view.status, view.text]), [
      [1, "open", "first"],
      [2, "open", "second"],
    ]);
    assert(first.id < second.id || first.id !== second.id);
  } finally {
    await done();
  }
});

Deno.test("store: the lifecycle claim, fix, reopen, claim again, dismiss", async () => {
  const { store, done } = await temporaryStore();
  try {
    const { id } = await store.add(capture());
    assertEquals((await store.claim(id, "agent one")).status, "claimed");
    const fixed = await store.fix(id, "made it 44 px");
    assertEquals([fixed.status, fixed.note, fixed.claimedBy], [
      "fixed",
      "made it 44 px",
      "agent one",
    ]);
    const reopened = await store.reopen(id, "owner", "still small");
    assertEquals([reopened.status, reopened.generation, reopened.note], [
      "reopened",
      1,
      "still small",
    ]);
    assertEquals((await store.claim(id, "agent two")).claimedBy, "agent two");
    assertEquals((await store.dismiss(id, "owner")).status, "dismissed");
    await assertRejects(() => store.dismiss(id, "owner"), ConflictError);
  } finally {
    await done();
  }
});

Deno.test("store: two claimers racing, exactly one wins and the other is told who", async () => {
  const { store, done } = await temporaryStore();
  try {
    const { id } = await store.add(capture());
    const results = await Promise.allSettled([
      store.claim(id, "alpha"),
      store.claim(id, "beta"),
      store.claim(id, "gamma"),
    ]);
    const won = results.filter((result) => result.status === "fulfilled");
    assertEquals(won.length, 1);
    for (const result of results) {
      if (result.status === "rejected") assert(result.reason instanceof ConflictError);
    }
    const view = await store.get(id);
    assertEquals(view.status, "claimed");
    // The claimer on record is the one that won.
    assert(won[0]?.status === "fulfilled" && won[0].value.claimedBy === view.claimedBy);
  } finally {
    await done();
  }
});

Deno.test("store: a fix needs a claim, a reopen needs something to reopen", async () => {
  const { store, done } = await temporaryStore();
  try {
    const { id } = await store.add(capture());
    await assertRejects(() => store.fix(id, "done"), ConflictError);
    await assertRejects(() => store.reopen(id, "owner"), ConflictError);
    await store.claim(id, "agent");
    await assertRejects(() => store.claim(id, "other"), ConflictError, `claimed by "agent"`);
  } finally {
    await done();
  }
});

Deno.test("store: hostile ids never leave the store", async () => {
  const { store, done } = await temporaryStore();
  try {
    for (
      const id of [...PATH_ESCAPES, ...PROTOTYPE_WORDS, "", "fb-", "../items/x", "fb-aaaaaa-zzzzzz"]
    ) {
      await assertRejects(() => store.get(id), ArgumentError);
      await assertRejects(() => store.claim(id, "agent"), ArgumentError);
    }
    await assertRejects(() => store.get("fb-aaaaaa-abcdef"), NotFoundError);
  } finally {
    await done();
  }
});

Deno.test("store: hostile captures are refused and nothing is written", async () => {
  const { store, root, done } = await temporaryStore();
  try {
    const huge = capture("x".repeat(4_001));
    const prototypeKey = JSON.parse(
      '{"comment":"hi","__proto__":{"polluted":true}}',
    );
    const extra = { ...capture(), surprise: "field" };
    const badTag = {
      ...capture(),
      element: { ...capture().element, attributes: JSON.parse('{"__proto__":"x"}') },
    };
    for (const bad of [huge, prototypeKey, extra, badTag, null, "text", 5, [], {}]) {
      await assertRejects(() => store.add(bad), ArgumentError);
    }
    assertEquals(Object.hasOwn({}, "polluted"), false);
    assertEquals((await store.list()).length, 0);
    const names = [];
    for await (const entry of Deno.readDir(join(root, "items"))) names.push(entry.name);
    assertEquals(names, []);
  } finally {
    await done();
  }
});

Deno.test("store: script-shaped and look-alike text is kept as text", async () => {
  const { store, done } = await temporaryStore();
  try {
    const words = "<img src=x onerror=alert(1)></script><b>‮ evil​";
    const { id } = await store.add(capture(words));
    assertEquals((await store.get(id)).text, words);
  } finally {
    await done();
  }
});

Deno.test("store: a file half written by a killed process is skipped, not fatal", async () => {
  const { store, root, done } = await temporaryStore();
  try {
    const { id } = await store.add(capture());
    // A temporary file left by a write that never finished, a truncated item, and a stray event.
    await Deno.writeTextFile(join(root, "items", ".tmp-dead"), '{"id":"fb-');
    await Deno.writeTextFile(join(root, "items", "fb-zzzzzz-000000.json"), '{"id":"fb-zzzz');
    await Deno.mkdir(join(root, "events", id), { recursive: true });
    await Deno.writeTextFile(join(root, "events", id, "2026-claimed-aa.json"), "");
    await Deno.writeTextFile(join(root, "events", id, "garbage.json"), "not json");
    const views = await store.list();
    assertEquals(views.map((view) => [view.id, view.status]), [[id, "open"]]);
    // The item can still be claimed: the broken events were never part of its history.
    assertEquals((await store.claim(id, "agent")).status, "claimed");
  } finally {
    await done();
  }
});

Deno.test("store: fifty comments across routes raised quickly are all kept in order", async () => {
  let tick = 0;
  const { store, done } = await temporaryStore(() =>
    new Date(Date.UTC(2026, 11, 6, 10, 0, 0, tick++))
  );
  try {
    const added = await Promise.all(
      Array.from({ length: 50 }, (_, index) => {
        const made = capture(`comment ${index}`, `div:nth-of-type(${index + 1})`);
        return store.add({ ...made, page: { ...made.page, screen: `route ${index % 7}` } });
      }),
    );
    assertEquals(new Set(added.map((item) => item.id)).size, 50);
    const views = await store.list();
    assertEquals(views.length, 50);
    assertEquals(
      views.map((view) => view.number),
      Array.from({ length: 50 }, (_, index) => index + 1),
    );
    assertEquals(new Set(views.map((view) => view.capture?.page.screen)).size, 7);
  } finally {
    await done();
  }
});

Deno.test("store: the status rules", () => {
  assertEquals(nextStatus("open", "claimed"), "claimed");
  assertEquals(nextStatus("claimed", "claimed"), null);
  assertEquals(nextStatus("open", "fixed"), null);
  assertEquals(nextStatus("claimed", "fixed"), "fixed");
  assertEquals(nextStatus("fixed", "reopened"), "reopened");
  assertEquals(nextStatus("open", "reopened"), null);
  assertEquals(nextStatus("dismissed", "reopened"), "reopened");
  assertEquals(nextStatus("dismissed", "dismissed"), null);
  assertEquals(nextStatus("fixed", "dismissed"), "dismissed");
});

Deno.test("foldItem: events that do not apply are ignored, whatever order they were written", () => {
  const item = {
    id: "fb-aaaaaa-abcdef",
    receivedAt: "2026-12-06T10:00:00.000Z",
    capture: capture(),
  };
  const event = (
    kind: "claimed" | "fixed" | "reopened" | "dismissed",
    at: string,
    by = "a",
    generation = 0,
  ) => ({
    name: `${at}-${kind}`,
    event: { id: item.id, kind, by, note: "", at, generation },
  });
  const stamp = (second: number) => `2026-12-06T10:00:0${second}.000Z`;
  // A fix before any claim, a claim of an old generation after a reopen, and a duplicate claim.
  const folded = foldItem(item, [
    event("fixed", stamp(1)),
    event("claimed", stamp(2), "first"),
    event("claimed", stamp(3), "second"),
    event("fixed", stamp(4), "first"),
    event("reopened", stamp(5), "owner"),
    event("claimed", stamp(6), "late", 0),
  ], 1);
  assertEquals([folded.status, folded.generation, folded.claimedBy], ["reopened", 1, undefined]);
});

Deno.test("store: an element tag that is not a tag name is refused (a[, *, huge, script-shaped)", async () => {
  // Every hostile tag is refused, then real tag names (custom elements, upper case) are kept.
  const { store, done } = await temporaryStore();
  try {
    for (
      const tag of [
        "a[",
        "*",
        "a b",
        "a,b",
        "div>p",
        "1div",
        "<script>",
        "a".repeat(41),
        "div\n",
        "",
      ]
    ) {
      const bad = { ...capture(), element: { ...capture().element, tag } };
      await assertRejects(() => store.add(bad), ArgumentError, undefined, tag);
    }
    for (const tag of ["div", "my-element", "H1"]) {
      await store.add({ ...capture(), element: { ...capture().element, tag } });
    }
    assertEquals((await store.list()).length, 3);
  } finally {
    await done();
  }
});
