/**
 * @module
 * A vault's tree settings changed by another device while the vault is open (#2290): the health
 * answer names a signature of the settings, the vault asks its worker for them when the signature
 * is not the one it holds, and tells the page only when a setting really changed. The worker is a
 * fake that answers the signature and the settings by hand.
 */
import "#every-plugin-model";
import { assertEquals } from "@std/assert";
import type { TreeEntry } from "@notorious/model";
import { ArgumentError } from "@notorious/validation/errors";
import type { VaultRecord } from "@notorious/vault";
import { AttachedVault, type AttachedVaultEvent, HEALTHY } from "../src/attachedVault.ts";
import { heldSignature } from "../src/settingsRefresh.ts";
import type { VaultThread } from "../src/vaultThread.ts";

const RECORD: VaultRecord = {
  id: "01JB8Q00000000000000000VLT",
  name: "Trip",
  path: ".",
  lastOpened: "2026-10-25T00:00:00.000Z",
};

/**
 * A worker that answers the `vault.settings` request with the retention `answer` gives, and counts
 * the requests. The thread's copies start at 30 days, as a fresh vault holds them.
 */
function worker(answer: (asked: number) => Promise<string>) {
  const state = { asked: 0 };
  const thread: VaultThread = Object.assign(Object.create(null), {
    entries: [],
    retention: "30d",
    railLayout: { state: "none" },
    brandColors: [],
    templates: [],
    stylePresets: [],
    health: () => Promise.resolve(HEALTHY),
    async assetRequest() {
      const retention = await answer(++state.asked);
      return {
        entries: [],
        retention,
        railLayout: { state: "none" },
        brandColors: [],
        templates: [],
        stylePresets: [],
      };
    },
  });
  return { thread, state };
}

/**
 * Lets every promise that can settle settle.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function heard() {
  const events: AttachedVaultEvent[] = [];
  return { events, emit: (event: AttachedVaultEvent) => events.push(event) };
}

Deno.test("settings: a new signature reads the settings once and tells the page", async () => {
  const mine = worker(() => Promise.resolve("7d"));
  const { events, emit } = heard();
  const vault = new AttachedVault(RECORD, mine.thread, emit);
  vault.setHealth({ ...HEALTHY, settingsSignature: "a" });
  await settle();
  assertEquals(mine.state.asked, 1);
  assertEquals(events.map((event) => event.type), ["app.changed"]);
  // The same signature again reads nothing: the page's own change does not loop.
  vault.setHealth({ ...HEALTHY, settingsSignature: "a" });
  await settle();
  assertEquals(mine.state.asked, 1);
  assertEquals(events.length, 1);
});

Deno.test("settings: a merge that changed nothing reads once and tells the page nothing", async () => {
  const mine = worker(() => Promise.resolve("30d"));
  const { events, emit } = heard();
  const vault = new AttachedVault(RECORD, mine.thread, emit);
  vault.setHealth({ ...HEALTHY, settingsSignature: "a" });
  await settle();
  assertEquals(mine.state.asked, 1);
  assertEquals(events, []);
  // The signature is not part of what the page is told of health.
  assertEquals(vault.health, HEALTHY);
});

Deno.test("settings: a damaged answer leaves the copies and is not asked again for the same signature", async () => {
  const mine = worker(() => Promise.reject(new ArgumentError({ message: "damaged setting" })));
  const { events, emit } = heard();
  const vault = new AttachedVault(RECORD, mine.thread, emit);
  vault.setHealth({ ...HEALTHY, settingsSignature: "a" });
  await settle();
  vault.setHealth({ ...HEALTHY, settingsSignature: "a" });
  await settle();
  assertEquals(mine.state.asked, 1);
  assertEquals(events, []);
  // A later change is read again, and a good answer then shows.
  const asked = mine.state.asked;
  vault.setHealth({ ...HEALTHY, settingsSignature: "b" });
  await settle();
  assertEquals(mine.state.asked, asked + 1);
});

Deno.test("settings: two changes at once are read one at a time and land together", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const mine = worker(async (asked) => {
    if (asked === 1) await gate;
    return "7d";
  });
  const { events, emit } = heard();
  const vault = new AttachedVault(RECORD, mine.thread, emit);
  vault.setHealth({ ...HEALTHY, settingsSignature: "a" });
  vault.setHealth({ ...HEALTHY, settingsSignature: "b" });
  await settle();
  // The second signature waits for the first read to end rather than starting beside it.
  assertEquals(mine.state.asked, 1);
  release();
  await settle();
  assertEquals(mine.state.asked, 2);
  assertEquals(heldSignature(mine.thread), "b");
  assertEquals(events.length, 1);
});

Deno.test("settings: a health answer with no signature reads nothing", async () => {
  const mine = worker(() => Promise.resolve("7d"));
  const vault = new AttachedVault(RECORD, mine.thread, () => {});
  vault.setHealth(HEALTHY);
  await settle();
  assertEquals(mine.state.asked, 0);
});

Deno.test("settings: the health read keeps a signature that is text and drops one that is not", async () => {
  const { readHealth } = await import("../src/vaultHealthRead.ts");
  assertEquals(readHealth({ settingsSignature: "ab.1" }).settingsSignature, "ab.1");
  assertEquals(readHealth({ settingsSignature: 7 }).settingsSignature, undefined);
  assertEquals(readHealth({ settingsSignature: "x".repeat(500) }).settingsSignature?.length, 64);
  assertEquals(
    readHealth(JSON.parse('{"__proto__":{"settingsSignature":"a"}}')).settingsSignature,
    undefined,
  );
});

/**
 * A thread whose entries are replaced by a change made here while its settings are being read.
 */
