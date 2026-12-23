/**
 * @module
 * Knowing which models each provider offers (ADR-0539 decision 3, agent chat step 12b): a good
 * list is kept and a bad answer never replaces it, the key is read for the call and goes nowhere
 * else, a provider asked twice at once is asked once, the start asks at most three at a time and
 * one provider's failure never stops the rest, a stale list is asked again when the menu opens,
 * and a source that cannot discover, fails or dies is a reason, never a crash.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  ArgumentError,
  IOError,
  isNotoriousError,
  NotFoundError,
} from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import type { Discovery } from "@notorious/ai-providers/discovery";
import { KeyStoreLocked } from "../src/encryptedKeyStore.ts";
import { type KeyOwner, MemoryKeyStore } from "../src/keyStore.ts";
import type { DiscoverCall } from "../src/modelDiscover.ts";
import { ModelSetup } from "../src/modelSetup.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import {
  LIST_STALE_MILLISECONDS,
  MAX_START_DISCOVERIES,
  ProviderDiscovery,
  testOf,
} from "../src/providerDiscovery.ts";
import { ProviderLists } from "../src/providerLists.ts";
import { removeWithRetry } from "#test-kit";

const KEY = "sk-SECRETKEY-0123456789abcdef4f2c";
const GOOD: Discovery = { offered: true, models: ["m1", "m2"], truncated: false };

/**
 * A key store that can be shut.
 */
class ShutKeys extends MemoryKeyStore {
  shut = false;

  override get(model: string, owner?: KeyOwner): Promise<string | null> {
    return this.shut ? Promise.reject(new KeyStoreLocked()) : super.get(model, owner);
  }
}

/**
 * A model source that answers `discover` from `answer` and records each call.
 */
function source(answer: (call: DiscoverCall) => Promise<Discovery> | Discovery = () => GOOD) {
  const calls: DiscoverCall[] = [];
  const stand: ModelSource = {
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
    discover: (call) => {
      calls.push(call);
      return Promise.resolve(answer(call));
    },
  };
  return { stand, calls };
}

/**
 * A setup and a discovery over `model source`, with a clock a test moves and logged lines.
 */
async function device(
  stand: ModelSource,
  options: { keys?: ShutKeys; lists?: ProviderLists } = {},
) {
  const keys = options.keys ?? new ShutKeys();
  const lists = options.lists ?? new ProviderLists(null);
  const setup = new ModelSetup(new MemoryAppState(), keys, () => newId(), {
    changed: () => {},
    forgetList: (id) => lists.remove(id),
  });
  await setup.start();
  const clock = { now: 1_700_000_000_000 };
  const discovery = new ProviderDiscovery(setup, stand, lists, () => clock.now);
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  const add = async (name = "a", key: string | undefined = KEY) =>
    (await setup.providers.add({
      kind: "hosted",
      address: `https://${name}.example.com/v1`,
      ...(key === undefined ? {} : { key }),
    })).id;
  return { setup, discovery, lists, keys, clock, lines, add, done: unroute };
}

Deno.test("discovery: a provider is asked with its address, kind and key, and its good list is kept", async () => {
  const { stand, calls } = source();
  const rig = await device(stand);
  try {
    const id = await rig.add("a");
    const test = await rig.discovery.refresh(id);
    assertEquals(test, { ok: true, status: "reachable", models: 2, cut: false });
    assertEquals(calls, [{ endpoint: "https://a.example.com/v1", kind: "hosted", key: KEY }]);
    assertEquals((await rig.discovery.listOf(id))?.models, ["m1", "m2"]);
    const view = (await rig.setup.providerViews())[0];
    assertEquals([view?.id, view?.status, view?.models], [id, "reachable", 2]);
    assertFalse(JSON.stringify(test).includes("SECRETKEY"));
    assertFalse(JSON.stringify(await rig.setup.providerViews()).includes("SECRETKEY"));
    assertFalse(rig.lines.join("").includes("SECRETKEY"));
  } finally {
    rig.done();
  }
});

