/**
 * @module
 * The core never names a plugin's content (ADR-0406 Enforcement, #1662), beside the same promise
 * for words (`pluginWords.test.ts`): with every plugin package the app composes joined, and the
 * core's own test fixture, no source file of a core package quotes a content type's name, and
 * none reaches one of a type's roots by a literal CRDT root name. The content layer reads every
 * root by the name the type declares, so a type's shape is its plugin's alone.
 */
import "#every-plugin-page";
import { FIXTURE_CARDS } from "#content-fixtures";
import { assert, assertEquals } from "@std/assert";
import { contentTypeOf, contentTypes, joinContentType } from "@notorious/model/plugin";

const PACKAGES = new URL("../../", import.meta.url);

/**
 * Every TypeScript source file of a core package, by its path from `packages/`: no plugin package,
 * no test and no story.
 */
async function coreSources(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (folder: URL, prefix: string): Promise<void> => {
    for await (const entry of Deno.readDir(folder)) {
      if (entry.isDirectory) {
        if (["tests", "stories", "node_modules"].includes(entry.name)) continue;
        await walk(new URL(`${entry.name}/`, folder), `${prefix}${entry.name}/`);
      } else if (/\.tsx?$/.test(entry.name)) {
        out.set(`${prefix}${entry.name}`, await Deno.readTextFile(new URL(entry.name, folder)));
      }
    }
  };
  for await (const entry of Deno.readDir(PACKAGES)) {
    if (!entry.isDirectory || entry.name.startsWith("plugin-")) continue;
    await walk(new URL(`${entry.name}/`, PACKAGES), `${entry.name}/`);
  }
  return out;
}

/**
 * The ways a core file would name `word`: quoted in any of the three quotes.
 */
function quoted(word: string): RegExp {
  return new RegExp(`["'\`]${word}["'\`]`);
}

/**
 * The ways a core file would reach root `root` by name: a CRDT root accessor with it as a
 * literal, or a list or tree root's own order and parent maps.
 */
function reachesRoot(root: string): RegExp {
  return new RegExp(
    `get(?:Map|Text|List|MovableList|Tree)\\(\\s*["'\`]${root}["'\`]|["'\`]${root}\\.(?:order|parent)["'\`]`,
  );
}

Deno.test("content type names: no core package names a content type or reaches its roots", async () => {
  // The fixture is joined by the helper the core's own tests use, so the check runs on one type
  // at least while no plugin package declares one yet.
  joinContentType("timers", FIXTURE_CARDS);
  assertEquals(contentTypeOf(FIXTURE_CARDS.type)?.part, FIXTURE_CARDS);
  const types = contentTypes();
  assert(types.length >= 1);
  const sources = await coreSources();
  assert(sources.size > 100, "the core's sources were read");
  for (const { part } of types) {
    const name = quoted(part.type);
    const roots = Object.keys(part.roots).map((root) => [root, reachesRoot(root)] as const);
    for (const [file, text] of sources) {
      assert(!name.test(text), `${file} names the content type ${part.type}`);
      for (const [root, pattern] of roots) {
        assert(!pattern.test(text), `${file} reaches the ${root} root of ${part.type}`);
      }
    }
  }
});

Deno.test("content type names: the check finds a core file that names a type or a root", () => {
  assert(quoted("fixtureCards").test('const kind = "fixtureCards";'));
  assert(reachesRoot("cells").test('loro.getMap("cells")'));
  assert(reachesRoot("items").test("`items.order`"));
  assert(!reachesRoot("cells").test("loro.getMap(root)"));
});