function racing(during: (thread: VaultThread) => void) {
  const gate = Promise.withResolvers<void>();
  const thread: VaultThread = Object.assign(Object.create(null), {
    entries: [],
    retention: "30d",
    railLayout: { state: "none" },
    brandColors: [],
    templates: [],
    stylePresets: [],
    async assetRequest() {
      await gate.promise;
      // The answer was made before the change made here, so it holds the old entries.
      return {
        entries: [],
        retention: "30d",
        railLayout: { state: "none" },
        brandColors: [],
        templates: [],
        stylePresets: [],
      };
    },
  });
  return { thread, finish: () => (during(thread), gate.resolve()) };
}

Deno.test("settings: a create made here during a refresh is not overwritten by the older answer", async () => {
  const { refreshSettings } = await import("../src/settingsRefresh.ts");
  const made: TreeEntry = {
    id: "p1",
    kind: "project",
    name: "New",
    parent: null,
    index: 0,
    documentId: null,
  };
  const { thread, finish } = racing((held) => {
    held.entries = [made];
  });
  const reading = refreshSettings(thread, "1");
  finish();
  await reading;
  assertEquals(thread.entries, [made]);
  // The answer was not trusted, so the signature is not recorded and the next check reads again.
  assertEquals(heldSignature(thread), null);
});

Deno.test("settings: a delete made here during a refresh does not bring the entry back", async () => {
  const { refreshSettings } = await import("../src/settingsRefresh.ts");
  const { thread, finish } = racing((held) => {
    held.entries = [];
  });
  const old: TreeEntry = {
    id: "p1",
    kind: "project",
    name: "Old",
    parent: null,
    index: 0,
    documentId: null,
  };
  Object.assign(thread, { entries: [old] });
  const reading = refreshSettings(thread, "1");
  finish();
  await reading;
  assertEquals(thread.entries, []);
  assertEquals(heldSignature(thread), null);
});