Deno.test("discovery: a local server with no key is asked with none", async () => {
  const { stand, calls } = source();
  const rig = await device(stand);
  try {
    const id =
      (await rig.setup.providers.add({ kind: "ollama", address: "http://127.0.0.1:11434/v1" })).id;
    await rig.discovery.refresh(id);
    assertEquals(calls, [{ endpoint: "http://127.0.0.1:11434/v1", kind: "ollama", key: null }]);
  } finally {
    rig.done();
  }
});

Deno.test("discovery: a list that was cut says so, and a later bad answer never replaces the last good list", async () => {
  let next: Discovery = { offered: true, models: ["a", "b", "c"], truncated: true };
  const { stand } = source(() => next);
  const rig = await device(stand);
  try {
    const id = await rig.add();
    assertEquals(await rig.discovery.refresh(id), {
      ok: true,
      status: "reachable",
      models: 3,
      cut: true,
    });
    assertEquals((await rig.discovery.listOf(id))?.cut, true);
    for (const reason of ["unreachable", "key-refused", "not-offered", "not-protocol"] as const) {
      next = { offered: false, reason };
      assertEquals(await rig.discovery.refresh(id), {
        ok: false,
        status: reason,
        models: 0,
        cut: false,
      });
      assertEquals((await rig.discovery.listOf(id))?.models, ["a", "b", "c"], reason);
      const view = (await rig.setup.providerViews())[0];
      assertEquals([view?.status, view?.models], [reason, 3]);
    }
    // A server that lists a different list each time is read each time, the last good one kept.
    next = { offered: true, models: ["x"], truncated: false };
    await rig.discovery.refresh(id);
    assertEquals((await rig.discovery.listOf(id))?.models, ["x"]);
  } finally {
    rig.done();
  }
});

Deno.test("discovery: no list at all is a reason and keeps nothing", async () => {
  const { stand } = source(() => ({ offered: false, reason: "not-offered" }));
  const rig = await device(stand);
  try {
    const id = await rig.add();
    assertEquals((await rig.discovery.refresh(id)).status, "not-offered");
    assertEquals(await rig.discovery.listOf(id), null);
    assertEquals((await rig.setup.providerViews())[0]?.models, undefined);
  } finally {
    rig.done();
  }
});

Deno.test("discovery: a provider that is not set up, a lost key and a shut key file are refused by name, and nothing is asked", async () => {
  const { stand, calls } = source();
  const rig = await device(stand);
  try {
    const refusedAt = await assertRejects(() => rig.discovery.refresh(newId()), NotFoundError);
    assertEquals(refusedAt.code, "provider.not-found");
    const id = await rig.add();
    await rig.keys.remove(id, "provider");
    const lost = await assertRejects(() => rig.discovery.refresh(id), NotFoundError);
    assertEquals(lost.code, "provider.credential-missing");
    await rig.keys.put(id, KEY, "provider");
    rig.keys.shut = true;
    await assertRejects(() => rig.discovery.refresh(id), KeyStoreLocked);
    assertEquals(calls, []);
  } finally {
    rig.done();
  }
});

