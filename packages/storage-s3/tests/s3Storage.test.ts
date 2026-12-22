import { assert, assertEquals, AssertionError, assertRejects } from "@std/assert";
import {
  type OpenStorage,
  StorageFailedError,
  StorageMissingError,
  StorageTooLargeError,
  VaultFenceError,
  VaultPathError,
} from "@notorious/storage";
import { storageConformance } from "@notorious/storage/conformance";
import { StorageEndpointError, StorageOverwritesError } from "@notorious/storage/remote";
import { ValidationError } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import { FAKE_S3, FakeS3Server, utf8 } from "./fakeS3Server.ts";
import { openS3Storage } from "../module.ts";
import { assertFasterThan } from "#test-kit";

/**
 * The settings for a fake server, with `extra` over them.
 */
function settings(
  server: FakeS3Server,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { ...FAKE_S3, endpoint: server.endpoint, ...extra };
}

/**
 * Hooks for settings that must be refused before anything is sent: a request fails the test.
 */
const NO_NETWORK = {
  fetcher: (): Promise<Response> => {
    throw new AssertionError("refused settings reached the network");
  },
};

/**
 * Runs `run` against a fresh fake server and closes it afterwards, whatever happens.
 */
async function withServer(run: (server: FakeS3Server) => Promise<void>): Promise<void> {
  const server = FakeS3Server.start();
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

storageConformance("S3Storage", async ({ maxFileBytes }) => {
  const server = FakeS3Server.start();
  const storage = await openS3Storage(settings(server, { maxFileBytes }));
  return {
    storage,
    fillUp: () => {
      server.faults.full = true;
    },
    takeAway: () => Promise.resolve(server.removeBucket()),
    close: () => server.close(),
  };
});

// The same suite with a vault in a folder of the bucket and pages of two, so every listing
// follows its continuation tokens.
storageConformance("S3Storage in a folder with pages of two", async ({ maxFileBytes }) => {
  const server = FakeS3Server.start();
  server.pageSize = 2;
  const storage = await openS3Storage(settings(server, { maxFileBytes, folder: "teams/vault-1" }));
  return {
    storage,
    fillUp: () => {
      server.faults.full = true;
    },
    takeAway: () => Promise.resolve(server.removeBucket()),
    close: () => server.close(),
  };
});

Deno.test("S3Storage keeps a vault in its folder, follows pages, and answers its reach", () =>
  withServer(async (server) => {
    server.pageSize = 2;
    const storage = await openS3Storage(settings(server, { folder: "teams/vault-1" }));
    for (const name of ["e.bin", "d.bin", "c.bin", "b.bin", "a.bin"]) {
      await storage.create(`docs/${name}`, utf8(name));
    }
    assertEquals(
      (await storage.list("docs")).map((entry) => entry.name),
      ["a.bin", "b.bin", "c.bin", "d.bin", "e.bin"],
    );
    assert([...server.objects.keys()].every((key) => key.startsWith("teams/vault-1/docs/")));
    assertEquals(await storage.reach(), "ok");
    await storage.assertInPlace();
    server.removeBucket();
    assertEquals(await storage.reach(), "moved");
  }));

Deno.test("S3Storage refuses a bucket that overwrites, by name, before any vault file is sent", () =>
  withServer(async (server) => {
    server.faults.overwrites = true;
    await assertRejects(() => openS3Storage(settings(server)), StorageOverwritesError);
    assertEquals(server.objects.size, 0, "the probe is removed");
    assert(server.requests.every((request) => request.includes(".notorious-probe-")));
    server.faults.overwrites = false;
    server.faults.noConditionalPuts = true;
    const refused = await assertRejects(
      () => openS3Storage(settings(server)),
      StorageOverwritesError,
    );
    assertEquals(refused.context["backend"], "s3");
  }));

Deno.test("S3Storage sends a put again when it collided with another in flight", () =>
  withServer(async (server) => {
    const storage = await openS3Storage(settings(server));
    server.faults.conflictsFirst = 2;
    await storage.create("a.bin", utf8("a"));
    assertEquals(await storage.read("a.bin"), utf8("a"));
    server.faults.conflictsFirst = 100;
    await assertRejects(() => storage.create("b.bin", utf8("b")), StorageFailedError);
  }));

Deno.test("S3Storage never follows a redirect, so nothing reaches the host it names", () =>
  withServer(async (elsewhere) => {
    await withServer(async (server) => {
      const storage = await openS3Storage(settings(server));
      await storage.create("a.bin", utf8("a"));
      server.faults.redirectTo = elsewhere.endpoint;
      for (
        const run of [
          () => storage.read("a.bin"),
          () => storage.list(""),
          () => storage.create("b.bin", utf8("b")),
        ]
      ) {
        const refused = await assertRejects(run, StorageFailedError);
        assert(refused.message.includes("redirect"), refused.message);
      }
      await assertRejects(() => openS3Storage(settings(server)), StorageFailedError);
      assertEquals(elsewhere.requests, [], "the other host was never asked");
    });
  }));

Deno.test("S3Storage refuses a listing cut short, looping, endless, oversized or declaring entities", () =>
  withServer(async (server) => {
    const storage = await openS3Storage(settings(server), { maxListedEntries: 50 });
    await storage.create("docs/a.bin", utf8("a"));
    for (const fault of ["no-token", "cut-short", "repeat-token", "endless", "doctype"] as const) {
      server.faults.listing = fault;
      const refused = await assertRejects(
        () => storage.list("docs"),
        StorageFailedError,
        undefined,
        fault,
      );
      assertEquals(refused.problem, "failed", fault);
    }
    server.faults.listing = "oversized";
    const small = await openS3Storage(settings(server), { maxListingBytes: 1024 });
    await assertRejects(() => small.list("docs"), StorageFailedError);
  }));

Deno.test("S3Storage leaves out keys outside the folder and names no vault takes", () =>
  withServer(async (server) => {
    const storage = await openS3Storage(settings(server));
    await storage.create("docs/a.bin", utf8("a"));
    server.objects.set("docs/__proto__", utf8("x"));
    server.objects.set("docs/con.txt", utf8("x"));
    server.faults.listing = "foreign-keys";
    assertEquals(await storage.list("docs"), [{ name: "a.bin", isFolder: false }]);
  }));

Deno.test("S3Storage gives up on a server that answers slowly or drops a read partway", () =>
  withServer(async (server) => {
    const storage = await openS3Storage(settings(server, { timeoutMs: 150 }));
    await storage.create("a.bin", utf8("a whole file of some length"));
    server.faults.dropReadsPartway = true;
    const dropped = await assertRejects(() => storage.read("a.bin"), StorageFailedError);
    assertEquals(dropped.problem, "failed");
    server.faults.dropReadsPartway = false;
    server.faults.answerAfterMs = 800;
    const started = performance.now();
    const slow = await assertRejects(() => storage.read("a.bin"), StorageFailedError);
    assert(slow.message.includes("did not answer"), slow.message);
    assertFasterThan(performance.now() - started, 700, "it gave up at its deadline");
    server.faults.answerAfterMs = undefined;
    assertEquals(await storage.read("a.bin"), utf8("a whole file of some length"));
  }));

Deno.test("S3Storage signs with the server's clock once told its own is an hour off", () =>
  withServer(async (server) => {
    const hourAgo = () => Date.now() - 60 * 60_000;
    const storage = await openS3Storage(settings(server), { now: hourAgo });
    await storage.create("a.bin", utf8("a"));
    const before = server.requests.length;
    assertEquals(await storage.read("a.bin"), utf8("a"));
    assertEquals(
      server.requests.length,
      before + 1,
      "the offset is kept, so no request is refused",
    );
    server.faults.clockOffsetMs = 3 * 60 * 60_000;
    assertEquals(await storage.read("a.bin"), utf8("a"), "a server whose clock moves is followed");
  }));

Deno.test("S3Storage refuses a file past its limit by its declared length", () =>
  withServer(async (server) => {
    const storage: OpenStorage = await openS3Storage(settings(server, { maxFileBytes: 8 }));
    server.objects.set("big.bin", new Uint8Array(1000));
    const refused = await assertRejects(() => storage.read("big.bin"), StorageTooLargeError);
    assertEquals(refused.path, "big.bin");
    await assertRejects(() => storage.read("none.bin"), StorageMissingError);
  }));

Deno.test("S3Storage reads a refused key as denied and a key that is a folder as no file", () =>
  withServer(async (server) => {
    const storage = await openS3Storage(settings(server));
    await storage.create("folder/a.bin", utf8("a"));
    await assertRejects(() => storage.remove("folder"), VaultFenceError);
    const wrong = await assertRejects(
      () => openS3Storage(settings(server, { secretAccessKey: "not-the-secret" })),
      StorageFailedError,
    );
    assertEquals(wrong.problem, "denied");
    assert(!wrong.message.includes("not-the-secret"));
  }));

Deno.test("S3Storage refuses settings that are not a bucket's, never repeating the secret", async () => {
  // Each refusal comes before anything is sent: NO_NETWORK fails the test if a request is made.
  const base = {
    ...FAKE_S3,
    endpoint: "https://s3.eu-west-1.amazonaws.com",
  };
  const secrets = ["topsecret", FAKE_S3.secretAccessKey];
  const endpoints = [
    "https://AKID:topsecret@s3.amazonaws.com",
    "https://s3.am\u0430zonaws.com",
    "https://s3-amazonaws.com",
    "https://s3.amazonaws.com.example.net",
    "https://s3.amazonaws.com/?X-Amz-Signature=topsecret",
    "http://s3.amazonaws.com",
    "https://s3.amazonaws.com/bucket",
  ];
  for (const endpoint of endpoints) {
    const refused = await assertRejects(
      () => openS3Storage({ ...base, endpoint }, NO_NETWORK),
      StorageEndpointError,
    );
    assert(secrets.every((secret) => !refused.message.includes(secret)), refused.message);
  }
  const values: Record<string, unknown>[] = [
    { bucket: "Not_A_Bucket" },
    { bucket: "a..b" },
    { region: "us east" },
    { secretAccessKey: "top secret" },
    { maxFileBytes: -1 },
    { extra: true },
  ];
  for (const change of values) {
    const refused = await assertRejects(
      () => openS3Storage({ ...base, ...change }, NO_NETWORK),
      ValidationError,
    );
    assert(secrets.every((secret) => !refused.message.includes(secret)), refused.message);
  }
  await assertRejects(
    () => openS3Storage({ ...base, bucket: "192.168.1.1" }, NO_NETWORK),
    ArgumentError,
  );
  for (const folder of ["../escape", "a/__proto__", "/abs"]) {
    await assertRejects(() => openS3Storage({ ...base, folder }, NO_NETWORK), VaultPathError);
  }
  for (const value of [null, 42, "settings", [], { __proto__: { bucket: "x" } }]) {
    await assertRejects(() => openS3Storage(value, NO_NETWORK), ValidationError);
  }
});
