/**
 * A vault worker begun ahead of its vault (ADR-0434 §19): it is claimed once, let go when the
 * start is refused before it, and a worker that fails to load is reported by the start that
 * claims it or logged when none does, never left as a rejection nobody heard. Create vault starts
 * one vault worker, granted its crash journal from the first file.
 */
import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { ArgumentError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { VaultSpawn } from "../src/vaultSpawn.ts";
import { VaultThread } from "../src/vaultThread.ts";
import { removeWithRetry } from "#test-kit";

/**
 * Runs `body` while counting the rejections nobody handled, and answers how many there were.
 */
async function countUnhandled(body: () => Promise<void>): Promise<number> {
  let unhandled = 0;
  const listener = (event: PromiseRejectionEvent) => {
    unhandled += 1;
    event.preventDefault();
  };
  globalThis.addEventListener("unhandledrejection", listener);
  try {
    await body();
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    globalThis.removeEventListener("unhandledrejection", listener);
  }
  return unhandled;
}

/**
 * A temporary folder for one test, removed afterwards.
 */
async function withFolder(body: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-spawn-" }));
  try {
    await body(root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * A thread start that fails, as a worker whose code cannot load does.
 */
const failingStart = () =>
  Promise.reject(new ArgumentError({ code: "worker.setup", message: "the code did not load" }));

Deno.test("vault spawn: the worker begun is handed out once, answering", async () => {
  await withFolder(async (root) => {
    const spawn = VaultSpawn.begin(root, null);
    assertEquals(spawn.folder, root);
    assertEquals(spawn.journal, null);
    const thread = await spawn.thread();
    assertEquals(thread.specification.role, "vault-io");
    await assertRejects(() => spawn.thread(), ArgumentError, "one start");
    // Letting go of a claimed worker leaves it to its owner.
    await spawn.discard();
    assert((await thread.channel.ping(30_000)) !== undefined);
    thread.channel.close();
  });
});

Deno.test("vault spawn: a worker let go unclaimed is stopped and cannot be claimed", async () => {
  await withFolder(async (root) => {
    const spawn = VaultSpawn.begin(root, join(root, "journal"));
    await spawn.discard();
    await spawn.discard();
    await assertRejects(() => spawn.thread(), ArgumentError, "one start");
  });
});

Deno.test("vault spawn: a worker that fails to load is thrown by its claim, never unheard", async () => {
  const unhandled = await countUnhandled(async () => {
    const claimed = VaultSpawn.begin("vault", null, failingStart);
    await assertRejects(() => claimed.thread(), ArgumentError, "did not load");
    // One nobody claims is logged by its discard, with no rejection left over.
    const unclaimed = VaultSpawn.begin("vault", null, failingStart);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await unclaimed.discard();
  });
  assertEquals(unhandled, 0);
});

Deno.test("vault spawn: a start refused while the worker loads lets the worker go", async () => {
  await withFolder(async (root) => {
    const spawn = VaultSpawn.begin(root, null);
    const refusal = new ArgumentError({ code: "worker.setup", message: "the key store refused" });
    const thrown = await assertRejects(() => spawn.during(() => Promise.reject(refusal)));
    assertEquals(thrown, refusal);
    await assertRejects(() => spawn.thread(), ArgumentError, "one start");
    assertEquals(await spawn.during(() => Promise.resolve(7)), 7);
  });
});

Deno.test("vault spawn: a worker begun for another folder or journal is refused and let go", async () => {
  await withFolder(async (root) => {
    const device = crypto.getRandomValues(new Uint8Array(32));
    const replica = newId();
    for (const [folder, journal] of [[join(root, "other"), null], [root, join(root, "j")]]) {
      const spawn = VaultSpawn.begin(folder ?? root, journal ?? null);
      const refused = await assertRejects(() =>
        VaultThread.start(root, replica, device, true, null, null, null, spawn)
      );
      assertInstanceOf(refused, ArgumentError);
      await assertRejects(() => spawn.thread(), ArgumentError, "one start");
    }
  });
});

Deno.test("create vault: one vault worker makes the vault and keeps its journal", async () => {
  await withFolder(async (root) => {
    const begun: (string | null)[] = [];
    const begin = VaultSpawn.begin;
    VaultSpawn.begin = (folder, journal, start) => {
      begun.push(journal);
      return begin(folder, journal, start);
    };
    const journals = join(root, "Journals");
    const core = await AppCore.start(
      {
        appState: new MemoryAppState(),
        person: "Sam",
        defaultLocation: join(root, "Documents"),
        journalFolder: journals,
      },
      () => newId(),
    );
    try {
      await core.createVault("Trip", root);
      assertEquals(begun.length, 1, "one vault worker");
      assert(begun[0]?.startsWith(journals), "granted its journal from the start");
    } finally {
      VaultSpawn.begin = begin;
      await core.close();
    }
    // The asset registry, written behind the answer, is in the vault once it has closed.
    const manifest = JSON.parse(await Deno.readTextFile(join(root, "Trip", "notorious.json")));
    assertEquals(typeof manifest.id, "string");
    const registry = await Deno.stat(join(root, "Trip", "assets", "doc.json"));
    assert(registry.isFile, "the asset registry was made");
  });
});
