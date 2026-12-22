import { assert, assertEquals, assertThrows } from "@std/assert";
import { NotSupportedError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS } from "#test-kit";
import * as pageLoro from "../src/pageLoro.ts";

/**
 * The runtime names every shipped source file imports from `loro-crdt`.
 */
async function importedNames(): Promise<Set<string>> {
  const names = new Set<string>();
  const roots = [
    new URL("../../../packages/", import.meta.url),
    new URL("../../../apps/", import.meta.url),
  ];
  const pattern = /import\s+\{([^}]*)\}\s+from\s+"loro-crdt"/g;
  const pending = [...roots];
  while (pending.length > 0) {
    const folder = pending.pop();
    if (folder === undefined) break;
    for await (const entry of Deno.readDir(folder)) {
      const child = new URL(entry.name + (entry.isDirectory ? "/" : ""), folder);
      if (entry.isDirectory && entry.name !== "node_modules") pending.push(child);
      if (!entry.isFile || !/\.tsx?$/.test(entry.name)) continue;
      for (const match of (await Deno.readTextFile(child)).matchAll(pattern)) {
        for (const part of (match[1] ?? "").split(",")) {
          const name = part.trim().split(/\s+as\s+/)[0] ?? "";
          if (name !== "" && !name.startsWith("type ")) names.add(name);
        }
      }
    }
  }
  return names;
}

Deno.test("the page's Loro stand-in exports every name a module imports from loro-crdt", async () => {
  const names = await importedNames();
  assert(names.has("LoroMap"), "the scan found the model's imports");
  const missing = [...names].filter((name) => !Reflect.has(pageLoro, name));
  assertEquals(missing, []);
});

Deno.test("the page's Loro stand-in refuses to make a document, by name", () => {
  const classes = [
    ["LoroDoc", pageLoro.LoroDoc],
    ["LoroMap", pageLoro.LoroMap],
    ["LoroList", pageLoro.LoroList],
    ["LoroText", pageLoro.LoroText],
    ["LoroTree", pageLoro.LoroTree],
    ["VersionVector", pageLoro.VersionVector],
  ] as const;
  for (const [name, make] of classes) {
    assertThrows(() => new make(), NotSupportedError, name);
  }
  assertThrows(() => pageLoro.decodeImportBlobMeta(), NotSupportedError, "decodeImportBlobMeta");
});

Deno.test("the page's Loro stand-in holds nothing a hostile name could reach", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(Object.hasOwn(pageLoro, word), false, word);
  }
  assertEquals({} instanceof pageLoro.LoroMap, false);
});
