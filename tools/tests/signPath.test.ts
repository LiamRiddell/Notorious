/**
 * @module
 * Tests for the SignPath adapter (tools/signPath.ts, ADR-0346), run against a fake service
 * (tools/tests/fakeSignPath.ts) so nothing reaches the network. The service works, and then it
 * and the network misbehave one way at a time: a wrong or revoked token, an unknown policy, a
 * busy service, a connection that drops or hangs, a request denied or failed, a time limit
 * passed, an address outside the organization, a download swapped, repacked, oversized or cut
 * short. Each time the result is a typed error or a signed build, the token is in no message and
 * no printed line, the unsigned files are untouched, and no staging folder is left behind.
 */
import { assert, assertEquals, assertInstanceOf, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import {
  FormatError,
  InvalidOperationError,
  IOError,
  LimitExceededError,
  NotFoundError,
  TimeoutError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import { PATH_ESCAPES } from "#test-kit";
import {
  refusalFor,
  reportedAnswer,
  SIGNPATH_API_ADDRESS,
  type SignPathOptions,
  signPathProvider,
  trustedAddress,
  UPLOAD_NAME,
} from "../signPath.ts";
import { DEFAULT_TIMEOUT_SECONDS, type SignPathSettings } from "../signPathSettings.ts";
import { zipArchive } from "../zipArchive.ts";
import { readZip } from "../zipReader.ts";
import {
  FAKE_ORGANIZATION,
  FAKE_REQUEST,
  FAKE_TOKEN,
  fakeSignPath,
  type FakeSignPathOptions,
  isSignedPe,
  makePe,
} from "./fakeSignPath.ts";

const NAMES = ["notorious.exe", "notorious.dll"];

const SETTINGS: SignPathSettings = {
  apiToken: FAKE_TOKEN,
  organizationId: FAKE_ORGANIZATION,
  projectSlug: "notorious",
  signingPolicySlug: "release-signing",
  timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
};

/**
 * What one run of the adapter did.
 */
interface Outcome {
  readonly error: Error | undefined;
  readonly reports: string[];
  readonly sleeps: number[];
  readonly build: string;
  readonly scratch: string;
  /**
   * The folder holding the run's own folder, so every climb a name can make stays inside it.
   */
  readonly sandbox: string;
  readonly before: Uint8Array[];
  readonly fake: ReturnType<typeof fakeSignPath>;
}

/**
 * Runs the adapter against a fake service in a fresh build folder with a clock that only moves
 * when the adapter sleeps.
 */
async function run(
  fakeOptions: FakeSignPathOptions = {},
  settings: Partial<SignPathSettings> = {},
  options: SignPathOptions = {},
): Promise<Outcome> {
  // A fresh build folder each run, so one run never sees another run's files.
  const sandbox = await Deno.makeTempDir({ prefix: "notorious-signpath-" });
  const root = join(sandbox, "run");
  await Deno.mkdir(root);
  // Two folders deep, so a name that climbs two levels out of the build folder lands in this
  // run's own folder, never in a folder of the machine that happens to hold an `x`.
  const build = join(root, "outer", "build folder");
  const scratch = join(root, "scratch");
  await Deno.mkdir(build, { recursive: true });
  await Deno.mkdir(scratch);
  await Deno.writeFile(join(build, "notorious.exe"), makePe(2000, 11));
  await Deno.writeFile(join(build, "notorious.dll"), makePe(6001, 12));
  const before = await Promise.all(NAMES.map((name) => Deno.readFile(join(build, name))));
  const fake = fakeSignPath(fakeOptions);
  const reports: string[] = [];
  const sleeps: number[] = [];
  let clock = 0;
  const provider = signPathProvider({ ...SETTINGS, ...settings }, {
    fetch: fake.send,
    sleep: (milliseconds) => {
      sleeps.push(milliseconds);
      clock += milliseconds;
      return Promise.resolve();
    },
    now: () => clock,
    pollMilliseconds: 1000,
    report: (line) => reports.push(line),
    ...options,
  });
  let error: Error | undefined;
  try {
    await provider.sign({
      buildFolder: build,
      scratchFolder: scratch,
      files: NAMES,
      label: "Notorious 0.15.0",
    });
  } catch (caught) {
    assert(caught instanceof Error);
    error = caught;
  }
  return { error, reports, sleeps, build, scratch, sandbox, before, fake };
}

/**
 * The paths under `folder`, at any depth, whose last part is one of `names`.
 */
async function namesUnder(folder: string, names: ReadonlySet<string>): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (names.has(entry.name)) found.push(path);
    if (entry.isDirectory) found.push(...await namesUnder(path, names));
  }
  return found;
}

