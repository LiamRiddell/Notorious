/**
 * @module
 * Tests for the tool that brings the canvas faces and the script faces in (ADR-0415): a Fontsource
 * sheet gives each subset's range, every sliced script but the CJK ones has a source, the manifest
 * is written again with the CJK entries kept, and the folder the app carries agrees with it.
 */
import { assert, assertEquals } from "@std/assert";
import {
  CANVAS_MONO_SCRIPT,
  CANVAS_SCRIPT,
  CJK_SCRIPTS,
  readFontManifest,
  SLICED_SCRIPTS,
} from "@notorious/protocol";
import { fontProblems, mergedManifest } from "../cjkFonts.ts";
import { SCRIPT_SOURCES, sheetSubsets } from "../scriptFonts.ts";
import { PROTOTYPE_WORDS } from "#test-kit";

/**
 * A Fontsource sheet of two subsets of one package, and one rule of another package.
 */
const SHEET = `/* noto-sans-arabic-arabic-wght-normal */
@font-face {
  font-family: 'Noto Sans Arabic Variable';
  font-weight: 100 900;
  unicode-range: U+0600-06FF, U+FB50-FDFF;
}

/* noto-sans-arabic-latin-wght-normal */
@font-face {
  unicode-range: U+0000-00FF;
}

/* noto-sans-hebrew-hebrew-wght-normal */
@font-face {
  unicode-range: U+0590-05FF;
}
`;

const HASH = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

Deno.test("script fonts tool: a Fontsource sheet gives each subset of its package with a lower-case range", () => {
  const found = sheetSubsets(SHEET, "noto-sans-arabic");
  assertEquals([...found], [["arabic", "U+0600-06ff,U+fb50-fdff"], ["latin", "U+0000-00ff"]]);
  assertEquals(sheetSubsets("", "noto-sans").size, 0);
  assertEquals(sheetSubsets("x".repeat(200_000), "noto-sans").size, 0);
  for (const word of PROTOTYPE_WORDS) assertEquals(sheetSubsets(SHEET, word).size, 0, word);
});

Deno.test("script fonts tool: every sliced script but the CJK ones has one source, the canvas faces with the first load first", () => {
  const cjk = new Set<string>(CJK_SCRIPTS);
  assertEquals(
    SCRIPT_SOURCES.map((source) => source.script),
    SLICED_SCRIPTS.filter((script) => !cjk.has(script)),
  );
  for (const script of [CANVAS_SCRIPT, CANVAS_MONO_SCRIPT]) {
    const source = SCRIPT_SOURCES.find((entry) => entry.script === script);
    assertEquals(source?.subsets.slice(0, 3), ["latin", "cyrillic", "greek"], script);
  }
  for (const source of SCRIPT_SOURCES.slice(2)) {
    assertEquals(source.packageName, `noto-sans-${source.script}`);
    assertEquals(source.subsets, [source.script]);
  }
});

Deno.test("script fonts tool: writing the manifest again keeps the CJK entries first and replaces only what it brings", () => {
  const slice = (id: string) => ({ id, range: "U+0600-06ff", bytes: 1, sha256: HASH });
  const before = {
    version: 1 as const,
    scripts: [
      { id: "sc", slices: [slice("sc-001")] },
      { id: "arabic", slices: [slice("arabic-000")] },
      { id: "hebrew", slices: [slice("hebrew-000")] },
    ],
  };
  const text = mergedManifest(before, [{ id: "arabic", slices: [slice("arabic-000")] }]);
  const read = readFontManifest(text);
  assert(read.ok, read.ok ? "" : read.reason);
  assertEquals(read.manifest.scripts.map((script) => script.id), ["sc", "arabic", "hebrew"]);
  assert(text.endsWith("}\n"));
  const fresh = readFontManifest(
    mergedManifest(null, [{ id: "thai", slices: [slice("thai-000")] }]),
  );
  assert(fresh.ok);
});

Deno.test("script fonts tool: the folder the app carries agrees with its manifest for every script", async () => {
  assertEquals(await fontProblems(), []);
});
