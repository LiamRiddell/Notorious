/**
 * The storage backends a person adds in Settings, Storage (#1424, ADR-0333): what the form sends
 * and how each field is refused (a look-alike host, credentials in the address, script-shaped and
 * oversized text), the view the page is shown, which has no field for a credential or the key,
 * and the sync worker's network grant, which names only the hosts the person added and has not
 * paused.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { check } from "@notorious/validation";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  ADD_STORAGE_BACKEND,
  MAX_SECRET_LENGTH,
  readRemoteEndpoint,
  STORAGE_BACKEND_VIEW,
  STORAGE_PROBE_OUTCOME,
  STORAGE_STATES,
  STORAGE_VIEW,
  storageCredentials,
  storageFence,
  storageProblem,
  syncNetGrant,
} from "../module.ts";

const S3 = {
  kind: "s3",
  endpoint: "https://s3.eu-west-1.amazonaws.com",
  region: "eu-west-1",
  bucket: "team-notes",
  user: "AKIAEXAMPLE",
  secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
} as const;

const DAV = {
  kind: "webdav",
  endpoint: "https://cloud.example.com/remote.php/dav/files/alex/Notorious/",
  user: "alex",
  secret: "app password with spaces",
} as const;

Deno.test("storage backend: an S3 bucket and a WebDAV folder as given are added", () => {
  assertEquals(storageProblem(S3), null);
  assertEquals(storageProblem(DAV), null);
  assert(check(ADD_STORAGE_BACKEND, S3).ok);
  assert(check(ADD_STORAGE_BACKEND, DAV).ok);
  // A MinIO on this computer is the one plain http address.
  assertEquals(storageProblem({ ...S3, endpoint: "http://127.0.0.1:9000" }), null);
  assertEquals(storageProblem({ ...S3, syncKey: "A".repeat(43) }), null);
});

Deno.test("storage backend: an S3 bucket needs its region and bucket, a host alone", () => {
  const { region: _region, ...noRegion } = S3;
  const { bucket: _bucket, ...noBucket } = S3;
  assert(storageProblem(noRegion)?.includes("region"));
  assert(storageProblem(noBucket)?.includes("bucket"));
  assert(storageProblem({ ...S3, bucket: "192.168.1.10" })?.includes("bucket"), "IP-shaped");
  assert(storageProblem({ ...S3, bucket: "Team_Notes" })?.includes("bucket"));
  assert(storageProblem({ ...S3, endpoint: `${S3.endpoint}/team-notes` })?.includes("path"));
  assert(storageProblem({ ...S3, kind: "ftp" })?.includes("not known"));
});

Deno.test("storage backend: hostile: a look-alike host, credentials in the address and plain http are refused", () => {
  const refused = [
    // A Cyrillic a in the provider's domain.
    "https://s3.\u0430mazonaws.com",
    "https://s3-amazonaws.com",
    "https://amazonaws.com.example.net",
    "https://AKIA:secret@s3.amazonaws.com",
    "https://user@cloud.example.com",
    "http://cloud.example.com",
    "https://cloud.example.com/?X-Amz-Signature=abc",
    "https://cloud.example.com/#x",
    "https://cloud.example.com/%2e%2e/",
    "javascript:alert(1)",
    "file:///C:/Windows",
  ];
  for (const endpoint of refused) {
    const problem = storageProblem({ ...DAV, endpoint });
    assert(problem !== null, endpoint);
    // The refusal never repeats the address, which may hold a secret.
    assertFalse(problem.includes("secret@"), endpoint);
    assertFalse(problem.includes("AKIA"), endpoint);
    assertEquals(storageFence("webdav", endpoint), null, endpoint);
  }
  assertEquals(
    storageProblem({ ...DAV, endpoint: "https://AKIA:secret@cloud.example.com/" }),
    "The endpoint holds a user name or password; give credentials apart from the address.",
  );
});

Deno.test("storage backend: hostile: script-shaped, oversized and invisible text is refused by the schema", () => {
  for (const text of TEXT_EDGES) {
    for (const field of ["endpoint", "region", "bucket", "user"]) {
      const read = check(ADD_STORAGE_BACKEND, { ...S3, [field]: text });
      const fits = field === "user" && /^[^\p{Cc}:]+$/u.test(text) && text.length <= 256;
      if (field === "endpoint" && text.length > 0 && text.length <= 2048) continue;
      if (!fits) assertFalse(read.ok, `${field}: ${JSON.stringify(text.slice(0, 20))}`);
    }
    // Whatever the schema lets through, the problem check refuses what is not an address.
    if (text.length > 0 && text.length <= 2048) {
      assert(storageProblem({ ...S3, endpoint: text }) !== null, JSON.stringify(text.slice(0, 20)));
    }
  }
  assertFalse(check(ADD_STORAGE_BACKEND, { ...DAV, secret: "x".repeat(1_025) }).ok, "oversized");
  assertFalse(check(ADD_STORAGE_BACKEND, { ...DAV, endpoint: "h".repeat(2_049) }).ok);
  assertFalse(check(ADD_STORAGE_BACKEND, { ...DAV, secret: "line\nbreak" }).ok);
  assertFalse(check(ADD_STORAGE_BACKEND, { ...DAV, user: "al:ex" }).ok, "a colon ends a user");
  assertFalse(check(ADD_STORAGE_BACKEND, { ...S3, syncKey: "short" }).ok);
  for (const word of PROTOTYPE_WORDS) {
    assertFalse(check(ADD_STORAGE_BACKEND, { ...S3, [word]: "x" }).ok, word);
    assertFalse(check(ADD_STORAGE_BACKEND, { ...S3, kind: word }).ok, word);
  }
});

Deno.test("storage backend: hostile: a refused credential is never repeated", () => {
  const secret = "SECRET\u0007bell";
  const read = check(ADD_STORAGE_BACKEND, { ...DAV, secret });
  assert(!read.ok && !read.problem.message.includes("SECRET"));
  const s3 = storageProblem({ ...S3, secret: "has space SECRET" });
  assert(s3 !== null && !s3.includes("SECRET"));
  const access = storageProblem({ ...S3, user: "AKIA\u0430SECRET" });
  assert(access !== null && !access.includes("SECRET"));
});

Deno.test("storage backend: credentials too long to keep together are refused before Credential Manager", () => {
  // A password of quotes doubles when written as JSON.
  const problem = storageProblem({ ...DAV, user: "u".repeat(256), secret: '"'.repeat(600) });
  assert(problem?.includes("too long"));
  assert(storageCredentials("u", "p").length < MAX_SECRET_LENGTH);
  assertEquals(JSON.parse(storageCredentials("alex", 'pa"ss')), { user: "alex", secret: 'pa"ss' });
});

Deno.test("storage view: no field could hold a credential or the key", () => {
  // A backend as listed reads, and the same with any field that could carry a secret does not.
  const backend = {
    id: "01JB8Q00000000000000000ST1",
    kind: "s3",
    endpoint: S3.endpoint,
    region: S3.region,
    bucket: S3.bucket,
    paused: false,
    status: { state: "refused", reason: "The bucket refused the access key.", at: null },
  };
  assert(check(STORAGE_BACKEND_VIEW, backend).ok);
  for (const extra of ["secret", "user", "syncKey", "key", "password"]) {
    assertFalse(check(STORAGE_BACKEND_VIEW, { ...backend, [extra]: "x" }).ok, extra);
  }
  assertFalse(check(STORAGE_VIEW, { available: true, keyKept: true, backends: [], key: "k" }).ok);
  assertEquals([...STORAGE_STATES], [
    "waiting",
    "reached",
    "syncing",
    "synced",
    "offline",
    "refused",
    "paused",
  ]);
  assertFalse(check(STORAGE_PROBE_OUTCOME, { ok: false, state: "lost", reason: null }).ok);
});

Deno.test("sync grant: the hosts the person added and has not paused, each once, and nothing else", () => {
  const grant = syncNetGrant([
    { kind: "s3", endpoint: "https://s3.eu-west-1.amazonaws.com", paused: false },
    { kind: "webdav", endpoint: DAV.endpoint, paused: false },
    { kind: "webdav", endpoint: "https://cloud.example.com/other/", paused: false },
    { kind: "s3", endpoint: "http://127.0.0.1:9000", paused: false },
    { kind: "s3", endpoint: "https://paused.example.com", paused: true },
    // A setting that is not an address adds nothing, so it can never widen the grant.
    { kind: "s3", endpoint: "https://s3.\u0430mazonaws.com", paused: false },
    { kind: "webdav", endpoint: "*", paused: false },
  ]);
  assertEquals(grant, [
    "127.0.0.1:9000",
    "cloud.example.com:443",
    "s3.eu-west-1.amazonaws.com:443",
  ]);
  assertEquals(syncNetGrant([]), []);
  assertEquals(storageFence("s3", "https://minio.example.com:9443"), "minio.example.com:9443");
});

Deno.test("remote endpoint: the protocol's rules answer the address, its path ending in a slash", () => {
  const read = readRemoteEndpoint("https://cloud.example.com/dav", { allowPath: true });
  assert(!("problem" in read));
  assertEquals(read.url.href, "https://cloud.example.com/dav/");
  assertFalse(read.loopback);
  const refused = readRemoteEndpoint("https://cloud.example.com/dav", { allowPath: false });
  assert("problem" in refused && refused.problem === "has_path");
});
