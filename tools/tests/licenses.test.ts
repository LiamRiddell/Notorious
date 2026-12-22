import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { FormatError, IOError, TimeoutError } from "@notorious/validation/errors";
import {
  checkedLicense,
  checkLicenses,
  isCompatible,
  licenseOf,
  lockedPackages,
  npmLicense,
  splitKey,
  stopAfterFailure,
} from "../licenses.ts";
import { cachedLookup } from "../licenseCache.ts";
import { MAX_REGISTRY_ANSWER } from "../packageNotices.ts";

Deno.test("isCompatible accepts permissive and copyleft-compatible licenses", () => {
  for (
    const id of ["MIT", "Apache-2.0", "BSD-3-Clause", "ISC", "MPL-2.0", "AGPL-3.0-only", "GPL-3.0+"]
  ) {
    assert(isCompatible(id), id);
  }
});

Deno.test("isCompatible refuses incompatible, unknown and empty licenses", () => {
  for (
    const id of [
      "GPL-2.0-only",
      "SSPL-1.0",
      "BUSL-1.1",
      "UNLICENSED",
      "SEE LICENSE IN LICENSE",
      "",
      " ",
      "mit",
    ]
  ) {
    assert(!isCompatible(id), id);
  }
  for (const word of PROTOTYPE_WORDS) assert(!isCompatible(word), word);
});

Deno.test("isCompatible reads OR as either and AND as both", () => {
  assert(isCompatible("(MIT OR GPL-2.0-only)"));
  assert(!isCompatible("MIT AND SSPL-1.0"));
  assert(isCompatible("MIT AND Apache-2.0"));
});

Deno.test("splitKey reads scoped, plain and peer-suffixed lock keys", () => {
  assertEquals(splitKey("@std/path@1.1.6"), { name: "@std/path", version: "1.1.6" });
  assertEquals(splitKey("react-dom@19.0.0_react@19.0.0"), { name: "react-dom", version: "19.0.0" });
  assertEquals(splitKey("nonsense"), undefined);
});

Deno.test("lockedPackages lists both registries and ignores anything malformed", () => {
  const lock = {
    version: "5",
    jsr: { "@std/path@1.1.6": {} },
    npm: { "loro-crdt@1.16.4": {}, "x": {} },
  };
  assertEquals(lockedPackages(lock).map((locked) => `${locked.registry}:${locked.name}`), [
    "npm:loro-crdt",
    "jsr:@std/path",
  ]);
  assertEquals(lockedPackages(null), []);
  assertEquals(lockedPackages({ npm: "nope" }), []);
});

Deno.test("checkLicenses names each failing package and trusts only checked JSR scopes", async () => {
  const lookup = (name: string) => Promise.resolve({ ok: "MIT", bad: "SSPL-1.0" }[name]);
  const problems = await checkLicenses(
    [
      { registry: "npm", name: "ok", version: "1.0.0" },
      { registry: "npm", name: "bad", version: "1.0.0" },
      { registry: "npm", name: "missing", version: "1.0.0" },
      { registry: "jsr", name: "@std/path", version: "1.0.0" },
      { registry: "jsr", name: "@rogue/x", version: "1.0.0" },
    ],
    lookup,
  );
  assertEquals(problems.length, 3);
  assert(problems[0]?.includes("SSPL-1.0 is not compatible"));
  assert(problems[1]?.includes("no license found"));
  assert(problems[2]?.includes("@rogue has not been checked"));
});

Deno.test("licenseOf reads an SPDX expression or an older entry's license object", () => {
  assertEquals(licenseOf({ name: "x", license: "MIT" }), "MIT");
  assertEquals(licenseOf({ license: { type: "ISC", url: "https://example.com" } }), "ISC");
  assertEquals(licenseOf({ license: "(MIT OR Apache-2.0)" }), "(MIT OR Apache-2.0)");
  // Boundary: an empty expression is read, and isCompatible refuses it.
  assertEquals(licenseOf({ license: "" }), "");
  assert(!isCompatible(""));
});

Deno.test("licenseOf answers undefined for an entry with no license in a known form", () => {
  for (
    const entry of [
      null,
      "MIT",
      [],
      {},
      { license: 1 },
      { license: ["MIT"] },
      { license: { type: 1 } },
      { license: { name: "MIT" } },
      { license: "M".repeat(1_001) },
      { license: "MIT\uD800" },
    ]
  ) {
    assertEquals(licenseOf(entry), undefined, JSON.stringify(entry));
  }
});

Deno.test("licenseOf: hostile: an inherited or smuggled license is never read", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(licenseOf(Object.create({ license: "MIT" })), undefined);
    assertEquals(licenseOf(JSON.parse('{"__proto__":{"license":"MIT"}}')), undefined);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(licenseOf({ license: { [word]: "MIT" } }), undefined, word);
    }
  });
});

