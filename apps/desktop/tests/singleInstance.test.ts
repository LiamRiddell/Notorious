/**
 * One copy of Notorious per person (#246, ADR-0037): a second start hands over to the running
 * copy, two starts at once settle on one, a stale file or lock is taken over, and nothing
 * without the key opens a window.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { is } from "@notorious/validation";
import {
  answer,
  claimInstance,
  INSTANCE_ADDRESS,
  INSTANCE_FILE,
  LOCK_FILE,
  MAX_INSTANCE_FILE,
  newKey,
  readAddress,
  sameKey,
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
    await Deno.remove(folder, { recursive: true });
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