/**
 * Asserts the unsigned files are exactly as they were and the scratch folder is empty.
 */
async function assertUntouched(outcome: Outcome): Promise<void> {
  const now = await Promise.all(NAMES.map((name) => Deno.readFile(join(outcome.build, name))));
  assertEquals(now, outcome.before);
  assertEquals([...Deno.readDirSync(outcome.scratch)], []);
}

/**
 * Asserts the token is in no message, no printed line and no request address.
 */
function assertNoToken(outcome: Outcome): void {
  const texts = [
    outcome.error?.message ?? "",
    String(outcome.error?.cause ?? ""),
    ...outcome.reports,
  ];
  for (const text of texts) assert(!text.includes(FAKE_TOKEN), `the token leaked into: ${text}`);
  for (const request of outcome.fake.requests) assert(!request.url.includes(FAKE_TOKEN));
}

Deno.test("signPath: a working service signs both files with one request, and says each step", async () => {
  const outcome = await run();
  assertEquals(outcome.error, undefined);
  for (const [index, name] of NAMES.entries()) {
    const signed = await Deno.readFile(join(outcome.build, name));
    assert(isSignedPe(signed), `${name} is signed`);
    // Past the headers, which signing changes, the file is the one sent.
    assertEquals(signed.subarray(512, 2000), outcome.before[index]?.subarray(512, 2000));
  }
  const [submit, ...looks] = outcome.fake.requests;
  assertEquals(submit?.method, "POST");
  assertEquals(
    submit?.url,
    `${SIGNPATH_API_ADDRESS}/v1/${FAKE_ORGANIZATION}/SigningRequests/SubmitWithArtifact`,
  );
  assertEquals(submit?.form?.["projectSlug"], "notorious");
  assertEquals(submit?.form?.["signingPolicySlug"], "release-signing");
  assertEquals(submit?.form?.["artifactConfigurationSlug"], undefined);
  assertStringIncludes(
    submit?.form?.["description"] ?? "",
    "Notorious 0.15.0; unsigned zip SHA-256 ",
  );
  const sentNames = (await readZip(submit?.artifact ?? new Uint8Array(), {
    maxEntries: 4,
    maxEntryBytes: 1 << 20,
    maxTotalBytes: 1 << 22,
  })).map((entry) => entry.name);
  assertEquals(sentNames, NAMES);
  assertEquals(looks.map((request) => request.method), ["GET", "GET", "GET"]);
  assertEquals(looks.map((request) => new URL(request.url).pathname.split("/").pop()), [
    FAKE_REQUEST,
    FAKE_REQUEST,
    "SignedArtifact",
  ]);
  for (const request of outcome.fake.requests) {
    assertEquals(request.headers["authorization"], `Bearer ${FAKE_TOKEN}`);
    assertEquals(request.redirect, "error", "redirects are refused");
    assertEquals(new URL(request.url).origin, "https://app.signpath.io");
  }
  assertEquals(outcome.sleeps, [1000]);
  assert(
    outcome.reports.some((line) => line.includes(FAKE_REQUEST) && line.includes("InProgress")),
  );
  assert(outcome.reports.some((line) => line.includes("Completed")));
  assertNoToken(outcome);
  assertEquals([...Deno.readDirSync(outcome.scratch)], []);
});

