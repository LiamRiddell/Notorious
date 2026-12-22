/**
 * @module
 * One selection look for every kind (ADR-0418, #1807): no plugin or block view draws a selection,
 * a hover or a handle of its own; each kind only declares where its line sits, which each
 * plugin's tests hold. The overlay draws every kind's from the shared tokens, so a token changed in the kit
 * reaches every kind at once. The check reads the source of every plugin and of the app's block
 * views, so a new kind is held to it the day it lands.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";

/**
 * The repository's root folder.
 */
const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * What a plugin or a block view may not do, each with the words a failure names it by: import
 * the overlay's selection drawing, put the kit's selected or editing frame on a board block's
 * component, or stroke a line in the selection blue itself.
 */
const DRAWS_ITS_OWN: readonly (readonly [RegExp, string])[] = [
  [
    /\b(strokeLines|selectionLine|traceSelectionLine|handleCenter|handleRadius|hoverShape|selectionShapes)\b/,
    "the overlay's selection drawing",
  ],
  [
    /<Nui\.(Sticky|Note|TextBlock|Shape|ImageCard|LinkCard|VideoCard|Frame|TableBlock|MindMap|Ink)\b[^>]*?\sselected[\s=>/]/s,
    "the kit's selected frame on a board block",
  ],
  [/strokeStyle\s*=\s*[^;\n]*selection/, "a stroke in the selection blue"],
];

/**
 * Files allowed one of the patterns, each with the reason: what they draw is not a block's
 * selection.
 */
const ALLOWED: ReadonlyMap<string, string> = new Map([
  // A table's cell cursor and chosen cells are the table's own, inside the block.
  ["packages/plugin-tables/src/tableCellLayer.tsx", "the table's cell cursor"],
]);

/**
 * Every TypeScript source file under `folder`, as paths from the root with forward slashes.
 */
async function sources(folder: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (at: string) => {
    for await (const entry of Deno.readDir(join(ROOT, at))) {
      const path = `${at}/${entry.name}`;
      if (entry.isDirectory) await walk(path);
      else if (/\.tsx?$/.test(entry.name)) found.push(path);
    }
  };
  await walk(folder);
  return found;
}

/**
 * The plugins' source folders and the app's block views.
 */
async function checkedFolders(): Promise<string[]> {
  const folders = ["packages/app/src/blocks"];
  for await (const entry of Deno.readDir(join(ROOT, "packages"))) {
    if (entry.isDirectory && entry.name.startsWith("plugin-")) {
      folders.push(`packages/${entry.name}/src`);
    }
  }
  return folders.sort();
}

Deno.test("one selection look: no plugin or block view draws its own selection", async () => {
  const problems: string[] = [];
  const folders = await checkedFolders();
  assert(folders.length > 10, "the plugins were found");
  for (const folder of folders) {
    for (const path of await sources(folder)) {
      if (ALLOWED.has(path)) continue;
      // Comments may describe the selection; the code may not draw it.
      const code = (await Deno.readTextFile(join(ROOT, path)))
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      for (const [pattern, what] of DRAWS_ITS_OWN) {
        if (pattern.test(code)) problems.push(`${path}: ${what}`);
      }
    }
  }
  assertEquals(problems, [], "draw it through the overlay's shared selection look instead");
});

Deno.test("one selection look: the check finds a plugin that draws its own", () => {
  const offenders = [
    `import { handleCenter } from "@notorious/canvas";`,
    `<Nui.Sticky width={10}\n  selected\n  handles={false}>`,
    `context.strokeStyle = cssColor(theme.selection);`,
  ];
  for (const code of offenders) {
    assert(DRAWS_ITS_OWN.some(([pattern]) => pattern.test(code)), code);
  }
  const fine = [`<Nui.Sticky width={10} handles={false}>`, `aria-selected={chosen}`];
  for (const code of fine) {
    assert(!DRAWS_ITS_OWN.some(([pattern]) => pattern.test(code)), code);
  }
});
