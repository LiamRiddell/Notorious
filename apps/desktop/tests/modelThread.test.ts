/**
 * Asking a model on the shell host (modelThread.ts, #107, ADR-0213): each call runs in a worker
 * of its own, fenced to the one host and port of the model asked and closed after, at most a
 * few at once. The worker's own code runs for real below, against a server on this computer,
 * to show it reaches the host it was fenced to and no other.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { readMessageId, WorkerChannel, type WorkerLike } from "@notorious/protocol";
import {
  type ModelCall,
  type RunningThread,
  startThread,
  threadPermissions,
} from "@notorious/core";
import {
  MAX_MODEL_CALLS,
  modelFence,
  ModelFetcher,
  modelsAvailable,
  modelThread,
  modelThreadFault,
} from "../modelThread.ts";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { TimeoutError } from "@notorious/validation/errors";

const KEY = "sk-SECRETKEY-0123456789";

/**
 * A call to a model at `endpoint`.
 */
function aCall(endpoint = "https://models.example.com/v1"): ModelCall {
  return { endpoint, model: "gpt", key: KEY, messages: [{ role: "user", content: "hello" }] };
}

/**
 * A stand-in for the model worker's thread: it answers every call with `reply` once `wait`
 * settles, and counts how often it was started, closed and how many ran at once.
 */
function standIn(
  reply: Readonly<Record<string, unknown>>,
  wait: () => Promise<void> = () => Promise.resolve(),
) {
  const fences: string[] = [];
  const counts = { started: 0, closed: 0, running: 0, peak: 0, fences };
  const asked: Array<Readonly<Record<string, unknown>>> = [];
  const start = (fence: string) => {
    // Each worker records its start and its fence; each message to it is recorded, then answered
    // once `wait` settles, and closing it is counted.
    counts.started++;
    counts.fences.push(fence);
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message: Readonly<Record<string, unknown>>) {
        asked.push(message);
        counts.running++;
        counts.peak = Math.max(counts.peak, counts.running);
        const data = { ...reply, id: readMessageId(message) };
        void wait().then(() => {
          counts.running--;
          worker.onmessage?.(new MessageEvent("message", { data }));
        });
      },
      terminate: () => void counts.closed++,
    };
    const thread: RunningThread = {
      specification: modelThread(fence),
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  };
  return { start, counts, asked };
}

const GOOD = {
  type: "model.completed",
  outcome: { ok: true, text: "Hi there" },
};

Deno.test("model thread: the fence is the model's host and its one port", () => {
  assertEquals(modelFence("https://models.example.com/v1"), "models.example.com:443");
  assertEquals(modelFence("https://models.example.com:8443/v1/"), "models.example.com:8443");
  assertEquals(modelFence("http://127.0.0.1:11434/v1"), "127.0.0.1:11434");
  assertEquals(modelFence("http://localhost/v1"), "localhost:80");
  assertEquals(modelFence("http://[::1]:8080/v1"), "[::1]:8080");
  // Plain http is for this computer only, and a sign-in, query or fragment is never an endpoint.
  for (
    const refused of [
      "http://models.example.com/v1",
      "ftp://models.example.com/",
      "https://user:pass@models.example.com/",
      "https://models.example.com/v1?key=1",
      "https://models.example.com/v1#x",
      "models.example.com",
      "",
      " https://models.example.com/v1",
      "https://models.example.com/v1\u202E",
      "https://" + "a".repeat(3_000) + ".example.com/",
    ]
  ) assertEquals(modelFence(refused), null, refused.slice(0, 60));
});

Deno.test("model thread: the worker may reach its fence and read only its own code", () => {
  const permissions = threadPermissions(modelThread("models.example.com:443"), {
    vault: "C:/vault",
    searchIndex: "C:/x",
  });
  assertEquals(permissions.net, ["models.example.com:443"]);
  assertEquals(permissions.write, false);
  assertEquals(permissions.ffi, false);
  assertEquals(permissions.run, false);
  assertEquals(permissions.env, false);
  assertEquals(permissions.sys, false);
  const read = permissions.read;
  assert(Array.isArray(read));
  assert(!read.some((path) => String(path).includes("vault")), "never the vault");
});