Deno.test("signPath: an artifact configuration slug is sent when named", async () => {
  const outcome = await run({}, { artifactConfigurationSlug: "windows-zip" });
  assertEquals(outcome.error, undefined);
  assertEquals(outcome.fake.requests[0]?.form?.["artifactConfigurationSlug"], "windows-zip");
  assertEquals(outcome.fake.requests[0]?.artifact === undefined, false);
  assertEquals(UPLOAD_NAME, "notorious-unsigned.zip");
});

Deno.test("signPath: a wrong or revoked token is an UnauthorizedError that names the variable and not the token", async () => {
  const outcome = await run({ token: "some-other-token-123456" });
  assertInstanceOf(outcome.error, UnauthorizedError);
  assertStringIncludes(outcome.error.message, "SIGNPATH_API_TOKEN");
  // The fake echoes the Authorization header it received in its answer; the message must not.
  assertNoToken(outcome);
  assertEquals(outcome.fake.requests.length, 1, "nothing else was sent after the refusal");
  await assertUntouched(outcome);
});

Deno.test("signPath: each refusal of the submit is the typed error for its status", async () => {
  // Each status the service can refuse with, and the class of error it must become.
  const cases: [number, string, new (...args: never[]) => Error][] = [
    [401, "unauthorized", UnauthorizedError],
    [403, "forbidden", UnauthorizedError],
    [404, "no such policy", NotFoundError],
    [413, "too big", LimitExceededError],
    [500, "boom", IOError],
    [418, "teapot", IOError],
  ];
  for (const [status, body, type] of cases) {
    const outcome = await run({ submitRefusal: { status, body } });
    assert(outcome.error instanceof type, `HTTP ${status}`);
    assertStringIncludes(outcome.error?.message ?? "", String(status));
    assertNoToken(outcome);
    await assertUntouched(outcome);
  }
  const unknown = await run({ submitRefusal: { status: 404, body: "" } });
  for (
    const name of [
      "SIGNPATH_ORGANIZATION_ID",
      "SIGNPATH_PROJECT_SLUG",
      "SIGNPATH_SIGNING_POLICY_SLUG",
    ]
  ) {
    assertStringIncludes(unknown.error?.message ?? "", name);
  }
});

Deno.test("signPath: what SignPath says is shown cleaned, short, and without the token", async () => {
  const echo = `bad ${FAKE_TOKEN}\r\nX-Injected: yes\u0000${"y".repeat(5000)}`;
  const outcome = await run({ submitRefusal: { status: 400, body: echo } });
  assertEquals(outcome.error?.name, "ArgumentError");
  assert(!outcome.error?.message.includes(FAKE_TOKEN));
  assert(!outcome.error?.message.includes("\r") && !outcome.error?.message.includes("\u0000"));
  assert((outcome.error?.message.length ?? 0) < 600, "the answer is cut");
  assertEquals(reportedAnswer(`a${FAKE_TOKEN}b`, [FAKE_TOKEN]), "a***b");
  assertEquals(reportedAnswer("", []), "");
  assertStringIncludes(String(refusalFor(400, "x", []).message), "HTTP 400");
});

Deno.test("signPath: a busy service is asked again, and a service that stays busy is an IOError", async () => {
  const slow = await run({ busyCalls: 2 });
  assertEquals(slow.error, undefined);
  assertEquals(
    slow.fake.requests.length,
    4 + 2,
    "two busy answers, then the submit, two looks and the download",
  );
  const stuck = await run({ busyCalls: 50 });
  assertInstanceOf(stuck.error, IOError);
  assertStringIncludes(stuck.error.message, "503");
  assertEquals(stuck.fake.requests.length, 4, "it gives up after four tries");
  await assertUntouched(stuck);
});

