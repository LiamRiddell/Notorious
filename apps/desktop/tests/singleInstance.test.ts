/**
 * One copy of Notorious per person (#246, ADR-0037): a second start hands over to the running
 * copy, two starts at once settle on one, a stale file or lock is taken over, and nothing
 * without the key opens a window.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  removeWithRetry,
  VALUE_EDGES,
} from "#test-kit";
import { is } from "@notorious/validation";
import {
  answer,
  ASK_TIMEOUT_MS,
  askToOpenAs,
  CLAIM_WAIT_MS,
  claimInstance,
  foundCopy,
  INSTANCE_ADDRESS,
  INSTANCE_FILE,
  LOCK_FILE,
  MAX_INSTANCE_FILE,
  newKey,
  portIsFree,
  readAddress,
  sameKey,
  staleLockTest,
  TAKEOVER_FILE,
  TAKEOVER_STALE_MS,
  takeOverLock,
} from "../singleInstance.ts";
import { type LaunchRequest, MAX_LAUNCH_BODY, NO_LAUNCH } from "../launchRequest.ts";

/**
 * A fresh app data folder for `run`, removed after.
 */
async function withFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-instance-" });
  try {
    await run(folder);
  } finally {
    await removeWithRetry(folder);
  }
}

Deno.test("instance: the address file is read defensively", () => {
  const key = newKey();
  // A file from before the process id was kept still reads, with the id unknown.
  assertEquals(readAddress(JSON.stringify({ port: 5000, key })), { port: 5000, key, pid: null });
  assertEquals(readAddress(JSON.stringify({ port: 5000, key, pid: 4321 })), {
    port: 5000,
    key,
    pid: 4321,
  });
  for (const pid of [0, -5, 1.5, "4321", 2 ** 32, null, {}]) {
    assertEquals(readAddress(JSON.stringify({ port: 5000, key, pid }))?.pid, null, String(pid));
  }
  for (
    const text of [
      "",
      "not json",
      "null",
      JSON.stringify({ port: 0, key }),
      JSON.stringify({ port: 70_000, key }),
      JSON.stringify({ port: 5000.5, key }),
      JSON.stringify({ port: 5000, key: "short" }),
      JSON.stringify({ port: 5000, key: key.toUpperCase() }),
      JSON.stringify({ port: "5000", key }),
      "x".repeat(2_000),
      ...PROTOTYPE_WORDS.map((word) => `{"${word}": {"port": 5000}}`),
    ]
  ) {
    assertEquals(readAddress(text), null, text.slice(0, 40));
  }
});

Deno.test("instance: the address is read through its schema, leaving other fields unread", () => {
  const key = newKey();
  // A field a later build adds is left unread rather than refusing the running copy.
  const later = readAddress(JSON.stringify({ port: 1, key, pid: 7, window: "main" }));
  assertEquals(later, { port: 1, key, pid: 7 });
  assertEquals(readAddress(JSON.stringify({ port: 65_535, key, pid: 0xffffffff })), {
    port: 65_535,
    key,
    pid: 0xffffffff,
  });
  assertEquals(is(INSTANCE_ADDRESS, { port: 5000, key }), true);
  assertEquals(is(INSTANCE_ADDRESS, { port: 5000 }), false);
  // The whole file is held to its limit, padding included.
  const fits = JSON.stringify({ port: 5000, key });
  const padded = fits.padEnd(MAX_INSTANCE_FILE, " ");
  assertEquals(readAddress(padded)?.port, 5000);
  assertEquals(readAddress(padded + " "), null);
});

