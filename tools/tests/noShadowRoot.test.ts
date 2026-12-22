/**
 * @module
 * The app draws no shadow root (ADR-0566 addendum): the key listeners treat any event that crossed
 * a shadow root as a tool's, never the board's, and that holds only while no package or app calls
 * `attachShadow`. This test walks the sources under `packages/` and `apps/` and fails on one.
 */
import { assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";

const REPOSITORY = fromFileUrl(new URL("../..", import.meta.url));
const SOURCE = /\.(?:ts|tsx|js|jsx|mjs)$/;
const SKIPPED = new Set(["node_modules", "dist", "build", ".git"]);

/**
 * Every source file under `folder`, skipping installed and built folders.
 */
async function* sources(folder: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory && !SKIPPED.has(entry.name)) yield* sources(path);
    else if (entry.isFile && SOURCE.test(entry.name)) yield path;
  }
}

/**
 * Whether `text` calls `attachShadow`, however it is spaced or reached.
 */
export function attachesShadow(text: string): boolean {
  return /\battachShadow\b/.test(text);
}

Deno.test("no shadow root: nothing under packages/ or apps/ calls attachShadow", async () => {
  const found: string[] = [];
  for (const top of ["packages", "apps"]) {
    const folder = join(REPOSITORY, top);
    try {
      await Deno.stat(folder);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      continue;
    }
    for await (const path of sources(folder)) {
      if (attachesShadow(await Deno.readTextFile(path))) found.push(path.slice(REPOSITORY.length));
    }
  }
  assertEquals(found, [], "the app draws no shadow root; the key listeners rely on it");
});

Deno.test("no shadow root: the check sees the call in its usual and spaced forms", () => {
  assertEquals(attachesShadow("host.attachShadow({ mode: 'open' })"), true);
  assertEquals(attachesShadow("host\n  .attachShadow ( { mode: 'closed' } )"), true);
  assertEquals(attachesShadow("Reflect.get(host, 'attachShadow')"), true);
  assertEquals(attachesShadow("const shadowRoot = host.shadowRoot;"), false);
  assertEquals(attachesShadow(""), false);
});
