/**
 * @module
 * The page-storage gate (ADR-0289): page storage named in code or in a string is a finding, a
 * comment is not, the two allow-listed files pass, tests are not read, and the repository itself
 * holds no use outside the allow-list. Hostile: look-alike text, a name after a `//` inside a
 * string, CRLF lines, an empty file, spacing around `document.cookie`.
 */
import { assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { ALLOWED, checkPageStorage, readsPath, storageNames } from "../pageStorageGate.ts";

Deno.test("page storage: every name is found in code and in strings, with its line", () => {
  const source = [
    'const a = localStorage.getItem("x");',
    'const b = Reflect.get(globalThis, "sessionStorage");',
    "const c = window.indexedDB.open('db');",
    "const d = document . cookie;",
    "const e = openDatabase;",
  ].join("\n");
  assertEquals(storageNames(source), [
    { line: 1, name: "localStorage" },
    { line: 2, name: "sessionStorage" },
    { line: 3, name: "indexedDB" },
    { line: 4, name: "document . cookie" },
    { line: 5, name: "openDatabase" },
  ]);
});

Deno.test("page storage: comments and look-alikes are not findings", () => {
  const source = [
    "// localStorage is lost at each start",
    "/**",
    " * sessionStorage, indexedDB and document.cookie are named here only",
    " */",
    "const a = 1; // localStorage again",
    "const mylocalStorage = 1; const localStorages = 2; const indexedDBs = 3;",
    "const cookie = document.cookies;",
  ].join("\n");
  assertEquals(storageNames(source), []);
});

Deno.test("hostile: a name after // inside a string, CRLF lines and an empty file", () => {
  assertEquals(storageNames('const a = "http://x"; localStorage.clear();'), [
    { line: 1, name: "localStorage" },
  ]);
  assertEquals(storageNames("const a = 1;\r\nconst b = localStorage;\r\n"), [
    { line: 2, name: "localStorage" },
  ]);
  assertEquals(storageNames(""), []);
});

Deno.test("page storage: only non-test source of the packages, apps and Storybook is read", () => {
  assertEquals(readsPath("packages/app/src/a.ts"), true);
  assertEquals(readsPath("packages/app/src/a.tsx"), true);
  assertEquals(readsPath("apps/desktop/main.ts"), true);
  assertEquals(readsPath("storybook/harness/a.tsx"), true);
  assertEquals(readsPath("packages/app/tests/a.ts"), false);
  assertEquals(readsPath("packages/app/src/a.test.ts"), false);
  assertEquals(readsPath("packages/app/src/a.md"), false);
  assertEquals(readsPath("tools/a.ts"), false);
});

Deno.test("page storage: a file that uses it is a finding, an allow-listed file is not", async () => {
  const root = await Deno.makeTempDir();
  try {
    const src = join(root, "packages", "app", "src");
    await Deno.mkdir(src, { recursive: true });
    await Deno.writeTextFile(join(src, "bad.ts"), "export const x = localStorage;\n");
    await Deno.writeTextFile(join(src, "legacyPageStorage.ts"), "export const x = localStorage;\n");
    await Deno.writeTextFile(join(src, "fine.ts"), "export const x = 1;\n");
    assertEquals(await checkPageStorage(root), [
      { file: "packages/app/src/bad.ts", line: 1, name: "localStorage" },
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("page storage: a file that keeps the page's requests is a finding (ADR-0703)", async () => {
  const root = await Deno.makeTempDir();
  try {
    const src = join(root, "packages", "app", "src");
    await Deno.mkdir(src, { recursive: true });
    for (const name of ["pendingRequests.ts", "bridge.ts"]) {
      await Deno.writeTextFile(join(src, name), "export const x = globalThis.sessionStorage;\n");
    }
    const found = (await checkPageStorage(root)).map((finding) => finding.file).sort();
    assertEquals(found, ["packages/app/src/bridge.ts", "packages/app/src/pendingRequests.ts"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("page storage: the allow-list names each file and a reason", () => {
  for (const [file, reason] of Object.entries(ALLOWED)) {
    assertEquals(file.startsWith("packages/"), true, file);
    assertEquals(reason.length > 20, true, file);
  }
});

Deno.test("the repository keeps no state in page storage", async () => {
  assertEquals(await checkPageStorage(fromFileUrl(new URL("../..", import.meta.url))), []);
});