Deno.test("signPath: a connection that drops on the submit is not repeated, on a status call it is", async () => {
  const submit = await run({ networkError: "submit" });
  assertInstanceOf(submit.error, IOError);
  assertStringIncludes(submit.error.message, "could not be reached");
  assertEquals(
    submit.fake.requests.length,
    1,
    "a submit that may have arrived is never sent twice",
  );
  await assertUntouched(submit);
  const status = await run({ networkError: "status" });
  assertEquals(status.error, undefined, "one dropped status call is tried again");
  const download = await run({ networkError: "download" });
  assertEquals(download.error, undefined);
});

Deno.test("signPath: a denied, failed or canceled request is an InvalidOperationError that says so", async () => {
  const expected: Record<string, string> = {
    Denied: "an approver denied it",
    Failed: "could not sign it",
    Canceled: "canceled in SignPath",
  };
  for (const [status, words] of Object.entries(expected)) {
    const outcome = await run({ statuses: ["WaitingForApproval", status] });
    assertInstanceOf(outcome.error, InvalidOperationError);
    assertStringIncludes(outcome.error.message, FAKE_REQUEST);
    assertStringIncludes(outcome.error.message, words);
    assert(outcome.reports.some((line) => line.includes("WaitingForApproval")));
    assertEquals(
      outcome.fake.requests.at(-1)?.url.endsWith("SignedArtifact"),
      false,
      "nothing is downloaded",
    );
    await assertUntouched(outcome);
  }
});

Deno.test("signPath: a wait past the time allowed is a TimeoutError that says the request is still open", async () => {
  const outcome = await run({ statuses: ["InProgress"] }, { timeoutSeconds: 30 });
  assertInstanceOf(outcome.error, TimeoutError);
  assertStringIncludes(outcome.error.message, "30 seconds");
  assertStringIncludes(outcome.error.message, "SIGNPATH_TIMEOUT_SECONDS");
  assertStringIncludes(outcome.error.message, "still open");
  assert(
    outcome.sleeps.reduce((sum, value) => sum + value, 0) <= 31_000,
    "it did not wait past the limit",
  );
  await assertUntouched(outcome);
});

Deno.test("signPath: a call that hangs is stopped when the time left runs out", async () => {
  for (const hang of ["submit", "status", "download"] as const) {
    let calls = 0;
    // The clock says 20 ms are left once the first call starts, so the call's own limit is 20 ms.
    const outcome = await run({ hang }, { timeoutSeconds: 30 }, {
      now: () => (calls++ === 0 ? 0 : 29_980),
    });
    assertInstanceOf(outcome.error, TimeoutError, hang);
    assertStringIncludes(outcome.error.message, "did not finish in time");
    assertNoToken(outcome);
    await assertUntouched(outcome);
  }
});

Deno.test("signPath: an address outside the organization's signing requests is refused, and nothing is sent to it", async () => {
  const id = FAKE_REQUEST;
  const base = `https://app.signpath.io/Api/v1/${FAKE_ORGANIZATION}/SigningRequests`;
  const locations = [
    `https://evil.example/Api/v1/${FAKE_ORGANIZATION}/SigningRequests/${id}`,
    `https://app.signpath.io.evil.example/Api/v1/${FAKE_ORGANIZATION}/SigningRequests/${id}`,
    `http://app.signpath.io/Api/v1/${FAKE_ORGANIZATION}/SigningRequests/${id}`,
    `https://user:pass@app.signpath.io/Api/v1/${FAKE_ORGANIZATION}/SigningRequests/${id}`,
    `https://app.signpath.io:8443/Api/v1/${FAKE_ORGANIZATION}/SigningRequests/${id}`,
    `https://app.signpath.io/Api/v1/ffffffff-ffff-4fff-8fff-ffffffffffff/SigningRequests/${id}`,
    `${base}/${id}?redirect=https://evil.example`,
    `${base}/${id}#x`,
    `${base}/${id}/SignedArtifact`,
    `${base}/not-a-guid`,
    `${base}/${id}/../../../../Other`,
    `${base}/`,
    `${base}`,
    "//evil.example/x",
    "javascript:alert(1)",
    "",
    // A header cannot hold a NUL, so that escape cannot be sent as an address at all.
    ...PATH_ESCAPES.filter((escape) => !escape.includes("\u0000")),
  ];
  for (const location of locations) {
    const outcome = await run({ location });
    assert(outcome.error !== undefined, `refused: ${location}`);
    assert(
      outcome.error instanceof FormatError || outcome.error.name === "FormatError",
      `${location}: ${outcome.error.name}`,
    );
    assertEquals(outcome.fake.requests.length, 1, `only the submit was sent for ${location}`);
    assert(
      outcome.fake.requests.every((request) => new URL(request.url).host === "app.signpath.io"),
    );
    await assertUntouched(outcome);
  }
});