Deno.test("lockedPackages: hostile: a section that is not a plain object lists nothing", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(lockedPackages(Object.create({ npm: { "x@1.0.0": {} } })), []);
    assertEquals(lockedPackages({ npm: ["x@1.0.0"] }), []);
    assertEquals(lockedPackages(JSON.parse('{"npm":{"__proto__":{"x@1.0.0":{}}}}')), []);
    // A malformed section is skipped without losing the other one.
    const kept = lockedPackages({ npm: "nope", jsr: { "@std/path@1.1.6": {} } });
    assertEquals(kept.map((locked) => `${locked.registry}:${locked.name}`), ["jsr:@std/path"]);
  });
});

/**
 * A registry that answers every request with `answer`, recording the addresses asked for.
 */
function fakeRegistry(answer: () => Response | Promise<Response>) {
  const asked: string[] = [];
  const fetcher = (address: string, signal: AbortSignal): Promise<Response> => {
    asked.push(address);
    assert(signal instanceof AbortSignal);
    return Promise.resolve(answer());
  };
  return { asked, fetcher };
}

Deno.test("npmLicense reads the license from the version's entry, with a scope escaped", async () => {
  const { asked, fetcher } = fakeRegistry(() => Response.json({ license: "MIT" }));
  assertEquals(await npmLicense("@scope/name", "1.2.3", fetcher), "MIT");
  assertEquals(asked, ["https://registry.npmjs.org/@scope%2Fname/1.2.3"]);
});

Deno.test("npmLicense answers undefined for a version the registry does not have", async () => {
  const { fetcher } = fakeRegistry(() => new Response("Not Found", { status: 404 }));
  assertEquals(await npmLicense("gone", "1.0.0", fetcher), undefined);
});

Deno.test("npmLicense names the package when the registry cannot be reached or fails", async () => {
  const offline = (): Promise<Response> => Promise.reject(new TypeError("dns error"));
  const error = await assertRejects(() => npmLicense("left-pad", "1.3.0", offline), IOError);
  assert(error.message.includes("could not be reached for left-pad@1.3.0"), error.message);
  const timedOut = (): Promise<Response> =>
    Promise.reject(new DOMException("signal timed out", "TimeoutError"));
  const late = await assertRejects(() => npmLicense("slow", "1.0.0", timedOut), TimeoutError);
  assert(late.message.includes("slow@1.0.0"), late.message);
  const { fetcher } = fakeRegistry(() => new Response("busy", { status: 503 }));
  const busy = await assertRejects(() => npmLicense("busy", "2.0.0", fetcher), IOError);
  assert(busy.message.includes("answered 503 for busy@2.0.0"), busy.message);
});

Deno.test("npmLicense: hostile: an answer that is not JSON or is oversized is refused", async () => {
  const garbled = fakeRegistry(() => new Response("<html>"));
  const notJson = await assertRejects(() => npmLicense("x", "1.0.0", garbled.fetcher), FormatError);
  assert(notJson.message.includes("x@1.0.0"), notJson.message);
  const huge = fakeRegistry(() =>
    new Response("{}", { headers: { "content-length": String(MAX_REGISTRY_ANSWER + 1) } })
  );
  await assertRejects(() => npmLicense("x", "1.0.0", huge.fetcher), FormatError);
  // A failure the check does not expect is passed on as it is, never reported as offline.
  const broken = (): Promise<Response> => Promise.reject(new RangeError("bug"));
  await assertRejects(() => npmLicense("x", "1.0.0", broken), RangeError, "bug");
});

Deno.test("checkLicenses reports an unreachable registry as a problem naming the package", async () => {
  const lookup = (name: string) =>
    name === "down"
      ? Promise.reject(new IOError({ message: "the npm registry could not be reached for down" }))
      : Promise.resolve("MIT");
  const problems = await checkLicenses(
    [
      { registry: "npm", name: "fine", version: "1.0.0" },
      { registry: "npm", name: "down", version: "1.0.0" },
    ],
    lookup,
  );
  assertEquals(problems.length, 1);
  assert(problems[0]?.startsWith("npm:down@1.0.0: the npm registry could not be reached"));
  assert(problems[0]?.includes("check the connection and run again"));
});

Deno.test("checkLicenses passes on a failure that is not a lookup failure", async () => {
  const lookup = () => Promise.reject(new RangeError("bug"));
  await assertRejects(
    () => checkLicenses([{ registry: "npm", name: "x", version: "1.0.0" }], lookup),
    RangeError,
  );
});

Deno.test("stopAfterFailure stops asking a registry that is down, and says why", async () => {
  let calls = 0;
  const lookup = stopAfterFailure(() => {
    calls += 1;
    return Promise.reject(new TimeoutError({ message: "the npm registry did not answer" }));
  });
  await assertRejects(() => lookup("a", "1.0.0"), TimeoutError);
  const later = await assertRejects(() => lookup("b", "1.0.0"), IOError);
  assert(later.message.includes("not looked up, since the npm registry did not answer"));
  assertEquals(calls, 1);
});

