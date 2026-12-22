import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  cachedLookup,
  cacheKey,
  LICENSE_CACHE_FORMAT,
  LICENSE_CACHE_PATH,
  loadLicenseCache,
  MAX_CACHED_LICENSES,
  readLicenseCache,
  renderLicenseCache,
  saveLicenseCache,
} from "../licenseCache.ts";

/**
 * A lookup that answers from `licenses` and records every name it was asked for.
 */
function countingLookup(licenses: Record<string, string>) {
  const asked: string[] = [];
  const lookup = (name: string, version: string): Promise<string | undefined> => {
    asked.push(cacheKey(name, version));
    return Promise.resolve(Object.hasOwn(licenses, name) ? licenses[name] : undefined);
  };
  return { asked, lookup };
}

Deno.test("cacheKey joins a scoped or plain name and its version", () => {
  assertEquals(cacheKey("react", "19.0.0"), "react@19.0.0");
  assertEquals(cacheKey("@floating-ui/core", "1.8.0"), "@floating-ui/core@1.8.0");
});

Deno.test("renderLicenseCache sorts its keys and reads back the same answers", () => {
  const answers = new Map([["zod@3.0.0", "MIT"], ["@std/x@1.0.0", "MIT"], ["a@1.0.0", "ISC"]]);
  const rendered = renderLicenseCache(answers);
  assert(rendered.endsWith("}\n"));
  assertEquals(Object.keys(JSON.parse(rendered).licenses), [
    "@std/x@1.0.0",
    "a@1.0.0",
    "zod@3.0.0",
  ]);
  assertEquals(readLicenseCache(rendered), answers);
  // Boundary: no answers is a cache of none, not a missing one.
  assertEquals(readLicenseCache(renderLicenseCache(new Map())), new Map());
});

Deno.test("cachedLookup asks only for a version it does not hold and keeps what it learns", async () => {
  const answers = new Map([["kept@1.0.0", "MIT"]]);
  const { asked, lookup } = countingLookup({ fresh: "Apache-2.0", kept: "SSPL-1.0" });
  const cached = cachedLookup(answers, lookup);
  assertEquals(await cached("kept", "1.0.0"), "MIT");
  assertEquals(await cached("fresh", "2.0.0"), "Apache-2.0");
  assertEquals(await cached("fresh", "2.0.0"), "Apache-2.0");
  assertEquals(asked, ["fresh@2.0.0"]);
  assertEquals(answers.get("fresh@2.0.0"), "Apache-2.0");
});

Deno.test("cachedLookup keeps no answer for a version that names no license", async () => {
  const answers = new Map<string, string>();
  const { asked, lookup } = countingLookup({});
  const cached = cachedLookup(answers, lookup);
  assertEquals(await cached("missing", "1.0.0"), undefined);
  assertEquals(await cached("missing", "1.0.0"), undefined);
  assertEquals(asked.length, 2);
  assertEquals(answers.size, 0);
});

Deno.test("cachedLookup passes a failed lookup on and keeps nothing for it", async () => {
  const answers = new Map<string, string>();
  const cached = cachedLookup(answers, () => Promise.reject(new RangeError("offline")));
  await assertRejects(() => cached("x", "1.0.0"), RangeError, "offline");
  assertEquals(answers.size, 0);
});

Deno.test("readLicenseCache reads text cut short, of another format or not JSON as empty", () => {
  const whole = renderLicenseCache(new Map([["a@1.0.0", "MIT"]]));
  for (
    const raw of [
      "",
      whole.slice(0, whole.length / 2),
      "null",
      "[]",
      JSON.stringify({ format: LICENSE_CACHE_FORMAT + 1, licenses: { "a@1.0.0": "MIT" } }),
      JSON.stringify({ licenses: { "a@1.0.0": "MIT" } }),
      JSON.stringify({ format: LICENSE_CACHE_FORMAT, licenses: { "a@1.0.0": 1 } }),
      JSON.stringify({ format: LICENSE_CACHE_FORMAT, licenses: ["MIT"] }),
      ...TEXT_EDGES,
    ]
  ) {
    assertEquals(readLicenseCache(raw), new Map(), JSON.stringify(raw).slice(0, 80));
  }
});

Deno.test("readLicenseCache: hostile: a key that is not a package version is refused whole", () => {
  for (
    const key of [
      "no-version",
      "../escape@1.0.0",
      "a@1.0.0\n",
      "a b@1.0.0",
      "<script>@1.0.0",
      "а@1.0.0",
      `${"a".repeat(215)}@1.0.0`,
    ]
  ) {
    const raw = JSON.stringify({ format: LICENSE_CACHE_FORMAT, licenses: { [key]: "MIT" } });
    assertEquals(readLicenseCache(raw), new Map(), key);
  }
  const oversized = JSON.stringify({
    format: LICENSE_CACHE_FORMAT,
    licenses: { "a@1.0.0": "M".repeat(1_001) },
  });
  assertEquals(readLicenseCache(oversized), new Map());
});

Deno.test("readLicenseCache: hostile: a cache over its limit is refused, not read", () => {
  const licenses = Object.fromEntries(
    Array.from({ length: MAX_CACHED_LICENSES + 1 }, (_, index) => [`p${index}@1.0.0`, "MIT"]),
  );
  const raw = JSON.stringify({ format: LICENSE_CACHE_FORMAT, licenses });
  assertEquals(readLicenseCache(raw).size, 0);
});

Deno.test("license cache: hostile: prototype names never reach a prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(
        readLicenseCache(`{"format":${LICENSE_CACHE_FORMAT},"licenses":{"${word}":"MIT"}}`),
        new Map(),
        word,
      );
      assertEquals(
        readLicenseCache(`{"format":1,"licenses":{},"${word}":{"x@1.0.0":"MIT"}}`).size,
        0,
      );
      // A package named like a prototype word is an ordinary name once its version is added.
      const answers = new Map([[`${word}@1.0.0`, "MIT"]]);
      assertEquals(readLicenseCache(renderLicenseCache(answers)), answers, word);
    }
    // A key that is not a package version is left out when the cache is written.
    assertEquals(readLicenseCache(renderLicenseCache(new Map([["__proto__", "MIT"]]))), new Map());
  });
});

Deno.test("saveLicenseCache and loadLicenseCache keep the answers under .cache, whole", async () => {
  const root = await Deno.makeTempDir();
  try {
    assertEquals(await loadLicenseCache(root), new Map());
    const answers = new Map([["a@1.0.0", "MIT"], ["@scope/b@2.0.0", "(MIT OR Apache-2.0)"]]);
    await saveLicenseCache(root, answers);
    assertEquals(await loadLicenseCache(root), answers);
    // The half-written file is moved into place, so none is left beside it.
    const names = [];
    for await (const entry of Deno.readDir(join(root, ".cache"))) names.push(entry.name);
    assertEquals(names, ["licenses.json"]);
    // A cache a quit cut short is read as empty and looked up again.
    await Deno.writeTextFile(join(root, LICENSE_CACHE_PATH), '{"format":1,"licen');
    assertEquals(await loadLicenseCache(root), new Map());
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("loadLicenseCache passes on a failure other than a missing file", async () => {
  const root = await Deno.makeTempDir();
  try {
    // A folder where the file should be cannot be read as text, which is not a missing cache.
    await Deno.mkdir(join(root, LICENSE_CACHE_PATH), { recursive: true });
    await assertRejects(() => loadLicenseCache(root));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
