/**
 * The backends a vault syncs to (#1423): the one host and port each is reached at, a `fetch` that
 * refuses every other address, and settings read as hostile before anything is sent.
 */
import { assert, assertEquals, AssertionError, assertRejects, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { StorageEndpointError } from "@notorious/storage/remote";
import { read, ValidationError } from "@notorious/validation";
import { UnauthorizedError } from "@notorious/validation/errors";
import { backendFence, fencedFetcher, openBackend, SYNC_BACKEND } from "../module.ts";

const S3 = {
  region: "us-east-1",
  bucket: "vault-bucket",
  accessKeyId: "AKIAEXAMPLE",
  secretAccessKey: "secret/key+value",
};

/**
 * A backend read through its schema, as the sync worker reads one.
 */
function backend(given: unknown) {
  return read(SYNC_BACKEND, given, "backend");
}

/**
 * A fetch that fails the test: settings that must be refused never reach the network.
 */
const NO_NETWORK = (): Promise<Response> => {
  throw new AssertionError("refused settings reached the network");
};

Deno.test("backends: each is fenced to its one host and port", () => {
  // Each backend as given, then the host and port its worker's network permission names.
  const cases: Array<[unknown, string]> = [
    [
      { kind: "s3", options: { ...S3, endpoint: "https://s3.eu-west-1.amazonaws.com" } },
      "s3.eu-west-1.amazonaws.com:443",
    ],
    [
      {
        kind: "s3",
        options: {
          ...S3,
          endpoint: "https://s3.eu-west-1.amazonaws.com",
          addressing: "virtual-host",
        },
      },
      "vault-bucket.s3.eu-west-1.amazonaws.com:443",
    ],
    [{ kind: "s3", options: { ...S3, endpoint: "http://127.0.0.1:9000" } }, "127.0.0.1:9000"],
    [
      {
        kind: "webdav",
        options: {
          url: "https://cloud.example.com/remote.php/dav/files/alex/Notorious/",
          username: "alex",
          password: "app password",
        },
      },
      "cloud.example.com:443",
    ],
    [
      {
        kind: "webdav",
        options: { url: "https://cloud.example.com:8443/dav/", username: "alex", password: "pw" },
      },
      "cloud.example.com:8443",
    ],
  ];
  for (const [given, fence] of cases) assertEquals(backendFence(backend(given)), fence);
});

Deno.test("backends: hostile: an endpoint with credentials, a look-alike host or plain http elsewhere is refused before any request", async () => {
  const refused = [
    "https://user:pass@s3.amazonaws.com",
    "https://s3.аmazonaws.com",
    "https://s3-amazonaws.com",
    "http://s3.amazonaws.com",
    "https://s3.amazonaws.com/?X-Amz-Signature=abc",
  ];
  for (const endpoint of refused) {
    const given = backend({ kind: "s3", options: { ...S3, endpoint } });
    assertThrows(() => backendFence(given), StorageEndpointError, undefined, endpoint);
    await assertRejects(
      () => openBackend(given, { fetcher: NO_NETWORK }),
      StorageEndpointError,
      undefined,
      endpoint,
    );
  }
});

Deno.test("backends: hostile: settings out of shape, an unknown kind or prototype names are refused by field", () => {
  const wrong: unknown[] = [
    { kind: "ftp", options: {} },
    { kind: "s3" },
    { kind: "s3", options: { ...S3 } },
    {
      kind: "webdav",
      options: { url: "https://dav.example.com/", username: "a:b", password: "x" },
    },
    {
      kind: "s3",
      options: { ...S3, endpoint: "https://s3.amazonaws.com", bucket: "Not_A_Bucket" },
    },
    null,
    "s3",
    ...PROTOTYPE_WORDS.map((word) => ({ kind: word, options: {} })),
  ];
  for (const given of wrong) {
    const error = assertThrows(() => backend(given), ValidationError);
    assert(!error.message.includes("secret/key+value"), "a refusal never repeats a secret");
  }
});

Deno.test("backends: the fenced fetch reaches its host and refuses every other address", async () => {
  const reached: string[] = [];
  const fetcher = fencedFetcher("http://127.0.0.1:9000", (url) => {
    reached.push(url.href);
    return Promise.resolve(new Response("ok"));
  });
  assertEquals(
    await (await fetcher(new URL("http://127.0.0.1:9000/vault-bucket/a"), {})).text(),
    "ok",
  );
  const elsewhere = [
    "http://127.0.0.1:9001/vault-bucket/a",
    "http://localhost:9000/vault-bucket/a",
    "http://127.0.0.2:9000/vault-bucket/a",
    "https://127.0.0.1:9000/vault-bucket/a",
    "http://127.0.0.1.attacker.example:9000/",
    "https://attacker.example/steal",
  ];
  for (const address of elsewhere) {
    await assertRejects(() => fetcher(new URL(address), {}), UnauthorizedError, undefined, address);
  }
  assertEquals(reached, ["http://127.0.0.1:9000/vault-bucket/a"]);
});

Deno.test("backends: the thread's own network refusal reads as the same denial, and other failures pass on", async () => {
  const refusedByDeno = fencedFetcher("http://127.0.0.1:9000", () => {
    throw new Deno.errors.NotCapable('Requires net access to "127.0.0.1:9000"');
  });
  const denied = await assertRejects(
    () => refusedByDeno(new URL("http://127.0.0.1:9000/a"), {}),
    UnauthorizedError,
  );
  assertEquals(denied.code, "access.denied");
  const dropped = new TypeError("error sending request: connection reset");
  const dropping = fencedFetcher("http://127.0.0.1:9000", () => Promise.reject(dropped));
  const passedOn = await dropping(new URL("http://127.0.0.1:9000/a"), {}).then(
    () => null,
    (error: unknown) => error,
  );
  assertEquals(passedOn, dropped, "a dropped connection is the adapter's to read");
});