Deno.test("instance: hostile: no file reads as an address it is not", async () => {
  const key = newKey();
  await expectPrototypeUntouched(() => {
    for (const port of [...NUMERIC_EDGES, ...VALUE_EDGES]) {
      const fits = typeof port === "number" && Number.isInteger(port) && port >= 1 &&
        port <= 65_535;
      assertEquals(is(INSTANCE_ADDRESS, { port, key }), fits, typeof port);
    }
    // Look-alike digits, a zero-width space and a key one character short are not the key.
    for (const odd of ["\uff10".repeat(64), key.slice(0, 63) + "\u200b", key.slice(1), ""]) {
      assertEquals(readAddress(JSON.stringify({ port: 5000, key: odd })), null);
    }
    for (const word of PROTOTYPE_WORDS) {
      const smuggled = `{"port": 5000, "key": "${key}", "${word}": {"pid": 1}}`;
      assertEquals(readAddress(smuggled), { port: 5000, key, pid: null }, word);
    }
    assertEquals(readAddress(`[${JSON.stringify({ port: 5000, key })}]`), null);
  });
});

Deno.test("instance: keys are random, and compared whole", () => {
  const key = newKey();
  assert(/^[0-9a-f]{64}$/.test(key) && key !== newKey());
  assert(sameKey(key, key));
  assert(!sameKey(key.slice(0, 63) + "x", key));
  assert(!sameKey("", key));
});

Deno.test("instance: only POST /open with the key, on this computer, opens the window", async () => {
  const key = newKey();
  let opened = 0;
  const open = () => opened++;
  const request = (path: string, options: RequestInit & { host?: string } = {}) =>
    new Request(`http://127.0.0.1:5000${path}`, {
      method: "POST",
      ...options,
      headers: { host: options.host ?? "127.0.0.1:5000", ...(options.headers ?? {}) },
    });
  assertEquals(
    (await answer(request("/open", { headers: { "x-notorious-key": key } }), key, open)).status,
    204,
  );
  assertEquals((await answer(request("/open"), key, open)).status, 403);
  assertEquals(
    (await answer(request("/open", { headers: { "x-notorious-key": newKey() } }), key, open))
      .status,
    403,
  );
  assertEquals((await answer(request("/open", { method: "GET" }), key, open)).status, 404);
  assertEquals(
    (await answer(request("/quit", { headers: { "x-notorious-key": key } }), key, open)).status,
    404,
  );
  // A page elsewhere that rebinds its own name to this computer is refused by its Host.
  assertEquals(
    (await answer(
      request("/open", { host: "evil.example:5000", headers: { "x-notorious-key": key } }),
      key,
      open,
    )).status,
    403,
  );
  assertEquals(opened, 1);
});

Deno.test("instance: a second start hands over, and the running copy opens its window", async () => {
  await withFolder(async (folder) => {
    let opened = 0;
    const first = await claimInstance(folder, () => opened++);
    assert(first.kind === "running");
    // The second start lets the running copy, by its process id, come to the front.
    const allowed: number[] = [];
    const second = await claimInstance(folder, () => {}, (pid) => allowed.push(pid));
    assertEquals(second.kind, "handed-over");
    assertEquals(opened, 1);
    assertEquals(allowed, [Deno.pid]);
    await first.instance.release();
    assertEquals([...Deno.readDirSync(folder)], []);
  });
});

Deno.test("instance: two starts in the same instant settle on one running copy", async () => {
  await withFolder(async (folder) => {
    let opened = 0;
    const claims = await Promise.all([
      claimInstance(folder, () => opened++),
      claimInstance(folder, () => opened++),
      claimInstance(folder, () => opened++),
    ]);
    const running = claims.filter((claim) => claim.kind === "running");
    assertEquals(running.length, 1);
    assertEquals(opened, 2);
    for (const claim of running) if (claim.kind === "running") await claim.instance.release();
  });
});

Deno.test("instance: a copy that stopped without releasing is taken over", async () => {
  await withFolder(async (folder) => {
    // An address no one answers at, and a lock no one holds.
    await Deno.writeTextFile(
      join(folder, INSTANCE_FILE),
      JSON.stringify({ port: 9, key: newKey() }),
    );
    await Deno.writeTextFile(join(folder, LOCK_FILE), "");
    const claim = await claimInstance(folder, () => {});
    assertEquals(claim.kind, "running");
    if (claim.kind === "running") await claim.instance.release();
  });
});

