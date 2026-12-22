import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { CANVAS_FAMILY, FONT_CATALOG } from "@notorious/protocol";
import {
  FACE_FONTS,
  fontFace,
  KIT_FONTS,
  kitStyleSheet,
  PAGE_FONTS,
  sliceStyleSheet,
  withoutImports,
} from "../kitStyles.ts";
import { KIT_FILES, sourceNote } from "../kitSync.ts";

Deno.test("kit styles: web font imports go, everything else stays", () => {
  const css = `@import url("https://fonts.googleapis.com/css2?family=X");\n.a { color: red; }\n` +
    `  @import "other.css";\n.b::after { content: "@import inside a string"; }`;
  const kept = withoutImports(css);
  assert(!kept.includes("fonts.googleapis.com"));
  assert(!kept.includes(`@import "other.css"`));
  assertStringIncludes(kept, ".a { color: red; }");
  assertStringIncludes(kept, "@import inside a string");
});

Deno.test("kit styles: a font face carries its file inline, and refuses a name that could break out", () => {
  const face = fontFace(
    { family: "DM Mono", weight: "400", file: "x.woff2" },
    new Uint8Array([1, 2]),
  );
  assertStringIncludes(face, `font-family: "DM Mono"`);
  assertStringIncludes(face, "url(data:font/woff2;base64,AQI=)");
  assertThrows(() =>
    fontFace({ family: 'X"; } body { display: none', weight: "400", file: "x" }, new Uint8Array())
  );
  assertThrows(() =>
    fontFace({ family: "X", weight: "400; color: red", file: "x" }, new Uint8Array())
  );
});

Deno.test("kit styles: a font face carries the range of characters its file covers, and refuses one that could break out", () => {
  const face = fontFace(
    { family: "Inter", weight: "100 900", file: "x.woff2", range: "U+0301,U+0400-045F" },
    new Uint8Array([1, 2]),
  );
  assertStringIncludes(face, "unicode-range: U+0301,U+0400-045F;");
  for (const range of ["U+0400; } body { display: none", "u+0400", "", "U+", "U+1234567"]) {
    assertThrows(() =>
      fontFace({ family: "X", weight: "400", file: "x", range }, new Uint8Array())
    );
  }
});

Deno.test("kit styles: every typeface the closed list names has Latin and Cyrillic faces of its own, each file present with its license", async () => {
  const folder = new URL("../../packages/ui/fonts/", import.meta.url);
  for (const font of Object.values(FONT_CATALOG)) {
    // Noto Sans is the canvas face, handed over a slice at a time with the script faces
    // (ADR-0415); its slices are checked against their manifest in scriptFonts.test.ts.
    if (font.family === CANVAS_FAMILY) continue;
    const faces = KIT_FONTS.filter((face) => face.family === font.family);
    assert(faces.length > 0, `${font.label} has a face`);
    for (const face of faces) {
      const bytes = await Deno.readFile(new URL(face.file, folder));
      assertEquals(new TextDecoder().decode(bytes.slice(0, 4)), "wOF2", `${face.file} is woff2`);
      assert(bytes.length < 110_000, `${face.file} is a subset (${bytes.length} bytes)`);
    }
    const scripts = faces.filter((face) => face.range !== undefined).length;
    if (font.id !== "sans" && font.id !== "mono") assertEquals(scripts, 2, `${font.label} scripts`);
  }
  const licenses = [...Deno.readDirSync(folder)].filter((entry) => entry.name.startsWith("OFL-"));
  assert(licenses.length >= 13, "a license text for each family");
});

Deno.test("kit styles: the page's sheet carries only the kit's two typefaces inline, and nothing that loads from the web", async () => {
  const sheet = await kitStyleSheet();
  assertEquals(sheet.match(/@font-face/g)?.length, PAGE_FONTS.length);
  assertEquals([...new Set(PAGE_FONTS.map((font) => font.family))], [
    "Bricolage Grotesque",
    "DM Mono",
  ]);
  for (const font of FACE_FONTS) assert(!sheet.includes(`"${font.family}"`), font.family);
  assert(!sheet.includes("fonts.googleapis.com"));
  assertStringIncludes(sheet, ".nui-note");
});

Deno.test("kit styles: Storybook, which has no core, carries every face inline, once each", async () => {
  const sheet = await kitStyleSheet(KIT_FONTS);
  assertEquals(sheet.match(/@font-face/g)?.length, KIT_FONTS.length);
  assertEquals(KIT_FONTS.length, PAGE_FONTS.length + FACE_FONTS.length);
  assertEquals(new Set(KIT_FONTS.map((font) => font.file)).size, KIT_FONTS.length);
  for (const font of FACE_FONTS) assertStringIncludes(sheet, `font-family: "${font.family}"`);
});

Deno.test("kit styles: Storybook carries the canvas and script faces' slices inline, each under its family and range (ADR-0415)", async () => {
  const sheet = await sliceStyleSheet(["canvas", "canvasmono", "arabic", "thai"]);
  assertEquals(sheet.match(/@font-face/g)?.length, 7 + 7 + 1 + 1);
  assertStringIncludes(sheet, 'font-family: "Noto Sans"; ');
  assertStringIncludes(sheet, 'font-family: "Noto Sans Mono"; ');
  assertStringIncludes(sheet, 'font-family: "Noto Sans Arabic"; ');
  assertStringIncludes(sheet, "unicode-range: U+0600-06FF,");
  assert(!sheet.includes("Noto Sans JP"), "the CJK slices are not asked for");
  assertEquals(await sliceStyleSheet([]), "");
  assertEquals(await sliceStyleSheet(["__proto__", "constructor", "../cjk", "latin"]), "");
});

Deno.test("kit sync: the three build files, and a note saying where they came from", () => {
  assertEquals([...KIT_FILES], ["bundle.js", "bundle.css", "index.d.ts"]);
  const note = sourceNote("1791228865-cd4a", new Date("2026-10-05T20:00:00Z"));
  assertStringIncludes(note, "version 1791228865-cd4a, on 2026-10-05");
  assertStringIncludes(note, "Do not edit these files");
  // The note ships in the public tree, where a private claude.ai page cannot be opened (ADR-0656).
  assertEquals(note.includes("claude.ai"), false);
});