Deno.test("settings: a rename made here during a refresh is kept over the older name", async () => {
  const { refreshSettings } = await import("../src/settingsRefresh.ts");
  const first: TreeEntry = {
    id: "p1",
    kind: "project",
    name: "Old",
    parent: null,
    index: 0,
    documentId: null,
  };
  const { thread, finish } = racing((held) => {
    held.entries = [{ ...first, name: "Renamed" }];
  });
  Object.assign(thread, { entries: [first] });
  const reading = refreshSettings(thread, "1");
  finish();
  await reading;
  assertEquals(thread.entries.map((entry) => entry.name), ["Renamed"]);
  assertEquals(heldSignature(thread), null);
});

/**
 * A thread holding `entries`, whose worker answers `answered` as the tree's entries.
 */
function comparing(held: readonly TreeEntry[], answered: readonly TreeEntry[]): VaultThread {
  return Object.assign(Object.create(null), {
    entries: held,
    retention: "30d",
    railLayout: { state: "none" },
    brandColors: [],
    templates: [],
    stylePresets: [],
    assetRequest: () =>
      Promise.resolve({
        entries: answered,
        retention: "30d",
        railLayout: { state: "none" },
        brandColors: [],
        templates: [],
        stylePresets: [],
      }),
  });
}

/**
 * `count` projects, the way a tree of that size holds them.
 */
function projects(count: number): TreeEntry[] {
  return Array.from({ length: count }, (_, at): TreeEntry => ({
    id: `${at}@1`,
    kind: "project",
    name: `P${at}`,
    parent: null,
    index: at,
    documentId: null,
  }));
}

Deno.test("settings: a refresh compares per entry: a new entry, a rename and no change (#3168)", async () => {
  const { refreshSettings } = await import("../src/settingsRefresh.ts");
  const held = projects(50);
  assertEquals(await refreshSettings(comparing(held, projects(51)), "2"), true, "a new entry");
  const renamed = projects(50);
  const last = renamed.pop();
  if (last !== undefined) renamed.push({ ...last, name: "Other" });
  assertEquals(await refreshSettings(comparing(held, renamed), "2"), true, "a rename");
  const same = comparing(held, projects(50));
  assertEquals(await refreshSettings(same, "2"), false, "a merge that changed nothing");
  assertEquals(heldSignature(same), "2");
});

Deno.test("settings: a tree of 100,000 entries that grew by one is told apart without a walk (#3168)", async () => {
  const { refreshSettings, sameData } = await import("../src/settingsRefresh.ts");
  const held = projects(99_999);
  const grown = projects(100_000);
  const thread = comparing(held, grown);
  // The count of entries read tells the work: a list of another length is told at once.
  let reads = 0;
  const counted = new Proxy(held, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  assertEquals(sameData(counted, grown), false);
  assertEquals(reads, 0, "no entry was read to see the lengths differ");
  assertEquals(await refreshSettings(thread, "2"), true);
});

Deno.test("sameData: hostile: prototype names, look-alikes, other shapes and NaN are told by their data", async () => {
  const { sameData } = await import("../src/settingsRefresh.ts");
  assertEquals(sameData(JSON.parse('{"__proto__":1}'), JSON.parse('{"__proto__":1}')), true);
  assertEquals(sameData(JSON.parse('{"__proto__":1}'), {}), false);
  assertEquals(sameData({ constructor: 1 }, { toString: 1 }), false);
  assertEquals(sameData({ name: "Trip" }, { name: "Тrip" }), false, "a Cyrillic Т is not a T");
  assertEquals(sameData([], {}), false);
  assertEquals(sameData({}, []), false);
  assertEquals(sameData(null, {}), false);
  assertEquals(sameData(null, null), true);
  assertEquals(sameData(Number.NaN, Number.NaN), true);
  assertEquals(sameData([1, [2, { a: [3] }]], [1, [2, { a: [3] }]]), true);
  assertEquals(sameData([1, [2, { a: [3] }]], [1, [2, { a: [4] }]]), false);
  assertEquals(sameData({ a: undefined }, { b: undefined }), false);
});
