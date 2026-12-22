import { assert, assertEquals } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { fontSliceFile, readFontManifest, SLICED_SCRIPTS } from "@notorious/protocol";
import { CJK_FONTS_FOLDER, fontProblems, sha256Base64, sheetSlices } from "../cjkFonts.ts";

/**
 * A Fontsource sheet with two numbered slices and one that is not numbered.
 */
const SHEET = `/* noto-sans-sc-[4]-wght-normal */
@font-face {
  font-family: 'Noto Sans SC Variable';
  font-weight: 100 900;
  src: url(./files/noto-sans-sc-4-wght-normal.woff2) format('woff2-variations');
  unicode-range: U+1F1E9-1F1F5,U+1F1F7;
}

/* noto-sans-sc-latin-wght-normal */
@font-face {
  font-family: 'Noto Sans SC Variable';
  unicode-range: U+0000-00FF;
}

/* noto-sans-sc-[117]-wght-normal */
@font-face {
  font-family: 'Noto Sans SC Variable';
  unicode-range: U+4E00, U+4E01-4E10;
}
`;

Deno.test("cjk fonts tool: a Fontsource sheet gives its numbered slices with lower-case ranges, and only those", () => {
  assertEquals(sheetSlices(SHEET), [
    { number: 4, range: "U+1f1e9-1f1f5,U+1f1f7" },
    { number: 117, range: "U+4e00,U+4e01-4e10" },
  ]);
  assertEquals(sheetSlices(""), []);
  assertEquals(sheetSlices("/* noto-sans-sc-[99999]-wght-normal */ unicode-range: U+1;"), []);
  assertEquals(sheetSlices("/* noto-sans-sc-[1]-wght-normal */ unicode-range: ../../x;").length, 1);
  assertEquals(sheetSlices("x".repeat(200_000)), []);
});

Deno.test("cjk fonts tool: the folder the app carries agrees with its manifest, byte for byte", async () => {
  assertEquals(await fontProblems(), []);
});

/**
 * Copies the real folder's manifest and the files `names` lists into a new folder and runs `body`.
 */
async function withCopy(
  names: readonly string[],
  body: (folder: URL, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-cjk-" });
  try {
    await Deno.copyFile(new URL("manifest.json", CJK_FONTS_FOLDER), join(root, "manifest.json"));
    for (const name of names) {
      await Deno.mkdir(join(root, name.split("/")[0] ?? ""), { recursive: true });
      await Deno.copyFile(new URL(name, CJK_FONTS_FOLDER), join(root, name));
    }
    await body(new URL(`${toFileUrl(root).href}/`), root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("cjk fonts tool: a missing, changed or unlisted file is a named problem", async () => {
  const read = readFontManifest(
    await Deno.readTextFile(new URL("manifest.json", CJK_FONTS_FOLDER)),
  );
  assert(read.ok);
  const everything = read.manifest.scripts.flatMap((script) => script.slices).map((slice) =>
    fontSliceFile(slice.id)
  );
  assert(everything.length > 400);
  // A folder holding none of the files lists every one as missing.
  await withCopy([], async (folder) => {
    const problems = await fontProblems(folder);
    assertEquals(problems.length, everything.length);
    assert(problems.every((problem) => problem.endsWith("is missing")));
  });
});

Deno.test("cjk fonts tool: a changed file and an extra file are found", async () => {
  await withCopy(everythingNames(), async (folder, root) => {
    assertEquals(await fontProblems(folder), []);
    await Deno.writeFile(join(root, "sc/004.woff2"), new Uint8Array([1, 2, 3]));
    await Deno.writeFile(join(root, "jp/999.woff2"), new Uint8Array([1]));
    const problems = await fontProblems(folder);
    assert(problems.some((problem) => problem === "sc/004.woff2 is 3 bytes"), problems.join("\n"));
    assert(problems.some((problem) => problem === "sc/004.woff2 has another hash"));
    assert(problems.some((problem) => problem === "jp/999.woff2 is not listed"));
    assertEquals(problems.length, 3);
  });
});

Deno.test("cjk fonts tool: a manifest that cannot be read is the one problem", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-cjk-" });
  try {
    await Deno.writeTextFile(join(root, "manifest.json"), '{"version":1,"scripts":[]}');
    const problems = await fontProblems(new URL(`${toFileUrl(root).href}/`));
    assertEquals(problems.length, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("cjk fonts tool: the hash is the base64 SHA-256 the page and the core compute", async () => {
  assertEquals(
    await sha256Base64(new TextEncoder().encode("abc")),
    "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
  );
});

/**
 * The names of the slice files of the folder the app carries, read synchronously for the test
 * that needs a full copy.
 */
function everythingNames(): string[] {
  const names: string[] = [];
  for (const script of SLICED_SCRIPTS) {
    for (const entry of Deno.readDirSync(new URL(`${script}/`, CJK_FONTS_FOLDER))) {
      names.push(`${script}/${entry.name}`);
    }
  }
  return names;
}