Deno.test("discovery: trying a provider as typed checks it first, keeps nothing and sends the key once", async () => {
  const { stand, calls } = source();
  const rig = await device(stand);
  try {
    assertEquals(
      await rig.discovery.tryProvider({
        kind: "hosted",
        address: "https://a.example.com/v1",
        key: KEY,
      }),
      { ok: true, status: "reachable", models: 2, cut: false },
    );
    assertEquals(calls[0]?.key, KEY);
    assertEquals(await rig.setup.providers.list(), [], "no provider was made");
    // The placeholder some local servers' documents give is no key.
    await rig.discovery.tryProvider({
      kind: "ollama",
      address: "http://127.0.0.1:11434/v1",
      key: "ollama",
    });
    assertEquals(calls[1]?.key, null);
    for (
      const bad of [
        { kind: "hosted", address: "http://public.example.com/v1", key: KEY },
        { kind: "openrouter", address: "https://openrouter.ai.evil.example/api/v1", key: KEY },
        { kind: "hosted", address: "https://a.example.com/v1" },
        { kind: "__proto__", address: "https://a.example.com/v1", key: KEY },
      ]
    ) {
      const refused = await assertRejects(() => rig.discovery.tryProvider(bad), ArgumentError);
      assertFalse(refused.message.includes("SECRETKEY"));
    }
    assertEquals(calls.length, 2, "a refused one is never asked");
  } finally {
    rig.done();
  }
});

Deno.test("discovery: a provider asked twice at once is asked once", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => release = resolve);
  const { stand, calls } = source(async () => {
    await gate;
    return GOOD;
  });
  const rig = await device(stand);
  try {
    const id = await rig.add();
    const first = rig.discovery.refresh(id);
    const second = rig.discovery.refresh(id);
    release();
    assertEquals(await first, await second);
    assertEquals(calls.length, 1);
    await rig.discovery.refresh(id);
    assertEquals(calls.length, 2, "asked again once the first is done");
  } finally {
    rig.done();
  }
});

Deno.test("discovery: the start asks every provider, at most three at a time, and one failing never stops the rest", async () => {
  // Eight providers, one whose worker dies and one that is unreachable; the source counts how many run at once.
  let running = 0;
  let peak = 0;
  const { stand, calls } = source(async (call) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
    if (call.endpoint.includes("//p2.")) throw new IOError({ message: `the worker died ${KEY}` });
    return call.endpoint.includes("//p4.") ? { offered: false, reason: "unreachable" } : GOOD;
  });
  const rig = await device(stand);
  try {
    const ids: string[] = [];
    for (let index = 0; index < 8; index++) ids.push(await rig.add(`p${index}`));
    await rig.discovery.refreshAll();
    assertEquals(calls.length, 8);
    assert(peak <= MAX_START_DISCOVERIES && peak >= 2, `peak ${peak}`);
    const views = await rig.setup.providerViews();
    const status = (name: string) =>
      views.find((view) => view.address.includes(`//${name}.`))?.status;
    assertEquals(status("p0"), "reachable");
    assertEquals(
      status("p2"),
      "unreachable",
      "a worker that died is a provider that cannot be reached",
    );
    assertEquals(status("p4"), "unreachable");
    assertEquals(status("p7"), "reachable");
    assertFalse(rig.lines.join("").includes("SECRETKEY"), "the failure is logged without the key");
    assert(rig.lines.length > 0, "and logged");
  } finally {
    rig.done();
  }
});

Deno.test("discovery: at the start a lost key marks the provider's key refused, and a shut file waits without a crash", async () => {
  const { stand, calls } = source();
  const rig = await device(stand);
  try {
    const lost = await rig.add("lost");
    await rig.add("fine");
    await rig.keys.remove(lost, "provider");
    await rig.discovery.refreshAll();
    const views = await rig.setup.providerViews();
    assertEquals(views.find((view) => view.id === lost)?.status, "key-refused");
    assertEquals(calls.length, 1, "only the provider with its key was asked");
    rig.keys.shut = true;
    await rig.discovery.refreshAll();
    assertEquals(calls.length, 1, "a shut file asks nothing");
  } finally {
    rig.done();
  }
});

