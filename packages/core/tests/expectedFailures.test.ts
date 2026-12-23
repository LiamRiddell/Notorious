/**
 * @module
 * The core's catches with a fallback (#1288, ADR-0326): each answers the fallback it always had
 * for the failure it expects, and hands anything else to the log rather than dropping it. A
 * refusal is the answer and is not logged; a write queue's failure stays its caller's and is not
 * logged twice; a worker that fails to start is tried again on next use.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import type { WorkerChannel } from "@notorious/protocol";
import { ArgumentError, IOError, NotFoundError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { MemoryAppState, newId } from "@notorious/vault";
import { ProviderStore } from "../src/providerStore.ts";
import { DeviceState } from "../src/deviceState.ts";
import { FileKeyStore } from "../src/fileKeyStore.ts";
import { type KeyStore, MemoryKeyStore } from "../src/keyStore.ts";
import { NO_RELEASE_SOURCE } from "../src/releasePort.ts";
import { SearchService, searchThread } from "../src/searchService.ts";
import { startThread } from "../src/threads.ts";
import { UpdateCheck } from "../src/updateCheck.ts";

const MODEL = "01JB8Q00000000000000000MD1";
const BOARD = "01JB8Q00000000000000000BEN";
const HOSTED = { kind: "hosted", address: "https://models.example.com/v1" };

/**
 * Providers over `state` and `keys`, with nothing else to let go of when one is removed.
 */
function providersOver(state: MemoryAppState, keys: KeyStore): ProviderStore {
  return new ProviderStore(state, keys, newId, { forget: () => Promise.resolve() });
}

/**
 * The codes of the errors `run` logged, in order.
 */
async function loggedCodes(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    await run();
  } finally {
    unroute();
  }
  return lines.map((line) => String(JSON.parse(line).error.code));
}

/**
 * App state whose setting reads fail with `failure`, and whose next `writes` setting writes do.
 */
class FailingState extends MemoryAppState {
  readonly #failure: unknown;
  #writes: number;

  constructor(failure: unknown, writes = 0) {
    super();
    this.#failure = failure;
    this.#writes = writes;
  }

