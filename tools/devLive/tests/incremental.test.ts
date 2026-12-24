import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import * as esbuild from "esbuild";
import { cachedPlugin, newPluginCache } from "../cachedPlugin.ts";
import { readingOfErrors, samePath } from "../incrementalBuild.ts";
import { changesScripts } from "../../pageLive.ts";

import { removeWithRetry } from "#test-kit";
Deno.test("incremental build: a rebuild sees an edited file, keeps the rest cached, and a broken file is an error reading", async () => {
  const folder = await Deno.makeTempDir({ prefix: "devlive-build-" });
  try {
    const entry = join(folder, "entry.ts");
    const other = join(folder, "other.ts");
    await Deno.writeTextFile(other, 'export const other = "one";\n');
    await Deno.writeTextFile(
      entry,
      'import { other } from "./other.ts";\nconsole.log(other, "first");\n',
    );
    // A stand-in for the Deno plugin that counts how often the cache lets a load through.
    let loads = 0;
    const inner: esbuild.Plugin = {
      name: "counting",
      setup(build) {
        build.onLoad({ filter: /\.json$/ }, () => {
          loads++;
          return { contents: "{}", loader: "json" };
        });
      },
    };
    const cache = newPluginCache();
    const context = await esbuild.context({
      plugins: [cachedPlugin(inner, cache)],
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "esm",
      logLevel: "silent",
    });
    const first = await context.rebuild();
    assert(first.outputFiles?.[0]?.text.includes("first"));
    // Edit one file: the new text shows (the cache is keyed on the file's stamp, not its name).
    await Deno.writeTextFile(
      entry,
      'import { other } from "./other.ts";\nconsole.log(other, "second");\n',
    );
    const second = await context.rebuild();
    assert(second.outputFiles?.[0]?.text.includes("second"));
    assertEquals(loads, 0);
    // A syntax error rejects the rebuild with messages that read as an error reading.
    await Deno.writeTextFile(other, "export const = ;\n");
    const failure = await context.rebuild().then(() => null, (error: unknown) => error);
    const errors = Reflect.get(Object(failure), "errors");
    assert(Array.isArray(errors));
    const reading = readingOfErrors(errors);
    assertEquals(reading.state, "error");
    assert(reading.message.includes("other.ts"));
    await context.dispose();
  } finally {
    await esbuild.stop();
    await removeWithRetry(folder);
  }
});

Deno.test("watcher filters: sources count, generated output, dependencies and tests do not", () => {
  assert(changesScripts("D:\\repo\\packages\\app\\src\\a.tsx"));
  assert(changesScripts("/repo/apps/desktop/plugins/pageEntry.ts"));
  assert(changesScripts("/repo/packages/ui/src/kit.css"));
  for (
    const path of [
      "/repo/apps/desktop/ui/generated/page.js",
      "/repo/packages/app/node_modules/x/index.js",
      "/repo/.git/index",
      "/repo/packages/app/tests/a.test.ts",
      "/repo/packages/app/src/image.png",
      "",
    ]
  ) assertEquals(changesScripts(path), false, path);
  assertEquals(samePath("D:\\Repo\\A.ts"), "d:/repo/a.ts");
});

Deno.test("error reading: places are kept, the count and the length are capped", () => {
  const many: esbuild.Message[] = Array.from({ length: 50 }, (_, index) => ({
    id: "",
    pluginName: "",
    text: `problem ${index} ${"x".repeat(2_000)}`,
    location: {
      file: "a.ts",
      namespace: "file",
      line: 1,
      column: 2,
      length: 1,
      lineText: "const = ;",
      suggestion: "",
    },
    notes: [],
    detail: undefined,
  }));
  const reading = readingOfErrors(many);
  assertEquals(reading.state, "error");
  assert(reading.message.length <= 4_000);
  assert(reading.message.startsWith("error: problem 0"));
});
