/**
 * Testing a storage backend on the shell host (storageProbeThread.ts, storageProbe.ts, #1424,
 * ADR-0333): each test runs in a worker of its own, fenced to the backend's one host and port and
 * closed after, one at a time. The probe opens the real adapters against the in-process fake S3
 * and WebDAV servers on this computer, never a real account: a backend that works is reached, one
 * that overwrites, refuses the credentials or cannot be reached says why in one sentence with no
 * credential in it, and the real worker is refused by the runtime at any host but its fence.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  readMessageId,
  type StorageProbe,
  WorkerChannel,
  type WorkerLike,
} from "@notorious/protocol";
import { type RunningThread, startThread, threadPermissions } from "@notorious/core";
import { TimeoutError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  probesAvailable,
  probeThreadFault,
  StorageProbeFetcher,
  storageProbeThread,
} from "../storageProbeThread.ts";
import {
  handleProbeMessage,
  oneSentence,
  probeBackend,
  probeFailure,
  type StorageProbeReply,
  syncBackend,
} from "../storageProbe.ts";
import { FAKE_S3, FakeS3Server } from "@notorious/storage-s3/fake";
import { FAKE_DAV, FakeWebDavServer } from "@notorious/storage-webdav/fake";

const SECRET = "SECRETKEY-0123456789";

/**
 * A WebDAV backend at `url` with the fake's login, or the `password` given.
 */
function dav(url: string, password: string = FAKE_DAV.password): StorageProbe {
  return {
    kind: "webdav",
    endpoint: url,
    region: null,
    bucket: null,
    user: FAKE_DAV.username,
    secret: password,
  };
}

/**
 * An S3 backend at `endpoint` with the fake's keys, or the `secret` given.
 */
function s3(endpoint: string, secret: string = FAKE_S3.secretAccessKey): StorageProbe {
  return {
    kind: "s3",
    endpoint,
    region: FAKE_S3.region,
    bucket: FAKE_S3.bucket,
    user: FAKE_S3.accessKeyId,
    secret,
  };
}

Deno.test("storage probe: a working WebDAV folder and S3 bucket are reached", async () => {
  const folder = FakeWebDavServer.start();
  const bucket = FakeS3Server.start();
  try {
    assertEquals(await probeBackend(dav(folder.url)), { ok: true, state: null, reason: null });
    assertEquals(await probeBackend(s3(bucket.endpoint)), { ok: true, state: null, reason: null });
  } finally {
    await folder.close();
    await bucket.close();
  }
});

Deno.test("storage probe: a backend that overwrites or refuses the login is refused in one sentence", async () => {
  const folder = FakeWebDavServer.start();
  const bucket = FakeS3Server.start();
  try {
    folder.faults.overwrites = true;
    const overwrites = await probeBackend(dav(folder.url));
    assertEquals([overwrites.ok, overwrites.state], [false, "refused"]);
    assert(overwrites.reason?.includes("If-None-Match"), overwrites.reason ?? "");
    const denied = await probeBackend(s3(bucket.endpoint, `wrong-${SECRET}`));
    assertEquals([denied.ok, denied.state], [false, "refused"]);
    for (const outcome of [overwrites, denied]) {
      const reason = outcome.reason ?? "";
      assertFalse(reason.includes(SECRET), reason);
      assert(/^[A-Z].*[.!?]$/.test(reason), reason);
      assert(reason.length <= 300);
    }
  } finally {
    await folder.close();
    await bucket.close();
  }
});

Deno.test("storage probe: a backend that cannot be reached is offline", async () => {
  // A port nothing listens on: the connection is refused.
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = listener.addr.port;
  listener.close();
  const outcome = await probeBackend(dav(`http://127.0.0.1:${port}/dav/`));
  assertEquals([outcome.ok, outcome.state], [false, "offline"]);
  assertEquals(probeFailure(new TimeoutError({ message: "the server took too long" })), {
    ok: false,
    state: "offline",
    reason: "The server took too long.",
  });
});

Deno.test("storage probe: hostile: an address that is not one is refused before any request", async () => {
  let asked = 0;
  const counting = () => {
    asked += 1;
    return Promise.resolve(new Response(null, { status: 500 }));
  };
  for (
    const endpoint of [
      "https://AKIA:secret@s3.amazonaws.com",
      "https://s3.\u0430mazonaws.com",
      "http://cloud.example.com/",
      "javascript:alert(1)",
    ]
  ) {
    const outcome = await probeBackend(dav(endpoint), counting);
    assertEquals([outcome.ok, outcome.state], [false, "refused"], endpoint);
    assertFalse((outcome.reason ?? "").includes("secret@"));
  }
  assertEquals(asked, 0);
});