Deno.test("stopAfterFailure keeps asking while lookups succeed, and passes on a bug", async () => {
  let calls = 0;
  const working = stopAfterFailure(() => Promise.resolve(`MIT-${(calls += 1)}`));
  assertEquals(await working("a", "1.0.0"), "MIT-1");
  assertEquals(await working("b", "1.0.0"), "MIT-2");
  const buggy = stopAfterFailure(() => Promise.reject(new RangeError("bug")));
  await assertRejects(() => buggy("a", "1.0.0"), RangeError);
  // A bug is not a registry that is down, so the next lookup is still asked.
  await assertRejects(() => buggy("b", "1.0.0"), RangeError);
});

Deno.test("checkLicenses with the cache and a registry that is down: every uncached package is named, the cached pass", async () => {
  const answers = new Map([["cached@1.0.0", "MIT"]]);
  let calls = 0;
  const offline = (): Promise<Response> => {
    calls += 1;
    return Promise.reject(new TypeError("network unreachable"));
  };
  const lookup = cachedLookup(
    answers,
    stopAfterFailure((name, version) => npmLicense(name, version, offline)),
  );
  const problems = await checkLicenses(
    [
      { registry: "npm", name: "cached", version: "1.0.0" },
      { registry: "npm", name: "new-one", version: "1.0.0" },
      { registry: "npm", name: "new-two", version: "2.0.0" },
    ],
    lookup,
  );
  assertEquals(calls, 1);
  assertEquals(problems.length, 2);
  assert(problems[0]?.startsWith("npm:new-one@1.0.0: the npm registry could not be reached"));
  assert(problems[1]?.startsWith("npm:new-two@2.0.0: not looked up, since"));
});

Deno.test("npmLicense names the package when the connection drops while the entry streams", async () => {
  const dropped = fakeRegistry(() =>
    new Response(
      new ReadableStream({
        pull: (controller) => controller.error(new TypeError("connection reset")),
      }),
    )
  );
  const error = await assertRejects(() => npmLicense("cut", "1.0.0", dropped.fetcher), IOError);
  assert(error.message.includes("connection was lost") && error.message.includes("cut@1.0.0"));
});

Deno.test("npmLicense names the package when the time runs out while the entry streams", async () => {
  // `fetch` errors the body with the signal's TimeoutError once the headers are in.
  const stalled = fakeRegistry(() =>
    new Response(
      new ReadableStream({
        pull: (controller) =>
          controller.error(new DOMException("signal timed out", "TimeoutError")),
      }),
    )
  );
  const late = await assertRejects(
    () => npmLicense("drip", "1.0.0", stalled.fetcher),
    TimeoutError,
  );
  assert(late.message.includes("did not answer for drip@1.0.0"), late.message);
  const problems = await checkLicenses(
    [{ registry: "npm", name: "drip", version: "1.0.0" }],
    stopAfterFailure((name, version) => npmLicense(name, version, stalled.fetcher)),
  );
  assertEquals(problems.length, 1);
  assert(problems[0]?.startsWith("npm:drip@1.0.0: the npm registry did not answer"));
});

Deno.test("npmLicense: hostile: a version shaped like a path or a query stays one segment", async () => {
  const { asked, fetcher } = fakeRegistry(() => Response.json({ license: "MIT" }));
  await npmLicense("x", "../../-/user?evil=1#y", fetcher);
  assertEquals(asked, ["https://registry.npmjs.org/x/..%2F..%2F-%2Fuser%3Fevil%3D1%23y"]);
});

Deno.test("checkLicenses advises a later run for a malformed answer, not the connection", async () => {
  const lookup = () => Promise.reject(new FormatError({ message: "the entry is not JSON" }));
  const [problem] = await checkLicenses([{ registry: "npm", name: "x", version: "1.0.0" }], lookup);
  assertEquals(problem, "npm:x@1.0.0: the entry is not JSON; run again later");
});

Deno.test("licenses: a package naming no license passes only with the one read by hand (#1263)", async () => {
  const none = () => Promise.resolve(undefined);
  // khroma 2.1.0 ships an MIT license file but its entry names none.
  assertEquals(checkedLicense("khroma", "2.1.0"), "MIT");
  assertEquals(
    await checkLicenses([{ registry: "npm", name: "khroma", version: "2.1.0" }], none),
    [],
  );
  // Another version, another package or a prototype word is read again, by hand.
  for (const [name, version] of [["khroma", "2.2.0"], ["kroma", "2.1.0"], ["__proto__", "1"]]) {
    assertEquals(checkedLicense(name ?? "", version ?? ""), undefined);
    const [problem] = await checkLicenses(
      [{ registry: "npm", name: name ?? "", version: version ?? "" }],
      none,
    );
    assert(problem?.endsWith("no license found"), problem);
  }
  // A license the registry names wins over the one read by hand.
  const [refused] = await checkLicenses(
    [{ registry: "npm", name: "khroma", version: "2.1.0" }],
    () => Promise.resolve("EPL-2.0"),
  );
  assert(refused?.includes("EPL-2.0"), refused);
});
