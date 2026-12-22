import { assert, assertEquals, assertRejects } from "@std/assert";
import { LimitExceededError } from "@notorious/validation/errors";
import { StorageFailedError } from "../module.ts";
import {
  checkRefusesOverwrite,
  type Fetcher,
  MAX_ERROR_BODY_BYTES,
  probeName,
  type ProbeOutcome,
  type RemoteLimits,
  sendRemote,
  StorageOverwritesError,
} from "../remote.ts";
import { assertFasterThan } from "#test-kit";

const LIMITS: RemoteLimits = {
  timeoutMs: 100,
  maxBodyBytes: 16,
  tooLarge: (bytes) =>
    new LimitExceededError({ message: `too large: ${bytes}`, context: { bytes } }),
};

function request(method = "GET") {
  return { method, url: new URL("https://storage.example/a"), headers: new Headers() };
}

/**
 * A body that sends `parts` and ends.
 */
function streamOf(parts: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

Deno.test("sendRemote: answers the status, headers and whole body, sent without following redirects", async () => {
  let seen: RequestInit | undefined;
  const fetcher: Fetcher = (_url, options) => {
    seen = options;
    return Promise.resolve(new Response(streamOf([new Uint8Array([1, 2]), new Uint8Array([3])])));
  };
  const answer = await sendRemote(
    fetcher,
    { ...request("PUT"), body: new Uint8Array([9]) },
    LIMITS,
  );
  assertEquals([answer.status, [...answer.body]], [200, [1, 2, 3]]);
  assertEquals(seen?.redirect, "manual");
  assertEquals(seen?.method, "PUT");
  assert(seen?.signal instanceof AbortSignal);
});

Deno.test("sendRemote: refuses every redirect without reading where it leads", async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const fetcher: Fetcher = () =>
      Promise.resolve(
        new Response("moved", { status, headers: { location: "https://evil.example/" } }),
      );
    const refused = await assertRejects(
      () => sendRemote(fetcher, request(), LIMITS),
      StorageFailedError,
    );
    assert(refused.message.includes(`redirect (${status})`), refused.message);
    assert(!refused.message.includes("evil.example"));
  }
});

Deno.test("sendRemote: refuses a body past its limit by its declared length and by counting", async () => {
  const declared: Fetcher = () =>
    Promise.resolve(new Response(new Uint8Array(4), { headers: { "content-length": "1000000" } }));
  await assertRejects(() => sendRemote(declared, request(), LIMITS), LimitExceededError, "1000000");
  const counted: Fetcher = () =>
    Promise.resolve(new Response(streamOf([new Uint8Array(10), new Uint8Array(10)])));
  await assertRejects(() => sendRemote(counted, request(), LIMITS), LimitExceededError, "20");
  assertEquals(
    (await sendRemote(() => Promise.resolve(new Response(new Uint8Array(16))), request(), LIMITS))
      .body.byteLength,
    16,
  );
});

Deno.test("sendRemote: a refusal's body has its own limit, so an error cannot carry a file's worth", async () => {
  const small: Fetcher = () => Promise.resolve(new Response(new Uint8Array(1000), { status: 404 }));
  assertEquals(
    (await sendRemote(small, request(), LIMITS)).status,
    404,
    "an error body past the file limit is read",
  );
  const huge: Fetcher = () =>
    Promise.resolve(
      new Response(streamOf([new Uint8Array(MAX_ERROR_BODY_BYTES + 1)]), { status: 500 }),
    );
  await assertRejects(() => sendRemote(huge, request(), LIMITS), StorageFailedError, "past");
});

Deno.test("sendRemote: refuses a body that ends before its declared length", async () => {
  const short: Fetcher = () =>
    Promise.resolve(
      new Response(streamOf([new Uint8Array(5)]), { headers: { "content-length": "10" } }),
    );
  await assertRejects(
    () => sendRemote(short, request(), LIMITS),
    StorageFailedError,
    "broke off after 5 of 10",
  );
  const broken: Fetcher = () =>
    Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.error(new TypeError("connection reset"));
          },
        }),
      ),
    );
  await assertRejects(() => sendRemote(broken, request(), LIMITS), StorageFailedError, "broke off");
});