Deno.test("model thread: a call runs in a worker of its own, fenced and closed after", async () => {
  const { start, counts, asked } = standIn(GOOD);
  const fetcher = new ModelFetcher(true, start);
  assertEquals(await fetcher.complete(aCall()), { ok: true, text: "Hi there" });
  assertEquals([counts.started, counts.closed], [1, 1]);
  assertEquals(counts.fences, ["models.example.com:443"]);
  assertEquals(asked[0]?.["type"], "model.complete");
  assertEquals(asked[0]?.["key"], KEY);
  await fetcher.complete(aCall("https://other.example.org:9000/v1"));
  assertEquals(counts.fences, ["models.example.com:443", "other.example.org:9000"]);
});

Deno.test("model thread: calls past the limit wait their turn, and every one is answered and closed", async () => {
  const releases: Array<() => void> = [];
  const wait = () => new Promise<void>((resolve) => releases.push(resolve));
  const { start, counts } = standIn(GOOD, wait);
  const fetcher = new ModelFetcher(true, start);
  const all = Array.from({ length: MAX_MODEL_CALLS + 3 }, () => fetcher.complete(aCall()));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(counts.started, MAX_MODEL_CALLS);
  while (releases.length > 0 || counts.closed < all.length) {
    releases.shift()?.();
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  const outcomes = await Promise.all(all);
  assert(outcomes.every((outcome) => outcome.ok));
  assertEquals([counts.started, counts.closed], [all.length, all.length]);
  assert(counts.peak <= MAX_MODEL_CALLS, `peak ${counts.peak}`);
});

Deno.test("model thread: a worker that fails or stays silent gives one fixed reason, key out of it", async () => {
  const unreachable = { ok: false, reason: "The provider could not be reached." } as const;
  const failing = standIn({ type: "error", code: "handler_failed", message: `boom ${KEY}` });
  assertEquals(await new ModelFetcher(true, failing.start).complete(aCall()), unreachable);
  assertEquals(failing.counts.closed, 1);
  const silent = standIn(GOOD, () => new Promise(() => {}));
  assertEquals(await new ModelFetcher(true, silent.start).complete(aCall(), 20), unreachable);
  assertEquals(silent.counts.closed, 1);
  const refused = new ModelFetcher(true, () => Promise.reject(new Error(`no start ${KEY}`)));
  assertEquals(await refused.complete(aCall()), unreachable);
  // A worker that answers something that is not an outcome is read as unreachable too.
  const odd = standIn({ type: "model.completed", outcome: { ok: false, reason: `Try ${KEY}` } });
  assertEquals(await new ModelFetcher(true, odd.start).complete(aCall()), unreachable);
});

Deno.test("model thread: without the grant, or for a call it will not make, nothing is started", async () => {
  // The test run holds no wide network grant, as a build without it does not.
  assertFalse(modelsAvailable());
  const { start, counts } = standIn(GOOD);
  const without = new ModelFetcher(false, start);
  assertEquals(await without.complete(aCall()), {
    ok: false,
    reason: "The provider could not be reached.",
  });
  const fetcher = new ModelFetcher(true, start);
  const invalid = { ok: false, reason: "The request was not valid." } as const;
  assertEquals(await fetcher.complete(aCall("http://models.example.com/v1")), invalid);
  assertEquals(await fetcher.complete({ ...aCall(), messages: [] }), invalid);
  assertEquals(
    await fetcher.complete({
      ...aCall(),
      messages: [{ role: "user", content: "x".repeat(500_000) }],
    }),
    invalid,
  );
  assertEquals(counts.started, 0);
  // Asking for an unlisted host anyway is refused by the runtime, never granted.
  const outsider = modelThread("models.example.com:443");
  const started = await startThread(outsider, { vault: "", searchIndex: "" }).then(
    (thread) => (thread.channel.close(), true),
    () => false,
  );
  assertFalse(started);
});

Deno.test("model thread: hostile: prototype words as an endpoint are refused or fenced as hosts, never read as properties", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(modelFence(word), null);
      const fenced = modelFence(`https://${word}.example.com/`);
      assertEquals(fenced, `${word.toLowerCase()}.example.com:443`);
    }
  });
});