Deno.test("storage probe: hostile: a request anywhere but the backend's host is refused before it is sent", async () => {
  const seen: string[] = [];
  const folder = FakeWebDavServer.start();
  try {
    // A fetch that sends everything on: the fence in front of it is what refuses.
    const outcome = await probeBackend(dav(folder.url), (url, options) => {
      seen.push(url.host);
      return fetch(url, options);
    });
    assertEquals(outcome.ok, true);
    const host = new URL(folder.url).host;
    assert(seen.length > 0 && seen.every((reached) => reached === host), seen.join(", "));
  } finally {
    await folder.close();
  }
});

Deno.test("storage probe: a backend's settings are the adapter's, credentials where it reads them", () => {
  assertEquals(syncBackend(s3("https://minio.example.com:9443")), {
    kind: "s3",
    options: {
      endpoint: "https://minio.example.com:9443",
      region: FAKE_S3.region,
      bucket: FAKE_S3.bucket,
      accessKeyId: FAKE_S3.accessKeyId,
      secretAccessKey: FAKE_S3.secretAccessKey,
    },
  });
  assertEquals(syncBackend(dav("https://cloud.example.com/dav/")), {
    kind: "webdav",
    options: {
      url: "https://cloud.example.com/dav/",
      username: FAKE_DAV.username,
      password: FAKE_DAV.password,
    },
  });
});

Deno.test("storage probe: a reason is one sentence, cut, with hidden characters out", () => {
  assertEquals(oneSentence("the bucket refused"), "The bucket refused.");
  assertEquals(oneSentence("Done!"), "Done!");
  assertEquals(oneSentence("a\u202Eb\u200Bc"), "Abc.");
  assert(oneSentence("x".repeat(1_000)).length <= 300);
  assert(oneSentence("").length > 0);
  // A failure that is not one of ours says the backend is unreachable, and never its words, in
  // the outcome or the log.
  const logged: unknown[] = [];
  const restore = routeErrorLog((entry) => void logged.push(entry));
  try {
    const fault = probeFailure(new Error(`boom ${SECRET}`));
    assertEquals(fault.state, "offline");
    assertFalse((fault.reason ?? "").includes(SECRET));
  } finally {
    restore();
  }
  assert(logged.length >= 1, "the fault is logged");
  assertFalse(JSON.stringify(logged).includes(SECRET));
});

Deno.test("storage probe: hostile: a message that does not read is refused by its field, never its value", async () => {
  const replies: StorageProbeReply[] = [];
  const post = (reply: StorageProbeReply) => void replies.push(reply);
  assertFalse(handleProbeMessage({ type: "model.complete" }, post));
  assert(handleProbeMessage({ type: "storage.probe", id: 1, backend: { secret: SECRET } }, post));
  assert(
    handleProbeMessage({ type: "storage.probe", id: 2, backend: dav("x"), extra: SECRET }, post),
  );
  assertEquals(replies.length, 2);
  for (const reply of replies) {
    assertEquals(reply.type, "error");
    assertFalse(JSON.stringify(reply).includes(SECRET));
  }
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) handleProbeMessage({ type: word, [word]: 1 }, post);
  });
});

/**
 * A stand-in for the probe worker's thread: it answers every test with `reply`, records its
 * fence and every message, and counts how often it was started and closed.
 */
function standIn(reply: Readonly<Record<string, unknown>>) {
  const fences: string[] = [];
  const counts = { started: 0, closed: 0, fences };
  const asked: Array<Readonly<Record<string, unknown>>> = [];
  const start = (fence: string) => {
    counts.started++;
    counts.fences.push(fence);
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message: Readonly<Record<string, unknown>>) {
        asked.push(message);
        const data = { ...reply, id: readMessageId(message) };
        queueMicrotask(() => worker.onmessage?.(new MessageEvent("message", { data })));
      },
      terminate: () => void counts.closed++,
    };
    const thread: RunningThread = {
      specification: storageProbeThread(fence),
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  };
  return { start, counts, asked };
}