/**
 * A stale start's files as a copy that stopped without releasing leaves them: its lock, then its
 * address, which nothing answers at.
 */
async function leaveStale(folder: string): Promise<void> {
  await Deno.writeTextFile(join(folder, LOCK_FILE), "");
  await new Promise((done) => setTimeout(done, 30));
  await Deno.writeTextFile(join(folder, INSTANCE_FILE), JSON.stringify({ port: 9, key: newKey() }));
  // A start after it is later than its address, by more than the file times can blur.
  await new Promise((done) => setTimeout(done, 30));
}

Deno.test("instance: a start after a copy that was killed takes over at once, not after the wait (#3991)", async () => {
  await withFolder(async (folder) => {
    await leaveStale(folder);
    const began = performance.now();
    const claim = await claimInstance(folder, () => {});
    const took = performance.now() - began;
    assertEquals(claim.kind, "running");
    assertFasterThan(took, CLAIM_WAIT_MS / 3, `a stale lock cost ${Math.round(took)} ms`);
    if (claim.kind === "running") await claim.instance.release();
  });
});

Deno.test("instance: a lock newer than the address is a start in progress and is waited for", async () => {
  await withFolder(async (folder) => {
    // The address is of a copy long gone, and a start took the lock after it and has not yet
    // written its own address: it is not taken over at once.
    await Deno.writeTextFile(
      join(folder, INSTANCE_FILE),
      JSON.stringify({ port: 9, key: newKey() }),
    );
    await new Promise((done) => setTimeout(done, 30));
    await Deno.writeTextFile(join(folder, LOCK_FILE), "");
    const began = performance.now();
    const claim = await claimInstance(folder, () => {});
    const took = performance.now() - began;
    assertEquals(claim.kind, "running");
    assert(took >= CLAIM_WAIT_MS - 200, `taken over after ${Math.round(took)} ms`);
    if (claim.kind === "running") await claim.instance.release();
  });
});

Deno.test("instance: a lock with no address file is a start in progress and is waited for", async () => {
  await withFolder(async (folder) => {
    await Deno.writeTextFile(join(folder, LOCK_FILE), "");
    const began = performance.now();
    const claim = await claimInstance(folder, () => {});
    assert(performance.now() - began >= CLAIM_WAIT_MS - 200);
    assertEquals(claim.kind, "running");
    if (claim.kind === "running") await claim.instance.release();
  });
});

/**
 * A port nothing listens on: one that was listened on and let go.
 */
function closedPort(): number {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = portOf(listener);
  listener.close();
  return port;
}

/**
 * The port a TCP listener holds.
 */
function portOf(listener: Deno.Listener): number {
  const address = listener.addr;
  if (address.transport !== "tcp") throw new TypeError("a TCP listener has a TCP address");
  return address.port;
}

Deno.test("instance: nothing listening reads as gone, a stranger that refuses the key too, a silent listener does not (#3991)", async () => {
  const key = newKey();
  assertEquals(await askToOpenAs({ port: closedPort(), key, pid: null }), "gone");
  // Another program has taken the port since: it answers, and does not know the key.
  const stranger = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    (request) => answer(request, newKey(), () => {}),
  );
  try {
    assertEquals(await askToOpenAs({ port: stranger.addr.port, key, pid: null }), "gone");
  } finally {
    await stranger.shutdown();
  }
  // One that never answers may be a copy too busy to: not known to be gone, so it is waited for.
  let release: (response: Response) => void = () => {};
  const silent = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    () => new Promise<Response>((done) => release = done),
  );
  try {
    const began = performance.now();
    assertEquals(await askToOpenAs({ port: silent.addr.port, key, pid: null }), "unanswered");
    assert(performance.now() - began < ASK_TIMEOUT_MS + 1_000);
  } finally {
    // The held request is answered so the server can stop.
    release(new Response(null, { status: 204 }));
    await silent.shutdown();
  }
});