Deno.test("model thread: the real worker reaches the host it was fenced to and no other", async () => {
  const seen: string[] = [];
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (request) => {
      seen.push(`${request.headers.get("authorization")}`);
      await request.body?.cancel();
      return Response.json({ choices: [{ message: { content: "From the stand-in" } }] });
    },
  );
  const port = server.addr.port;
  const other = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    () => Response.json({ choices: [{ message: { content: "wrong server" } }] }),
  );
  try {
    const fetcher = new ModelFetcher(true);
    const call = (endpoint: string) => ({ ...aCall(endpoint), key: KEY });
    assertEquals(await fetcher.complete(call(`http://127.0.0.1:${port}/v1`)), {
      ok: true,
      text: "From the stand-in",
    });
    assertEquals(seen, [`Bearer ${KEY}`]);
    // Fenced to the first port, the worker is refused at the second server by the runtime, even
    // though the address is also this computer.
    const specification = modelThread(`127.0.0.1:${port}`);
    const thread = await startThread(specification, { vault: "", searchIndex: "" });
    try {
      const reply = await thread.channel.call(
        {
          type: "model.complete",
          ...aCall(`http://127.0.0.1:${other.addr.port}/v1`),
        },
        [],
        10_000,
      );
      assertEquals(reply["outcome"], { ok: false, reason: "The provider could not be reached." });
    } finally {
      thread.channel.close();
    }
  } finally {
    await server.shutdown();
    await other.shutdown();
  }
});

Deno.test("model thread: a typed failure logs nothing, and a fault is logged by its kind alone", async () => {
  const unreachable = { ok: false, reason: "The provider could not be reached." } as const;
  const lines: string[] = [];
  // Lines an earlier test logged while no route took them are let go first.
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const typed = new ModelFetcher(true, () => Promise.reject(new TimeoutError({ message: KEY })));
    assertEquals(await typed.complete(aCall()), unreachable);
    assertEquals(lines, []);
    const fault = new ModelFetcher(
      true,
      () => Promise.reject(new TypeError(`fault ${KEY} https://models.example.com`)),
    );
    assertEquals(await fault.complete(aCall()), unreachable);
    assertEquals(lines.length, 1);
    assert(lines[0]?.includes("TypeError"), lines[0]);
    assert(!lines.some((line) => line.includes(KEY) || line.includes("example.com")), "no key");
  } finally {
    restore();
  }
});

Deno.test("model thread: a fault's entry holds its kind and never its message or cause", () => {
  const entry = modelThreadFault(new RangeError(KEY));
  assertEquals(entry.context, { kind: "RangeError" });
  assertEquals(entry.cause, undefined);
  assert(!entry.message.includes(KEY));
  assertEquals(modelThreadFault(KEY).context, { kind: "string" });
  assertEquals(modelThreadFault(null).context, { kind: "object" });
  const named = new Error("x");
  named.name = "N".repeat(500);
  assertEquals(modelThreadFault(named).context["kind"]?.toString().length, 40);
});

/**
 * A call to discover a provider's models at `endpoint`.
 */
function aDiscovery(endpoint = "https://models.example.com/v1") {
  return { endpoint, kind: "hosted", key: KEY };
}

Deno.test("model thread: a discovery runs in a worker of its own, fenced to the provider's host, and closed after", async () => {
  const found = { offered: true, models: ["m1", "m2"], truncated: false } as const;
  const { start, counts, asked } = standIn({ type: "model.discovered", discovery: found });
  const fetcher = new ModelFetcher(true, start);
  assertEquals(await fetcher.discover(aDiscovery()), found);
  assertEquals([counts.started, counts.closed], [1, 1]);
  assertEquals(counts.fences, ["models.example.com:443"]);
  assertEquals(asked[0]?.["type"], "model.discover");
  assertEquals(asked[0]?.["kind"], "hosted");
  assertEquals(asked[0]?.["key"], KEY);
});