Deno.test("storage probe thread: each test runs in a worker of its own, fenced to the backend and closed after", async () => {
  const { start, counts, asked } = standIn({
    type: "storage.probed",
    outcome: { ok: true, state: null, reason: null },
  });
  const prober = new StorageProbeFetcher(true, start);
  assertEquals(await prober.probe(dav("https://cloud.example.com/dav/")), {
    ok: true,
    state: null,
    reason: null,
  });
  await prober.probe(s3("https://minio.example.com:9443"));
  assertEquals(counts.fences, ["cloud.example.com:443", "minio.example.com:9443"]);
  assertEquals([counts.started, counts.closed], [2, 2]);
  assertEquals(asked[0]?.["type"], "storage.probe");
});

Deno.test("storage probe thread: the worker may reach its fence and read only code", () => {
  const permissions = threadPermissions(storageProbeThread("cloud.example.com:443"), {
    vault: "C:/vault",
    searchIndex: "C:/index",
  });
  assertEquals(permissions.net, ["cloud.example.com:443"]);
  assertEquals(permissions.write, false);
  assertEquals(permissions.ffi, false);
  assertEquals(permissions.run, false);
  assertEquals(permissions.env, false);
  const read = permissions.read;
  assert(Array.isArray(read));
  assertFalse(read.some((path) => String(path).includes("vault")), "never the vault");
});

Deno.test("storage probe thread: a worker that fails says the backend is unreachable, credentials out of it", async () => {
  const failing = standIn({ type: "error", code: "handler_failed", message: `boom ${SECRET}` });
  const outcome = await new StorageProbeFetcher(true, failing.start).probe(
    dav("https://cloud.example.com/dav/", SECRET),
  );
  assertEquals(outcome.state, "offline");
  assertFalse(JSON.stringify(outcome).includes(SECRET));
  assertEquals(failing.counts.closed, 1);
  const refused = new StorageProbeFetcher(true, () => Promise.reject(new Error(`no ${SECRET}`)));
  const lost = await refused.probe(dav("https://cloud.example.com/dav/", SECRET));
  assertFalse(JSON.stringify(lost).includes(SECRET));
  assertFalse(probeThreadFault(new Error(SECRET)).message.includes(SECRET));
  // A reply that is not an outcome reads as unreachable too.
  const odd = standIn({ type: "storage.probed", outcome: { ok: "yes" } });
  assertEquals(
    (await new StorageProbeFetcher(true, odd.start).probe(dav("https://a.example/")))
      .state,
    "offline",
  );
});

Deno.test("storage probe thread: without the grant, or for an address it will not reach, nothing is started", async () => {
  // The test run holds no wide network grant, as a build without it does not.
  assertFalse(probesAvailable());
  const { start, counts } = standIn({ type: "storage.probed", outcome: { ok: true } });
  assertEquals(
    (await new StorageProbeFetcher(false, start).probe(dav("https://a.example/")))
      .state,
    "offline",
  );
  const prober = new StorageProbeFetcher(true, start);
  for (const endpoint of ["http://cloud.example.com/", "https://u:p@a.example/", "*"]) {
    assertEquals((await prober.probe(dav(endpoint))).state, "refused", endpoint);
  }
  assertEquals(counts.started, 0);
});

Deno.test("storage probe thread: the real worker tests the backend it was fenced to and reaches no other", async () => {
  const folder = FakeWebDavServer.start();
  const other = FakeWebDavServer.start();
  try {
    const prober = new StorageProbeFetcher(true);
    assertEquals(await prober.probe(dav(folder.url)), { ok: true, state: null, reason: null });
    assert(folder.requests.length > 0, "the worker reached the backend it was fenced to");
    // Fenced to the first server's port, the worker is refused at the second by the runtime, even
    // though the address is also this computer.
    const fence = new URL(folder.url).host;
    const thread = await startThread(storageProbeThread(fence), { vault: "", searchIndex: "" });
    try {
      const reply = await thread.channel.call(
        { type: "storage.probe", backend: dav(other.url) },
        [],
        30_000,
      );
      const outcome = reply["outcome"];
      assertEquals(JSON.stringify(outcome).includes('"ok":false'), true);
      assertEquals(other.requests, [], "nothing reached the other server");
    } finally {
      thread.channel.close();
    }
  } finally {
    await folder.close();
    await other.close();
  }
});