Deno.test("instance: a port is free only when nothing listens on it, and never for a number that is no port (#3991)", () => {
  assertEquals(portIsFree(closedPort()), true);
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  try {
    const port = portOf(listener);
    assertEquals(portIsFree(port), false);
    // Finding it free listened for an instant and let go: the real listener is untouched.
    assertEquals(portIsFree(port), false);
  } finally {
    listener.close();
  }
  for (const odd of [0, -1, 65_536, 1.5, Number.NaN, Infinity, ...NUMERIC_EDGES]) {
    if (!Number.isInteger(odd) || odd < 1 || odd > 65_535) assertEquals(portIsFree(odd), false);
  }
});

Deno.test("instance: a start on a stale lock whose address is a closed port is ready in under 300 ms, real ports and real files (#3991)", async () => {
  for (let round = 0; round < 5; round++) {
    await withFolder(async (folder) => {
      await Deno.writeTextFile(join(folder, LOCK_FILE), "");
      await new Promise((done) => setTimeout(done, 30));
      await Deno.writeTextFile(
        join(folder, INSTANCE_FILE),
        JSON.stringify({ port: closedPort(), key: newKey() }),
      );
      await new Promise((done) => setTimeout(done, 30));
      const began = performance.now();
      const claim = await claimInstance(folder, () => {});
      const took = performance.now() - began;
      assertEquals(claim.kind, "running");
      assertFasterThan(took, 300, `ready after ${Math.round(took)} ms`);
      if (claim.kind === "running") await claim.instance.release();
    });
  }
});

Deno.test("instance: a start on a stale lock whose port another program took, that answers wrongly, is also quick (#3991)", async () => {
  await withFolder(async (folder) => {
    const stranger = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen: () => {} },
      (request) => answer(request, newKey(), () => {}),
    );
    try {
      await Deno.writeTextFile(join(folder, LOCK_FILE), "");
      await new Promise((done) => setTimeout(done, 30));
      await Deno.writeTextFile(
        join(folder, INSTANCE_FILE),
        JSON.stringify({ port: stranger.addr.port, key: newKey() }),
      );
      await new Promise((done) => setTimeout(done, 30));
      const began = performance.now();
      const claim = await claimInstance(folder, () => {});
      assertEquals(claim.kind, "running");
      assert(performance.now() - began < 500);
      if (claim.kind === "running") await claim.instance.release();
    } finally {
      await stranger.shutdown();
    }
  });
});

Deno.test("instance: a second start hands over the vault it was started on", async () => {
  await withFolder(async (folder) => {
    const launches: LaunchRequest[] = [];
    const first = await claimInstance(folder, (launch) => launches.push(launch));
    assert(first.kind === "running");
    const vault = join(folder, "Trips");
    const second = await claimInstance(folder, () => {}, () => {}, { vault });
    assertEquals(second.kind, "handed-over");
    // A start on nothing still brings the window forward, asking for nothing else.
    const third = await claimInstance(folder, () => {});
    assertEquals(third.kind, "handed-over");
    assertEquals(launches, [{ vault }, NO_LAUNCH]);
    await first.instance.release();
  });
});

Deno.test("instance: two starts at once on different vaults settle on one copy, the other's vault handed over", async () => {
  await withFolder(async (folder) => {
    const vaults = [join(folder, "One"), join(folder, "Two")];
    const launches: LaunchRequest[] = [];
    const open = (launch: LaunchRequest) => launches.push(launch);
    const claims = await Promise.all(
      vaults.map((vault) => claimInstance(folder, open, () => {}, { vault })),
    );
    const running = claims.filter((claim) => claim.kind === "running");
    assertEquals(running.length, 1);
    // The start that handed over told the running copy what it was started on.
    assertEquals(launches.length, 1);
    const handed = vaults.filter((_, at) => claims[at]?.kind === "handed-over");
    assertEquals(launches.map((launch) => launch.vault), handed);
    for (const claim of running) if (claim.kind === "running") await claim.instance.release();
  });
});