  override getSetting(key: string): Promise<unknown> {
    if (this.#failure === null) return super.getSetting(key);
    return Promise.reject(this.#failure);
  }

  override setSetting(key: string, value: string | number | boolean | null): Promise<void> {
    if (this.#writes <= 0) return super.setSetting(key, value);
    this.#writes--;
    return Promise.reject(new IOError({ message: "the disk is full" }));
  }
}

/**
 * A key store that answers nothing but `failure`.
 */
function failingKeys(failure: unknown, kept: KeyStore): KeyStore {
  return {
    kind: "memory",
    put: (model, key, owner) => kept.put(model, key, owner),
    get: () => Promise.reject(failure),
    has: () => Promise.reject(failure),
    remove: (model, owner) => kept.remove(model, owner),
  };
}

Deno.test("expected failures: a setting that cannot be read answers none, and the log hears why", async () => {
  const disk = providersOver(
    new FailingState(new IOError({ message: "locked" })),
    new MemoryKeyStore(),
  );
  assertEquals(await loggedCodes(async () => assertEquals(await disk.list(), [])), ["io.failed"]);
  // A refusal is the answer itself, so nothing is logged for it.
  const refused = new FailingState(new ArgumentError({ message: "that key is refused" }));
  const quiet = providersOver(refused, new MemoryKeyStore());
  assertEquals(await loggedCodes(async () => assertEquals(await quiet.list(), [])), []);
});

Deno.test("expected failures: anything thrown that is not ours is logged as unexpected", async () => {
  for (const word of PROTOTYPE_WORDS) {
    const providers = providersOver(new FailingState(word), new MemoryKeyStore());
    const codes = await loggedCodes(async () => assertEquals(await providers.list(), []));
    assertEquals(codes, ["unexpected"], word);
  }
  const nothing = providersOver(new FailingState(undefined), new MemoryKeyStore());
  assertEquals(await loggedCodes(() => nothing.list()), ["unexpected"]);
});

Deno.test("expected failures: a key store that fails is logged, and the provider asks for its key again", async () => {
  const state = new MemoryAppState();
  const kept = new MemoryKeyStore();
  const added = await providersOver(state, kept).add({ ...HOSTED, key: "sk-0123456789" });
  const providers = providersOver(state, failingKeys(new IOError({ message: "gone" }), kept));
  const codes = await loggedCodes(() =>
    assertRejects(() => providers.credentials(added.id), NotFoundError)
  );
  // Logged by safe facts alone, never as the store's own error (#1646).
  assertEquals(codes, ["key.store-failed"]);
});

Deno.test("expected failures: a change that fails still fails its caller once, and the next one runs", async () => {
  const state = new FailingState(null, 1);
  const providers = providersOver(state, new MemoryKeyStore());
  // The queue waits for the failed change without logging it: the caller hears it.
  const keyed = { ...HOSTED, key: "sk-0123456789" };
  const codes = await loggedCodes(() => assertRejects(() => providers.add(keyed), IOError));
  assertEquals(codes, []);
  assertEquals((await providers.add(keyed)).address, HOSTED.address);
  assertEquals((await providers.list()).length, 1);
});

Deno.test("expected failures: device state a store cannot read is left out, and logged", async () => {
  const device = new DeviceState(new FailingState(new IOError({ message: "locked" })));
  let values: Record<string, string> = { before: "" };
  const codes = await loggedCodes(async () => {
    values = { ...(await device.read(BOARD)).values };
  });
  assertEquals(values, {});
  assertEquals(codes.length > 0 && codes.every((code) => code === "io.failed"), true);
});

Deno.test("expected failures: an update check opens over settings it cannot read, and logs it", async () => {
  const state = new FailingState(new IOError({ message: "locked" }));
  const opened: UpdateCheck[] = [];
  const codes = await loggedCodes(async () => {
    opened.push(
      await UpdateCheck.open({
        source: NO_RELEASE_SOURCE,
        settings: state,
        current: "0.7.0",
        open: () => Promise.resolve(false),
        changed: () => {},
      }, false),
    );
  });
  assertEquals(codes, ["io.failed"]);
  assertEquals(opened.length, 1);
  for (const check of opened) await check.close();
});

Deno.test("expected failures: a key file that cannot be written refuses, logs nothing, and the next write runs", async () => {
  const folder = await Deno.makeTempDir();
  try {
    const store = new FileKeyStore(join(folder, "missing", "keys.json"));
    // The part file was never made, so there is nothing to remove and nothing to log.
    const codes = await loggedCodes(() =>
      assertRejects(() => store.put(MODEL, "key-one"), IOError)
    );
    assertEquals(codes, []);
    await Deno.mkdir(join(folder, "missing"));
    await store.put(MODEL, "key-one");
    assertEquals(await store.get(MODEL), "key-one");
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("expected failures: a search worker that fails to start is refused once, then started", async () => {
  let starts = 0;
  const start = async (): Promise<WorkerChannel> => {
    starts++;
    if (starts === 1) throw new IOError({ message: "the worker would not start" });
    return (await startThread(searchThread(null), { vault: ".", searchIndex: "." })).channel;
  };
  const service = new SearchService({
    history: () => Promise.reject(new IOError({ message: "no history" })),
    pauseMs: 5,
    startWorker: start,
  });
  const query = { query: "alpha", limit: 5, boards: [BOARD], kinds: null };
  try {
    await assertRejects(() => service.query(query), IOError, "the worker would not start");
    assertEquals((await service.query(query)).total, 0);
    assertEquals(starts, 2);
  } finally {
    // The failed start was forgotten, so closing logs nothing for it.
    assertEquals(await loggedCodes(() => service.close()), []);
  }
});
