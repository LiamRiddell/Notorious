import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import * as esbuild from "esbuild";
import { compilePatch, patchEntry, writeHotEntry } from "../hotPatch.ts";
import { HotPatches, patchPath, watchHot } from "../hotChannel.ts";
import { readHotEntry } from "../hotEvents.ts";
import { LiveChannel } from "../liveChannel.ts";

/**
 * The word `export`, spelled apart so source text kept in a template is not read as this file's own exports.
 */
const EXPORT = "export";

const COMPONENT = `import { useState } from "react";
import { label } from "./label.ts";

${EXPORT} function Counter() {
  const [count] = useState(0);
  return <b>{label()}{count}</b>;
}
`;

/**
 * A repository root with one component file in it.
 */
async function repository(name: string, text: string): Promise<{ root: string; path: string }> {
  const root = await Deno.makeTempDir({ prefix: "notorious-hot-" });
  const folder = join(root, "packages", "demo", "src");
  await Deno.mkdir(folder, { recursive: true });
  const path = join(folder, name);
  await Deno.writeTextFile(path, text);
  return { root, path };
}

Deno.test("hot patch: a component file becomes a module that reads the page's modules", async () => {
  const { root, path } = await repository("counter.tsx", COMPONENT);
  try {
    const entry = await patchEntry(root, path, 7);
    assertEquals(entry.covers, true);
    assertEquals(entry.file, "packages/demo/src/counter.tsx");
    const code = entry.code ?? "";
    assertStringIncludes(
      code,
      'globalThis.notoriousHot.dependency("packages/demo/src/counter.tsx", "react/jsx-runtime")',
    );
    assertStringIncludes(code, '"./label.ts"');
    assert(!/^import /m.test(code), "no import is left");
    assertStringIncludes(code, "__notoriousHotModule");
  } finally {
    await esbuild.stop();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("hot patch: a file that cannot be patched says why in plain words", async () => {
  const withContext =
    `const Ctx = createContext(null);\nexport function Panel() { return <b />; }\n`;
  const cases: [string, string, string][] = [
    ["ctx.tsx", withContext, "context"],
    ["plain.tsx", "export const x = 1;\n", "no component"],
    ["broken.tsx", "export function Panel() { return <b>; }\n", "does not compile"],
  ];
  for (const [name, text, word] of cases) {
    const { root, path } = await repository(name, text);
    try {
      const entry = await patchEntry(root, path, 1);
      assertEquals(entry.covers, false);
      assertStringIncludes(entry.message ?? "", word);
      assertEquals(entry.code, undefined);
    } finally {
      await esbuild.stop();
      await Deno.remove(root, { recursive: true });
    }
  }
});

Deno.test("hot patch: a file outside the page's folders, a test and a missing file are refused", async () => {
  const { root, path } = await repository("counter.tsx", COMPONENT);
  try {
    const outside = join(root, "tools", "x.tsx");
    assertEquals((await patchEntry(root, outside, 1)).covers, false);
    const test = join(root, "packages", "demo", "src", "counter.test.tsx");
    assertEquals((await patchEntry(root, test, 2)).covers, false);
    await Deno.remove(path);
    assertStringIncludes((await patchEntry(root, path, 3)).message ?? "", "gone");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("hot patch: the compiled patch keeps its own exports and adds the registration", async () => {
  const code = await compilePatch("k.tsx", COMPONENT);
  assert(/export \{[^}]*\bCounter\b[^}]*\}/.test(code), "Counter stays exported");
  assertStringIncludes(code, "__notoriousHotModule");
  assert(/export \{[^}]*\b__notoriousHotModule\b/.test(code), "the registration is exported");
  await esbuild.stop();
});

Deno.test("hot patch: the hot file is read through its schema and half a file is nothing", () => {
  assertEquals(readHotEntry("{"), null);
  assertEquals(readHotEntry("[]"), null);
  assertEquals(readHotEntry(JSON.stringify({ version: 2, id: 1, covers: true })), null);
  assertEquals(readHotEntry(JSON.stringify({ version: 1, id: -1, covers: true })), null);
  assertEquals(readHotEntry(JSON.stringify({ version: 1, id: 1, covers: "yes" })), null);
  assertEquals(readHotEntry(JSON.stringify({ version: 1, id: 1, covers: true, code: 5 })), null);
  assertEquals(readHotEntry(JSON.stringify({ version: 1, id: 1, covers: false }))?.id, 1);
  const hostile = JSON.parse('{"version":1,"id":1,"covers":false,"__proto__":{"polluted":1}}');
  readHotEntry(JSON.stringify(hostile));
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

Deno.test("hot channel: a patch is kept and served, the sixteen newest only", () => {
  const patches = new HotPatches();
  for (let id = 1; id <= 20; id++) {
    const told = patches.accept({ version: 1, id, covers: true, file: "f.tsx", code: `c${id}` });
    assertEquals(told, { kind: "hot", file: "f.tsx", patch: patchPath(id) });
  }
  assertEquals(patches.get(1), undefined);
  assertEquals(patches.get(4), undefined);
  assertEquals(patches.get(5), "c5");
  assertEquals(patches.get(20), "c20");
});

Deno.test("hot channel: the reload after a patch is covered once, and a refusal clears it", () => {
  const patches = new HotPatches();
  assertEquals(patches.takeCovered(), false);
  patches.accept({ version: 1, id: 1, covers: true, file: "f.tsx", code: "c" });
  assertEquals(patches.takeCovered(), true);
  assertEquals(patches.takeCovered(), false);
  patches.accept({ version: 1, id: 2, covers: true, file: "f.tsx", code: "c" });
  const told = patches.accept({ version: 1, id: 3, covers: false, message: "a context" });
  assertEquals(told, { kind: "hot", message: "a context" });
  assertEquals(patches.takeCovered(), false);
  // An entry that claims to cover but carries no code covers nothing.
  assertEquals(patches.accept({ version: 1, id: 4, covers: true }).message !== undefined, true);
});

Deno.test("hot channel: the watcher tells the tab of each new entry once", async () => {
  // Write a hot entry file, let the watcher see it, and expect one event per new entry.
  const folder = await Deno.makeTempDir({ prefix: "notorious-hotfile-" });
  const hotPath = join(folder, "page.hot.json");
  const channel = new LiveChannel("b1");
  const response = channel.connect();
  const patches = new HotPatches();
  const stop = watchHot(hotPath, channel, patches);
  try {
    await writeHotEntry(hotPath, { version: 1, id: 9, covers: true, file: "f.tsx", code: "c" });
    const reader = response.body?.getReader();
    assert(reader !== undefined);
    const decoder = new TextDecoder();
    let text = "";
    const deadline = Date.now() + 5_000;
    while (!text.includes('"kind":"hot"') && Date.now() < deadline) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value);
    }
    assertStringIncludes(text, `"patch":"${patchPath(9)}"`);
    assertEquals(patches.get(9), "c");
    reader.releaseLock();
  } finally {
    stop();
    channel.close();
    await Deno.remove(folder, { recursive: true });
  }
});