Deno.test("instance: a body that is no launch still opens the window, and is read no further than its limit", async () => {
  const key = newKey();
  const launches: LaunchRequest[] = [];
  const post = (body: BodyInit | null) =>
    answer(
      new Request("http://127.0.0.1:5000/open", {
        method: "POST",
        body,
        headers: { host: "127.0.0.1:5000", "x-notorious-key": key },
      }),
      key,
      (launch) => launches.push(launch),
    );
  for (const body of ["", "not json", "x".repeat(MAX_LAUNCH_BODY + 1), '{"vault":"relative"}']) {
    assertEquals((await post(body)).status, 204, body.slice(0, 20));
  }
  assertEquals(launches, [NO_LAUNCH, NO_LAUNCH, NO_LAUNCH, NO_LAUNCH]);
});

Deno.test("instance: a request without the key is refused before its body is read", async () => {
  const key = newKey();
  const request = new Request("http://127.0.0.1:5000/open", {
    method: "POST",
    body: JSON.stringify({ vault: "/vaults/trips" }),
    headers: { host: "127.0.0.1:5000", "x-notorious-key": newKey() },
  });
  const refused = await answer(request, key, () => {});
  assertEquals(refused.status, 403);
  assertEquals(request.bodyUsed, false);
});

Deno.test("instance: two starts at once on a stale lock end with one running and one handed over, 50 times (#3991)", async () => {
  for (let round = 0; round < 50; round++) {
    await withFolder(async (folder) => {
      await leaveStale(folder);
      // Both read the same dead address and find the same old lock at the same moment.
      const claims = await Promise.all([
        claimInstance(folder, () => {}),
        claimInstance(folder, () => {}),
      ]);
      const kinds = claims.map((claim) => claim.kind).sort();
      assertEquals(kinds, ["handed-over", "running"], `round ${round}`);
      for (const claim of claims) if (claim.kind === "running") await claim.instance.release();
    });
  }
});

Deno.test("instance: a start that read the dead address, and acts only after another start runs, leaves its lock alone", async () => {
  await withFolder(async (folder) => {
    await leaveStale(folder);
    // The slow start reads the dead copy's address, then nothing of it runs for a while.
    const found = await foundCopy(folder);
    assert(found.address !== null && found.written !== null);
    // Another start takes the old lock over, runs, and writes an address of its own.
    const first = await claimInstance(folder, () => {});
    assertEquals(first.kind, "running");
    const taken = (await Deno.stat(join(folder, LOCK_FILE))).mtime?.getTime();
    // Now the slow start acts on what it read. The new lock is not the old one, so it stays.
    const isOld = staleLockTest(found.written);
    assert(isOld !== null);
    await takeOverLock(folder, isOld);
    assertEquals((await Deno.stat(join(folder, LOCK_FILE))).mtime?.getTime(), taken);
    const second = await claimInstance(folder, () => {});
    assertEquals(second.kind, "handed-over");
    if (first.kind === "running") await first.instance.release();
  });
});

Deno.test("foundCopy and staleLockTest: nothing there, a file that is no address, and the times at the edge", async () => {
  await withFolder(async (folder) => {
    assertEquals(await foundCopy(folder), { address: null, written: null });
    // A file that is no address still has a time, and gives no copy to ask.
    await Deno.writeTextFile(join(folder, INSTANCE_FILE), "__proto__");
    const odd = await foundCopy(folder);
    assertEquals(odd.address, null);
    assert(odd.written !== null);
  });
  assertEquals(staleLockTest(null), null);
  const isOld = staleLockTest(1_000);
  assertEquals([999, 1_000, 1_001].map((time) => isOld?.(time)), [true, true, false]);
  // A lock whose time is no number is never taken for the old one.
  assertEquals(isOld?.(Number.NaN), false);
});