Deno.test("signPath: a signed artifact link outside this request is refused and not fetched", async () => {
  const base = `https://app.signpath.io/Api/v1/${FAKE_ORGANIZATION}/SigningRequests`;
  const links = [
    "https://evil.example/SignedArtifact",
    `${base}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/SignedArtifact`,
    `${base}/${FAKE_REQUEST}`,
    `${base}/${FAKE_REQUEST}/SignedArtifact?x=1`,
    `${base}/${FAKE_REQUEST}/SignedArtifact/extra`,
    null,
  ];
  for (const artifactLink of links) {
    const outcome = await run({ artifactLink });
    assertInstanceOf(outcome.error, FormatError, String(artifactLink));
    assert(outcome.fake.requests.every((request) => !request.url.includes("evil.example")));
    assert(!outcome.fake.requests.some((request) => request.url.endsWith("SignedArtifact")));
    await assertUntouched(outcome);
  }
});

Deno.test("signPath: an answer that is not a signing request is a FormatError", async () => {
  const bodies = [
    "",
    "not json",
    "[]",
    "null",
    JSON.stringify({ status: 7, isFinalStatus: true }),
    JSON.stringify({ status: "Completed" }),
    JSON.stringify({ isFinalStatus: true }),
    JSON.stringify({ status: "x".repeat(100), isFinalStatus: false }),
    "x".repeat(70_000),
  ];
  for (const statusBody of bodies) {
    const outcome = await run({ statusBody });
    assert(outcome.error !== undefined, statusBody.slice(0, 30));
    assert(
      outcome.error instanceof FormatError || outcome.error instanceof LimitExceededError,
      `${outcome.error.name} for ${statusBody.slice(0, 30)}`,
    );
    await assertUntouched(outcome);
  }
});

Deno.test("signPath: a request marked completed with no signed file is a FormatError", async () => {
  const statusBody = JSON.stringify({ status: "Completed", isFinalStatus: true });
  const outcome = await run({ statusBody });
  assertInstanceOf(outcome.error, FormatError);
  assertStringIncludes(outcome.error.message, "without a signed file");
});

Deno.test("signPath: a tampered download is refused whatever the tampering, and the build is left alone", async () => {
  // Each tampering builds a different signed zip; every one must be refused with the build untouched.
  const tampers: Record<string, NonNullable<FakeSignPathOptions["signedZip"]>> = {
    "the files unsigned": (submitted) => zipArchive([...submitted]),
    "one byte of code changed": (_, signed) =>
      zipArchive(signed.map((entry) => {
        const content = entry.content.slice();
        content[1000] = (content[1000] ?? 0) ^ 1;
        return { name: entry.name, content };
      })),
    "the dll replaced by another file": (_, signed) =>
      zipArchive(signed.map((entry) => ({
        name: entry.name,
        content: entry.name.endsWith("dll") ? makePe(6001, 77) : entry.content,
      }))),
    "an extra file": (_, signed) =>
      zipArchive([...signed, { name: "payload.exe", content: makePe(900, 3) }]),
    "a file missing": (_, signed) => zipArchive(signed.slice(0, 1)),
    "names in a folder": (_, signed) =>
      zipArchive(signed.map((entry) => ({ name: `bin/${entry.name}`, content: entry.content }))),
    "not a zip": () => Uint8Array.from(new TextEncoder().encode("<html>login</html>")),
    "a truncated zip": async (_, signed) => {
      const zip = await zipArchive(signed);
      return zip.slice(0, zip.length - 40);
    },
    "an empty answer": () => new Uint8Array(0),
  };
  for (const [what, signedZip] of Object.entries(tampers)) {
    const outcome = await run({ signedZip });
    assert(outcome.error !== undefined, `${what} is refused`);
    assertNoToken(outcome);
    await assertUntouched(outcome);
  }
});