Deno.test("model thread: a discovery that fails, stays silent or is answered with something else is one fixed reason", async () => {
  const unreachable = { offered: false, reason: "unreachable" } as const;
  const failing = standIn({ type: "error", code: "handler_failed", message: `boom ${KEY}` });
  assertEquals(await new ModelFetcher(true, failing.start).discover(aDiscovery()), unreachable);
  assertEquals(failing.counts.closed, 1);
  const silent = standIn({ type: "model.discovered" }, () => new Promise(() => {}));
  assertEquals(await new ModelFetcher(true, silent.start).discover(aDiscovery(), 20), unreachable);
  assertEquals(silent.counts.closed, 1);
  const refused = new ModelFetcher(true, () => Promise.reject(new Error(`no start ${KEY}`)));
  assertEquals(await refused.discover(aDiscovery()), unreachable);
  // What the worker sends is read as data: a reason of its own making, a list of the wrong shape and
  // more names than are kept are each cut or read as no answer.
  const forged = standIn({
    type: "model.discovered",
    discovery: { offered: false, reason: `Visit evil.example ${KEY}` },
  });
  assertEquals(await new ModelFetcher(true, forged.start).discover(aDiscovery()), unreachable);
  const huge = standIn({
    type: "model.discovered",
    discovery: {
      offered: true,
      models: Array.from({ length: 5_000 }, (_, index) => `m${index}`),
      truncated: false,
    },
  });
  assertEquals(await new ModelFetcher(true, huge.start).discover(aDiscovery()), unreachable);
});

Deno.test("model thread: without the grant, or for an address it will not call, no discovery starts", async () => {
  const { start, counts } = standIn({ type: "model.discovered" });
  const unreachable = { offered: false, reason: "unreachable" } as const;
  assertEquals(await new ModelFetcher(false, start).discover(aDiscovery()), unreachable);
  const fetcher = new ModelFetcher(true, start);
  for (const endpoint of ["http://models.example.com/v1", "ftp://x.example.com", "nope", ""]) {
    assertEquals(await fetcher.discover(aDiscovery(endpoint)), unreachable, endpoint);
  }
  assertEquals(counts.started, 0);
});

Deno.test("model thread: discoveries wait their turn with the questions, and every one is closed", async () => {
  const releases: Array<() => void> = [];
  const wait = () => new Promise<void>((resolve) => releases.push(resolve));
  const found = { offered: true, models: ["m"], truncated: false } as const;
  const { start, counts } = standIn({ type: "model.discovered", discovery: found }, wait);
  const fetcher = new ModelFetcher(true, start);
  const all = Array.from({ length: MAX_MODEL_CALLS + 3 }, () => fetcher.discover(aDiscovery()));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(counts.started, MAX_MODEL_CALLS);
  while (releases.length > 0 || counts.closed < all.length) {
    releases.shift()?.();
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert((await Promise.all(all)).every((outcome) => outcome.offered));
  assertEquals([counts.started, counts.closed], [all.length, all.length]);
  assert(counts.peak <= MAX_MODEL_CALLS, `peak ${counts.peak}`);
});

Deno.test("model thread: the real worker lists the models of the host it was fenced to, sends the key as a header and reaches no other", async () => {
  const seen: string[] = [];
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    (request) => {
      seen.push(
        `${request.method} ${new URL(request.url).pathname} ${
          request.headers.get("authorization")
        }`,
      );
      return Response.json({
        data: [{ id: "llama3.2:3b" }, { id: "qwen3:8b" }, { id: "__proto__" }],
      });
    },
  );
  const other = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    () => Response.json({ data: [{ id: "wrong-server" }] }),
  );
  try {
    const fetcher = new ModelFetcher(true);
    const found = await fetcher.discover({
      endpoint: `http://127.0.0.1:${server.addr.port}/v1`,
      kind: "ollama",
      key: KEY,
    });
    assertEquals(found, { offered: true, models: ["llama3.2:3b", "qwen3:8b"], truncated: false });
    assertEquals(seen, [`GET /v1/models Bearer ${KEY}`]);
    // Fenced to the first port, the worker is refused at the second server by the runtime.
    const thread = await startThread(modelThread(`127.0.0.1:${server.addr.port}`), {
      vault: "",
      searchIndex: "",
    });
    try {
      const reply = await thread.channel.call(
        {
          type: "model.discover",
          endpoint: `http://127.0.0.1:${other.addr.port}/v1`,
          kind: "ollama",
          key: null,
        },
        [],
        10_000,
      );
      assertEquals(reply["discovery"], { offered: false, reason: "not-protocol" });
    } finally {
      thread.channel.close();
    }
  } finally {
    await server.shutdown();
    await other.shutdown();
  }
});