Deno.test("instance: a start that decided on the old lock before another took a new one leaves the new one alone, 50 times (#3991)", async () => {
  for (let round = 0; round < 50; round++) {
    await withFolder(async (folder) => {
      await leaveStale(folder);
      // The second start decided, from the old address, that the old lock goes.
      const addressModified = (await Deno.stat(join(folder, INSTANCE_FILE))).mtime?.getTime() ?? 0;
      const isOld = (modified: number) => modified <= addressModified;
      // The first removes it and takes a new one; only then does the second act on its decision.
      await takeOverLock(folder, isOld);
      await new Promise((done) => setTimeout(done, 5));
      await Deno.writeTextFile(join(folder, LOCK_FILE), "", { createNew: true });
      await takeOverLock(folder, isOld);
      // The new lock is still there, so the second start cannot take one, and nothing is left over.
      await assertRejects(
        () => Deno.writeTextFile(join(folder, LOCK_FILE), "", { createNew: true }),
        Deno.errors.AlreadyExists,
      );
      const names: string[] = [];
      for await (const entry of Deno.readDir(folder)) names.push(entry.name);
      assertEquals(names.sort(), [INSTANCE_FILE, LOCK_FILE]);
    });
  }
});

Deno.test("instance: starts taking an old lock over at the same moment remove it once and the guard is never left (#3991)", async () => {
  for (let round = 0; round < 50; round++) {
    await withFolder(async (folder) => {
      await leaveStale(folder);
      const addressModified = (await Deno.stat(join(folder, INSTANCE_FILE))).mtime?.getTime() ?? 0;
      const isOld = (modified: number) => modified <= addressModified;
      await Promise.all([
        takeOverLock(folder, isOld),
        takeOverLock(folder, isOld),
        takeOverLock(folder, isOld),
      ]);
      const names: string[] = [];
      for await (const entry of Deno.readDir(folder)) names.push(entry.name);
      assertEquals(names, [INSTANCE_FILE]);
    });
  }
});

Deno.test("instance: taking over an old lock is harmless with no lock, a lock not named, a guard left behind and a missing folder (#3991)", async () => {
  await withFolder(async (folder) => {
    // No lock at all: nothing to take, nothing thrown, nothing left behind.
    await takeOverLock(folder, () => true);
    assertEquals([...Deno.readDirSync(folder)].length, 0);
    // A lock `isOld` does not name stays, as it was taken since.
    await Deno.writeTextFile(join(folder, LOCK_FILE), "");
    await takeOverLock(folder, () => false);
    assertEquals([...Deno.readDirSync(folder)].map((entry) => entry.name), [LOCK_FILE]);
    // One it names goes.
    await takeOverLock(folder, () => true);
    assertEquals([...Deno.readDirSync(folder)].length, 0);
    // A guard held by a start that is taking over now: this start removes nothing.
    await Deno.writeTextFile(join(folder, LOCK_FILE), "");
    await Deno.writeTextFile(join(folder, TAKEOVER_FILE), "");
    await takeOverLock(folder, () => true);
    assertEquals(
      [...Deno.readDirSync(folder)].map((entry) => entry.name).sort(),
      [LOCK_FILE, TAKEOVER_FILE],
    );
    // A guard left by a start that ended inside it, long ago: cleared, and the lock goes.
    const long = new Date(Date.now() - TAKEOVER_STALE_MS - 1_000);
    await Deno.utime(join(folder, TAKEOVER_FILE), long, long);
    await takeOverLock(folder, () => true);
    assertEquals([...Deno.readDirSync(folder)].length, 0);
    // A folder that is not there is a refusal, never a throw.
    await takeOverLock(join(folder, "missing"), () => true);
  });
});
