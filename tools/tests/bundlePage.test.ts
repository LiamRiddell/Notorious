/**
 * @module
 * The page bundle's folder (tools/bundlePage.ts): a fresh checkout or worktree has no
 * `apps/desktop/ui/generated`, since git keeps no empty folder, so the bundle makes it; and a
 * scratch file a failed step never wrote is passed over rather than failing the task again. The
 * import map and the entries are spelled as the disk spells them, so a folder reached by another
 * spelling still swaps CodeMirror's direct source out (#1174). The first script leaves out the
 * bundler's gathered license comment, which the shipped notices carry whole (#1201).
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { PATH_ESCAPES } from "#test-kit";
import {
  BUNDLED_LICENSES,
  ensureFolder,
  ENTRY,
  FIRST_BUNDLE_SWAPS,
  firstBundleImportMap,
  onDisk,
  onDiskHref,
  removeScratch,
  withoutBundledLicenses,
} from "../bundlePage.ts";

const LICENSES = `${BUNDLED_LICENSES}\n\nreact/index.js:\n  (**\n   * @license React\n   *)\n*/\n`;

Deno.test("withoutBundledLicenses: the closing license comment is left out, the code kept", () => {
  assertEquals(withoutBundledLicenses(`let a=1;\n${LICENSES}`), "let a=1;\n");
  assertEquals(withoutBundledLicenses(`let a=1;${LICENSES}  \n\n`), "let a=1;\n");
  // A script without one, or with nothing but code, is kept as it is.
  assertEquals(withoutBundledLicenses("let a=1;\n"), "let a=1;\n");
  assertEquals(withoutBundledLicenses(""), "");
});

Deno.test("withoutBundledLicenses: hostile: a comment that does not close the script is kept", () => {
  // Code after the comment, an unclosed comment, and the words inside a string all stay.
  const followed = `let a=1;\n${LICENSES}let b=2;\n`;
  assertEquals(withoutBundledLicenses(followed), followed);
  const open = `let a=1;\n${BUNDLED_LICENSES} react`;
  assertEquals(withoutBundledLicenses(open), open);
  const quoted = `let a=${JSON.stringify(BUNDLED_LICENSES)};\n`;
  assertEquals(withoutBundledLicenses(quoted), quoted);
});

Deno.test("bundlePage: the generated folder is made when missing and kept when there", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-bundle-" });
  try {
    const folder = join(root, "apps", "desktop", "ui", "generated");
    await ensureFolder(folder);
    assert((await Deno.stat(folder)).isDirectory);
    await Deno.writeTextFile(join(folder, "page.js"), "kept");
    await ensureFolder(folder);
    assert((await Deno.readTextFile(join(folder, "page.js"))) === "kept", "nothing in it is lost");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("bundlePage: a scratch file never written is passed over; one written is removed", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-bundle-" });
  try {
    await removeScratch(join(root, "missing", "page.js.map.json"));
    const scratch = join(root, "page.js.map.json");
    await Deno.writeTextFile(scratch, "{}");
    await removeScratch(scratch);
    await assertRejects(() => Deno.stat(scratch), Deno.errors.NotFound);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("bundlePage: the import map is spelled as the disk spells each file, however the folder was reached (#1174)", () => {
  const map: unknown = JSON.parse(firstBundleImportMap());
  const imports: unknown = typeof map === "object" && map !== null
    ? Reflect.get(map, "imports")
    : undefined;
  assert(typeof imports === "object" && imports !== null);
  const entries = Object.entries(imports).map((
    [key, value]: [string, unknown],
  ) => [key, String(value)]);
  const expected = FIRST_BUNDLE_SWAPS.map(([from, to]) => [
    toFileUrl(Deno.realPathSync(from)).href,
    toFileUrl(Deno.realPathSync(to)).href,
  ]);
  // Loro is also named by its bare name, so the first bundle takes the page's stand-in and never
  // the library's bundler build, which asks for a WebAssembly file the page's policy refuses
  // (#1863, ADR-0507): `loro-crdt` goes where the swap of Loro's direct file goes.
  const loroSwap = FIRST_BUNDLE_SWAPS.find(([from]) => from.pathname.endsWith("/loroWasm.ts"));
  assert(loroSwap !== undefined, "the first bundle swaps Loro's direct file");
  assertEquals(entries, [
    ...expected,
    ["loro-crdt", toFileUrl(Deno.realPathSync(loroSwap[1])).href],
  ]);
  assertEquals(onDiskHref(ENTRY), toFileUrl(Deno.realPathSync(ENTRY)).href);
});

Deno.test("bundlePage: a file reached by a spelling in other cases is named as the disk names it (#1174)", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-Spelling-" });
  try {
    const file = join(root, "Main.tsx");
    await Deno.writeTextFile(file, "");
    const spelled = onDisk(toFileUrl(file));
    // Windows folders ignore case, so another spelling reaches the same file and is named as on
    // disk; elsewhere it is another name, which does not exist and is refused, never guessed.
    const other = toFileUrl(file.replace("Spelling", "spelling").replace("Main", "main"));
    if (Deno.build.os === "windows") assertEquals(onDisk(other), spelled);
    else assertThrows(() => onDisk(other), Deno.errors.NotFound);
    assertEquals(onDisk(toFileUrl(file)), Deno.realPathSync(file));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("bundlePage: a file that is not there is refused rather than guessed, whatever its path", () => {
  for (const escape of PATH_ESCAPES) {
    const url = new URL(`../../packages/app/src/${encodeURI(escape)}/missing.ts`, import.meta.url);
    assertThrows(() => onDisk(url), Error, undefined, escape);
  }
});