Deno.test("discovery: opening the menu asks again only for a list that is none or older than ten minutes", async () => {
  const { stand, calls } = source();
  const rig = await device(stand);
  try {
    const id = await rig.add();
    assertEquals((await rig.discovery.refreshIfStale(id))?.models, ["m1", "m2"], "none: asked");
    assertEquals(calls.length, 1);
    rig.clock.now += LIST_STALE_MILLISECONDS - 1;
    await rig.discovery.refreshIfStale(id);
    assertEquals(calls.length, 1, "fresh: not asked");
    rig.clock.now += 2;
    await rig.discovery.refreshIfStale(id);
    assertEquals(calls.length, 2, "stale: asked");
    // A provider that cannot be asked still gives the list it has.
    rig.keys.shut = true;
    rig.clock.now += LIST_STALE_MILLISECONDS * 2;
    assertEquals((await rig.discovery.refreshIfStale(id))?.models, ["m1", "m2"]);
  } finally {
    rig.done();
  }
});

Deno.test("discovery: a source that cannot discover, rejects or is not there is unreachable, never a crash", async () => {
  // Three sources that cannot give a list, each asked once for a provider.
  const none: ModelSource = {
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
  };
  const off: ModelSource = { ...source().stand, available: false };
  const dying: ModelSource = {
    ...source().stand,
    discover: () => Promise.reject(new IOError({ message: `the worker died ${KEY}` })),
  };
  for (const stand of [none, off, dying]) {
    const rig = await device(stand);
    try {
      const id = await rig.add();
      assertEquals(await rig.discovery.refresh(id), {
        ok: false,
        status: "unreachable",
        models: 0,
        cut: false,
      });
      assertFalse(rig.lines.join("").includes("SECRETKEY"));
    } finally {
      rig.done();
    }
  }
});

Deno.test("discovery: a full disk when the list is kept is logged, the answer is still good and the list is held for the run", async () => {
  // The log writes the person's home folder as `~`, which is where a person's app data is. The
  // system's temporary folder is under the home folder on Windows and macOS but not on Linux
  // (`/tmp`), so the test's folder is made in the home folder itself, to hold a path the log
  // shortens.
  const home = Deno.env.get("USERPROFILE") ?? Deno.env.get("HOME");
  const root = await Deno.realPath(
    await Deno.makeTempDir(
      home === undefined ? { prefix: "notorious-full-" } : { prefix: "notorious-full-", dir: home },
    ),
  );
  try {
    const folder = join(root, "lists");
    const lists = new ProviderLists(folder);
    const { stand } = source();
    const rig = await device(stand, { lists });
    try {
      const id = await rig.add();
      // The disk refuses the temporary file: a folder is where it would go.
      await Deno.mkdir(join(folder, `${id}.json.writing`), { recursive: true });
      const test = await rig.discovery.refresh(id);
      assertEquals(test.ok, true);
      assertEquals((await rig.discovery.listOf(id))?.models, ["m1", "m2"], "held for this run");
      assert(rig.lines.some((line) => line.includes("IOError")), "the full disk is logged");
      assertFalse(rig.lines.join("").includes(root), "and the log shortens or leaves out paths");
    } finally {
      rig.done();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("discovery: removing a provider deletes its list", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-forget-" }));
  try {
    const lists = new ProviderLists(join(root, "lists"));
    const rig = await device(source().stand, { lists });
    try {
      const id = await rig.add();
      await rig.discovery.refresh(id);
      assertEquals([...Deno.readDirSync(join(root, "lists"))].length, 1);
      await rig.setup.providers.remove(id);
      assertEquals([...Deno.readDirSync(join(root, "lists"))], []);
      assertEquals(await rig.discovery.listOf(id), null);
    } finally {
      rig.done();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("discovery: a test says only a code, a count and whether the list was cut", () => {
  assertEquals(testOf({ offered: true, models: ["a"], truncated: true }), {
    ok: true,
    status: "reachable",
    models: 1,
    cut: true,
  });
  assertEquals(testOf({ offered: false, reason: "key-refused" }), {
    ok: false,
    status: "key-refused",
    models: 0,
    cut: false,
  });
  assert(
    isNotoriousError(
      new NotFoundError({ code: "provider.not-found", message: "x" }),
      "provider.not-found",
    ),
  );
});
