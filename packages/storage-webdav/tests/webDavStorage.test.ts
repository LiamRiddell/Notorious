import { assert, assertEquals, AssertionError, assertRejects } from "@std/assert";
import {
  StorageFailedError,
  StorageMissingError,
  StorageTooLargeError,
  VaultFenceError,
} from "@notorious/storage";
import { storageConformance } from "@notorious/storage/conformance";
import { StorageEndpointError, StorageOverwritesError } from "@notorious/storage/remote";
import { ValidationError } from "@notorious/validation";
import { FAKE_DAV, FakeWebDavServer, utf8 } from "./fakeWebDavServer.ts";
import { openWebDavStorage } from "../module.ts";
import { assertFasterThan } from "#test-kit";

/**
 * The settings for a fake server, with `extra` over them.
 */
function settings(
  server: FakeWebDavServer,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { url: server.url, username: FAKE_DAV.username, password: FAKE_DAV.password, ...extra };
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
async function withServer(run: (server: FakeWebDavServer) => Promise<void>): Promise<void> {
  const server = FakeWebDavServer.start();
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

storageConformance("WebDavStorage", async ({ maxFileBytes }) => {
  const server = FakeWebDavServer.start();
  const storage = await openWebDavStorage(settings(server, { maxFileBytes }));
  return {
    storage,
    fillUp: () => {
      server.faults.full = true;
    },
    takeAway: () => Promise.resolve(server.removeRoot()),
    close: () => server.close(),
  };
});

// The same suite against a server that answers a GET of a folder with a page listing it, as
// Apache with an index does, rather than a refusal.
storageConformance("WebDavStorage with folder pages", async ({ maxFileBytes }) => {
  const server = FakeWebDavServer.start();
  server.faults.folderGetPage = true;
  const storage = await openWebDavStorage(settings(server, { maxFileBytes }));
  return {
    storage,
    fillUp: () => {
      server.faults.full = true;
    },
    takeAway: () => Promise.resolve(server.removeRoot()),
    close: () => server.close(),
  };
});

Deno.test("WebDavStorage makes the folders a create needs once, and answers its reach", () =>
  withServer(async (server) => {
    const storage = await openWebDavStorage(settings(server));
    await storage.create("docs/A1/changes/R1/000001.chg", utf8("one"));
    const first = server.requests.length;
    await storage.create("docs/A1/changes/R1/000002.chg", utf8("two"));
    assertEquals(server.requests.length, first + 1, "a create into a folder there is one request");
    assertEquals(server.files(), [
      "docs/A1/changes/R1/000001.chg",
      "docs/A1/changes/R1/000002.chg",
    ]);
    assertEquals(await storage.reach(), "ok");
    server.removeRoot();
    assertEquals(await storage.reach(), "moved");
  }));

Deno.test("WebDavStorage never deletes a folder, and deletes a file only as it was looked at", () =>
  withServer(async (server) => {
    const storage = await openWebDavStorage(settings(server));
    await storage.create("folder/a.bin", utf8("a"));
    const refused = await assertRejects(() => storage.remove("folder"), VaultFenceError);
    assertEquals(refused.problem, "not_a_file");
    assertEquals(server.files(), ["folder/a.bin"], "nothing inside was touched");
    assert(
      server.requests.every((request) =>
        !request.startsWith("DELETE /remote.php/dav/files/alex/Notorious/folder ")
      ),
    );
    assertEquals(await storage.remove("folder/a.bin"), true);
  }));

Deno.test("WebDavStorage refuses a server that overwrites, by name, before any vault file is sent", () =>
  withServer(async (server) => {
    server.faults.overwrites = true;
    await assertRejects(() => openWebDavStorage(settings(server)), StorageOverwritesError);
    assertEquals(server.files(), [], "the probe is removed");
    assert(
      server.requests.every((request) => request.includes(".notorious-probe-")),
      server.requests.join("\n"),
    );
    server.faults.overwrites = false;
    server.faults.noConditionalPuts = true;
    const refused = await assertRejects(
      () => openWebDavStorage(settings(server)),
      StorageOverwritesError,
    );
    assertEquals(refused.context["backend"], "webdav");
  }));

Deno.test("WebDavStorage never follows a redirect, so the login never reaches the host it names", () =>
  withServer(async (elsewhere) => {
    await withServer(async (server) => {
      const storage = await openWebDavStorage(settings(server));
      await storage.create("a.bin", utf8("a"));
      server.faults.redirectTo = elsewhere.origin;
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
      await assertRejects(() => openWebDavStorage(settings(server)), StorageFailedError);
      assertEquals(elsewhere.requests, [], "the other host was never asked");
    });
  }));

Deno.test("WebDavStorage refuses a multistatus cut short, oversized, not XML or declaring entities", () =>
  withServer(async (server) => {
    const storage = await openWebDavStorage(settings(server), { maxListingBytes: 128 * 1024 });
    await storage.create("docs/a.bin", utf8("a"));
    for (const fault of ["cut-short", "doctype", "oversized", "not-xml"] as const) {
      server.faults.multistatus = fault;
      const refused = await assertRejects(
        () => storage.list("docs"),
        StorageFailedError,
        undefined,
        fault,
      );
      assertEquals(refused.problem, "failed", fault);
    }
  }));

Deno.test("WebDavStorage leaves out entries elsewhere, deeper, or with names no vault takes", () =>
  withServer(async (server) => {
    const storage = await openWebDavStorage(settings(server), { maxListedEntries: 3 });
    await storage.create("docs/a.bin", utf8("a"));
    await storage.create("docs/sub/b.bin", utf8("b"));
    server.faults.multistatus = "elsewhere";
    assertEquals(await storage.list("docs"), [
      { name: "a.bin", isFolder: false },
      { name: "sub", isFolder: true },
    ]);
    for (const name of ["c.bin", "d.bin"]) await storage.create(`docs/${name}`, utf8(name));
    await assertRejects(() => storage.list("docs"), StorageFailedError, "more than 3");
  }));

Deno.test("WebDavStorage gives up on a server that answers slowly or drops a read partway", () =>
  withServer(async (server) => {
    const storage = await openWebDavStorage(settings(server, { timeoutMs: 150 }));
    await storage.create("a.bin", utf8("a whole file of some length"));
    server.faults.dropReadsPartway = true;
    assertEquals(
      (await assertRejects(() => storage.read("a.bin"), StorageFailedError)).problem,
      "failed",
    );
    server.faults.dropReadsPartway = false;
    server.faults.answerAfterMs = 800;
    const started = performance.now();
    const slow = await assertRejects(() => storage.read("a.bin"), StorageFailedError);
    assert(slow.message.includes("did not answer"), slow.message);
    assertFasterThan(performance.now() - started, 700, "it gave up at its deadline");
    server.faults.answerAfterMs = undefined;
    assertEquals(await storage.read("a.bin"), utf8("a whole file of some length"));
  }));

Deno.test("WebDavStorage refuses a file past its limit and reads a refused login as denied", () =>
  withServer(async (server) => {
    const storage = await openWebDavStorage(settings(server, { maxFileBytes: 8 }));
    server.nodes.set("big.bin", { kind: "file", bytes: new Uint8Array(1000), etag: '"big"' });
    assertEquals(
      (await assertRejects(() => storage.read("big.bin"), StorageTooLargeError)).path,
      "big.bin",
    );
    await assertRejects(() => storage.read("none.bin"), StorageMissingError);
    const wrong = await assertRejects(
      () => openWebDavStorage(settings(server, { password: "not-the-password" })),
      StorageFailedError,
    );
    assertEquals(wrong.problem, "denied");
    assert(!wrong.message.includes("not-the-password"));
  }));

Deno.test("WebDavStorage refuses settings that are not a folder's, never repeating the password", async () => {
  // Each refusal comes before anything is sent: NO_NETWORK fails the test if a request is made.
  const base = {
    url: "https://cloud.example.com/remote.php/dav/files/alex/",
    username: "alex",
    password: "topsecret",
  };
  const addresses = [
    "https://alex:topsecret@cloud.example.com/dav/",
    "http://cloud.example.com/dav/",
    "https://cloud.example.com/dav/?token=topsecret",
    "https://cloud.example.com/dav/#topsecret",
    "https://cl\u043eud.example.com/dav/",
    "https://cloud.example.com/dav/%2e%2e/other/",
    "ftp://cloud.example.com/dav/",
    "not an address",
  ];
  for (const url of addresses) {
    const refused = await assertRejects(
      () => openWebDavStorage({ ...base, url }, NO_NETWORK),
      StorageEndpointError,
    );
    assert(!refused.message.includes("topsecret"), refused.message);
  }
  const values: Record<string, unknown>[] = [
    { username: "a:b" },
    { username: "" },
    { password: "line\nbreak" },
    { maxFileBytes: 1.5 },
    { extra: 1 },
  ];
  for (const change of values) {
    const refused = await assertRejects(
      () => openWebDavStorage({ ...base, ...change }, NO_NETWORK),
      ValidationError,
    );
    assert(!refused.message.includes("topsecret"), refused.message);
  }
  for (const value of [null, 42, "settings", [], { __proto__: { url: "x" } }]) {
    await assertRejects(() => openWebDavStorage(value, NO_NETWORK), ValidationError);
  }
});
