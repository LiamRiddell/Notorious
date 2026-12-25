/**
 * @module
 * No screen says where its dialog's surface is drawn (#4176, ADR-0690): one rule in the kit's
 * amendments does, so a `scope` or a `position` on a dialog or a sheet would be a second answer.
 */
import { assert, assertEquals } from "@std/assert";

const PACKAGES = new URL("../../", import.meta.url);

/**
 * The opening tags of dialogs and sheets in `source` that place their own surface.
 */
function placedByHand(source: string): readonly string[] {
  const tags = source.match(/<(?:Nui\.)?(?:Dialog|Sheet)\b(?:=>|[^>])*/g) ?? [];
  return tags.filter((tag) => /\s(?:scope|position)=/.test(tag));
}

/**
 * The components under `folder`, but for its tests, stories and installed packages.
 */
async function componentsUnder(folder: URL): Promise<readonly URL[]> {
  const found: URL[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory && !["node_modules", "tests", "stories"].includes(entry.name)) {
      found.push(...await componentsUnder(new URL(`${entry.name}/`, folder)));
    }
    if (entry.isFile && entry.name.endsWith(".tsx")) found.push(new URL(entry.name, folder));
  }
  return found;
}

Deno.test("a tag that places its own surface is found, past an arrow function and over lines", () => {
  assertEquals(placedByHand('<Nui.Dialog open scope="window">').length, 1);
  assertEquals(placedByHand('<Dialog\n  onClose={() => close()}\n  position="fixed"\n>').length, 1);
  assertEquals(placedByHand("<Nui.Sheet position={where} />").length, 1);
});

Deno.test("a tag that does not, and another part's scope, are left alone", () => {
  assertEquals(placedByHand('<Nui.Dialog open title="Rename">'), []);
  assertEquals(placedByHand('<DialogBody scope="window" />'), []);
  assertEquals(placedByHand('<Nui.Dialog open><th scope="col" /></Nui.Dialog>'), []);
  assertEquals(placedByHand(""), []);
});

Deno.test("no dialog or sheet in the app or a plugin places its own surface", async () => {
  const found: string[] = [];
  let read = 0;
  for await (const root of Deno.readDir(PACKAGES)) {
    if (root.name !== "app" && !root.name.startsWith("plugin-")) continue;
    for (const file of await componentsUnder(new URL(`${root.name}/`, PACKAGES))) {
      read += 1;
      for (const tag of placedByHand(await Deno.readTextFile(file))) {
        found.push(`${file.pathname}: ${tag}`);
      }
    }
  }
  assert(read > 50, `the app's sources were read, got ${read} files`);
  assertEquals(found, []);
});