Deno.test("signPath: a download declared too large is refused before it is read", async () => {
  const declared = await run({ downloadLength: 3 * 1024 * 1024 * 1024 });
  assertInstanceOf(declared.error, LimitExceededError);
  await assertUntouched(declared);
});

Deno.test("signPath: a name that tries to leave the folder in the signed zip cannot write outside it", async () => {
  const outcome = await run({
    signedZip: async (_, signed) => {
      const zip = await zipArchive(signed);
      // Replace "notorious.dll" with a same-length path that climbs out, in both headers.
      const text = new TextDecoder("latin1").decode(zip);
      const replaced = text.replaceAll("notorious.dll", "../../x/y.dll");
      return Uint8Array.from(replaced, (character) => character.charCodeAt(0));
    },
  });
  assert(outcome.error !== undefined);
  await assertUntouched(outcome);
  // Where the name would land from the staging folder (two levels up from it is the run's folder)
  // and from the build folder, however far it climbs: nothing named `x` or `y.dll` exists
  // anywhere in the sandbox, which holds every folder the climb can reach.
  // Each folder is stat'ed up to the sandbox and no higher: past it is the machine's own folder.
  const reach: ReadonlyArray<readonly [string, number]> = [[outcome.scratch, 2], [
    outcome.build,
    3,
  ]];
  for (const [folder, levels] of reach) {
    for (let up = 1; up <= levels; up++) {
      const climbed = join(folder, ...Array(up).fill(".."), "x");
      assertEquals(await Deno.stat(climbed).catch(() => "none"), "none", climbed);
    }
  }
  assertEquals(await namesUnder(outcome.sandbox, new Set(["x", "y.dll"])), []);
});

Deno.test("signPath: the provider names the token as a secret and describes itself without it", () => {
  const provider = signPathProvider(SETTINGS, { fetch: fakeSignPath().send });
  assertEquals(provider.name, "signpath");
  assertEquals(provider.secrets, [FAKE_TOKEN]);
  assert(!provider.description.includes(FAKE_TOKEN));
  assertStringIncludes(provider.description, "release-signing");
});

Deno.test("signPath: an address that is not https, or holds credentials, is refused when the provider is made", () => {
  for (
    const apiAddress of [
      "http://app.signpath.io/Api",
      "https://user:pw@app.signpath.io/Api",
      "ftp://x",
      "nonsense",
    ]
  ) {
    let refused = false;
    try {
      signPathProvider(SETTINGS, { apiAddress });
    } catch (error) {
      refused = error instanceof Error;
    }
    assert(refused, apiAddress);
  }
});

Deno.test("trustedAddress: relative addresses resolve under the organization, and look-alikes do not", () => {
  const root = new URL(`${SIGNPATH_API_ADDRESS}/v1/${FAKE_ORGANIZATION}/`);
  const relative = `/Api/v1/${FAKE_ORGANIZATION}/SigningRequests/${FAKE_REQUEST}`;
  assertEquals(trustedAddress(relative, root, "request").pathname, relative);
  assertEquals(
    trustedAddress(relative.toUpperCase().replace("/API/V1/", "/Api/v1/"), root, "request").host,
    "app.signpath.io",
  );
  const lookalike =
    `https://app.signpath.io/Api/v1/${FAKE_ORGANIZATION}x/SigningRequests/${FAKE_REQUEST}`;
  try {
    trustedAddress(lookalike, root, "request");
    assert(false, "a look-alike organization is refused");
  } catch (error) {
    assertInstanceOf(error, FormatError);
  }
});