Deno.test("sendRemote: a compressed answer is read whole, its declared length being the compressed one", async () => {
  // fetch decompresses a gzip answer but keeps its Content-Length, the compressed size.
  const compressed: Fetcher = () =>
    Promise.resolve(
      new Response(streamOf([new Uint8Array(12)]), {
        headers: { "content-encoding": "gzip", "content-length": "4" },
      }),
    );
  assertEquals((await sendRemote(compressed, request(), LIMITS)).body.byteLength, 12);
  const huge: Fetcher = () =>
    Promise.resolve(
      new Response(streamOf([new Uint8Array(10), new Uint8Array(10)]), {
        headers: { "content-encoding": "gzip", "content-length": "4" },
      }),
    );
  await assertRejects(() => sendRemote(huge, request(), LIMITS), LimitExceededError, "20");
  const plain: Fetcher = () =>
    Promise.resolve(
      new Response(streamOf([new Uint8Array(5)]), {
        headers: { "content-encoding": "identity", "content-length": "10" },
      }),
    );
  await assertRejects(() => sendRemote(plain, request(), LIMITS), StorageFailedError, "broke off");
});

Deno.test("sendRemote: gives up on a server that never answers or stalls partway, at its deadline", async () => {
  const silent: Fetcher = (_url, options) =>
    new Promise((_resolve, reject) => {
      options.signal?.addEventListener("abort", () => reject(options.signal?.reason));
    });
  const started = performance.now();
  await assertRejects(
    () => sendRemote(silent, request(), LIMITS),
    StorageFailedError,
    "did not answer within 100 ms",
  );
  assertFasterThan(performance.now() - started, 1000, "the time limit");
  const stalls: Fetcher = (_url, options) => {
    // The body sends one part and then nothing, until the request is aborted.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1));
        options.signal?.addEventListener("abort", () => controller.error(options.signal?.reason));
      },
    });
    return Promise.resolve(new Response(stream));
  };
  await assertRejects(
    () => sendRemote(stalls, request(), LIMITS),
    StorageFailedError,
    "did not answer",
  );
});

Deno.test("sendRemote: a server that cannot be reached is a failure, and a fault goes on", async () => {
  const unreachable: Fetcher = () => Promise.reject(new TypeError("dns error for storage.example"));
  await assertRejects(
    () => sendRemote(unreachable, request(), LIMITS),
    StorageFailedError,
    "could not be reached",
  );
  const faulty: Fetcher = () => Promise.reject(new RangeError("a bug"));
  await assertRejects(() => sendRemote(faulty, request(), LIMITS), RangeError);
  const head = await sendRemote(
    () => Promise.resolve(new Response(null, { status: 200, headers: { "content-length": "99" } })),
    request("HEAD"),
    LIMITS,
  );
  assertEquals(head.body.byteLength, 0, "a HEAD's declared length is not a body");
});

/**
 * A probe over a map, which overwrites when `overwrites` is set.
 */
function probeOf(overwrites: boolean) {
  const held = new Map<string, Uint8Array>();
  const calls: string[] = [];
  return {
    held,
    calls,
    probe: {
      create: (bytes: Uint8Array<ArrayBuffer>): Promise<ProbeOutcome> => {
        calls.push("create");
        if (held.has("probe") && !overwrites) return Promise.resolve("refused");
        held.set("probe", bytes);
        return Promise.resolve("created");
      },
      remove: () => {
        calls.push("remove");
        held.delete("probe");
        return Promise.resolve();
      },
    },
  };
}

Deno.test("overwrite check: passes a backend that refuses the second create and removes the probe", async () => {
  const { probe, held, calls } = probeOf(false);
  await checkRefusesOverwrite("test", probe);
  assertEquals(calls, ["create", "create", "remove"]);
  assertEquals(held.size, 0);
});

Deno.test("overwrite check: refuses a backend that lets the second create through, by name", async () => {
  const { probe, held } = probeOf(true);
  const refused = await assertRejects(
    () => checkRefusesOverwrite("test", probe),
    StorageOverwritesError,
  );
  assertEquals([refused.code, refused.backend, held.size], ["storage.overwrites", "test", 0]);
  const taken = probeOf(false);
  taken.held.set("probe", new Uint8Array());
  await assertRejects(() => checkRefusesOverwrite("test", taken.probe), StorageFailedError);
});

Deno.test("overwrite check: probe names start with a dot, so no vault takes them, and never repeat", () => {
  const names = new Set(Array.from({ length: 100 }, () => probeName()));
  assertEquals(names.size, 100);
  for (const name of names) assert(/^\.notorious-probe-[0-9a-f]{24}$/.test(name), name);
});
