/**
 * Every worker the app starts by a URL is carried by the build (#1204): `deno desktop` embeds only
 * what its static imports reach and what `--include` names, and a worker started through a URL
 * constant is reached by neither, so a worker missing from `DESKTOP_INCLUDES` is "module not
 * found" in the built app and nowhere else. This test finds each worker file that source starts by
 * `new URL("./<name>")` and holds it to the list, so a new worker cannot ship unlisted. The
 * compaction worker and the storage probe worker were such cases (#1765).
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join, relative } from "@std/path";
import { DESKTOP_INCLUDES } from "../desktopApp.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * Worker files the build reaches without naming them: each is imported by an included module.
 */
const REACHED_BY_IMPORT: ReadonlyMap<string, string> = new Map([
  [
    "packages/collaboration-server/src/contentWorker.ts",
    "apps/desktop/workers/contentWorker.ts imports it, and is included",
  ],
]);

/**
 * Every source file of the app's packages and desktop folder, not a test, fixture or benchmark.
 */
async function sources(folder: string): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) {
      const skip = ["node_modules", "tests", "fixtures", "generated", ".git"].includes(entry.name);
      if (!skip) found.push(...await sources(path));
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      found.push(path);
    }
  }
  return found;
}

/**
 * The path of `file` from the repository root, with forward slashes.
 */
function fromRoot(file: string): string {
  return relative(ROOT, file).replaceAll("\\", "/");
}

Deno.test("every worker file the source starts by a URL is in the build's include list", async () => {
  const files = [
    ...await sources(join(ROOT, "packages")),
    ...await sources(join(ROOT, "apps", "desktop")),
  ];
  const texts = new Map<string, string>();
  for (const file of files) texts.set(fromRoot(file), await Deno.readTextFile(file));
  const included = new Set(DESKTOP_INCLUDES);
  const missing: string[] = [];
  for (const file of texts.keys()) {
    const name = file.split("/").at(-1) ?? "";
    if (!/[wW]orker\.ts$/.test(name)) continue;
    const startedByUrl = [...texts].some(([other, text]) =>
      other !== file && text.includes(`new URL("`) &&
      new RegExp(String.raw`new URL\("[^"]*/${name.replace(".", String.raw`\.`)}"`).test(text)
    );
    if (startedByUrl && !included.has(file) && !REACHED_BY_IMPORT.has(file)) missing.push(file);
  }
  assertEquals(missing, [], "worker files started by a URL and missing from DESKTOP_INCLUDES");
});

Deno.test("the worker files reached by an import name an included module that imports them", async () => {
  for (const [worker, importer] of REACHED_BY_IMPORT) {
    const reason = importer.split(" ")[0] ?? "";
    assert(DESKTOP_INCLUDES.includes(reason), `${worker}: ${reason} is not included`);
    const text = await Deno.readTextFile(join(ROOT, reason));
    const base = worker.split("/").at(-1)?.replace(".ts", "") ?? "";
    assert(text.includes(base), `${reason} does not import ${base}`);
  }
});
