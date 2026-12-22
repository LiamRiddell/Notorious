/**
 * @module
 * Tests for the canvas faces and the script faces (ADR-0415): each script's characters are told
 * apart and name its own face, a slice id makes a path inside its script's folder and nothing else,
 * the canvas stacks name no face of the system, and the manifest the app carries lists every face
 * with the characters people write in it.
 */
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { expectPrototypeUntouched, NUMERIC_EDGES, PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import {
  CANVAS_FAMILY,
  CANVAS_FONT_STACK,
  CANVAS_MONO_FAMILY,
  CANVAS_MONO_FONT_STACK,
  CANVAS_MONO_SCRIPT,
  CANVAS_SCRIPT,
  CJK_FAMILIES,
  CJK_SCRIPTS,
  FIRST_LOAD_SLICES,
  FONT_CATALOG,
  fontSliceFile,
  fontStack,
  indexSlices,
  isFontSliceId,
  isSlicedScript,
  MAX_FONT_SLICE_BYTES,
  readFontManifest,
  SCRIPT_FACE_IDS,
  SCRIPT_FACES,
  scriptFaceFamily,
  scriptFaceText,
  scriptOfCodePoint,
  SLICED_SCRIPTS,
  sliceFamily,
  sliceScriptOf,
} from "../module.ts";

/**
 * A few words of each script with a face of its own, as people write them.
 */
const SCRIPT_SAMPLES: Readonly<Record<string, string>> = Object.freeze({
  arabic: "مرحبا بالعالم",
  hebrew: "שלום עולם",
  devanagari: "नमस्ते दुनिया",
  bengali: "হ্যালো বিশ্ব",
  gurmukhi: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ",
  gujarati: "નમસ્તે દુનિયા",
  oriya: "ନମସ୍କାର ବିଶ୍ୱ",
  tamil: "வணக்கம் உலகம்",
  telugu: "హలో ప్రపంచం",
  kannada: "ಹಲೋ ಜಗತ್ತು",
  malayalam: "ഹലോ ലോകം",
  sinhala: "ආයුබෝවන් ලෝකය",
  thai: "สวัสดีชาวโลก",
  lao: "ສະບາຍດີໂລກ",
  myanmar: "မင်္ဂလာပါကမ္ဘာ",
  georgian: "გამარჯობა მსოფლიო",
  ethiopic: "ሰላም ዓለም",
  khmer: "សួស្តីពិភពលោក",
  armenian: "Բարեւ աշխարհ",
});

/**
 * The family names a CSS font family list holds, unquoted, in order.
 */
function familiesIn(stack: string): string[] {
  return stack.split(",").map((part) => part.trim().replace(/^"(.*)"$/, "$1"));
}

Deno.test("script fonts: each script face has its own Noto family, a folder-safe id, and a place in the manifest's closed list", () => {
  assertEquals(SCRIPT_FACES.length, 19);
  assertEquals(new Set(SCRIPT_FACE_IDS).size, SCRIPT_FACE_IDS.length);
  for (const script of SCRIPT_FACES) {
    assert(/^[a-z]+$/.test(script.id), script.id);
    assert(script.family.startsWith("Noto Sans "), script.family);
    assert(isSlicedScript(script.id), script.id);
    assertEquals(sliceFamily(script.id), script.family);
    assertEquals(scriptFaceFamily(script.id), script.family);
  }
  assertEquals(sliceFamily(CANVAS_SCRIPT), CANVAS_FAMILY);
  assertEquals(sliceFamily(CANVAS_MONO_SCRIPT), CANVAS_MONO_FAMILY);
  for (const script of CJK_SCRIPTS) assertEquals(sliceFamily(script), CJK_FAMILIES[script]);
  assertEquals(new Set(SLICED_SCRIPTS).size, 4 + 2 + 19);
});

for (const script of SCRIPT_FACES) {
  Deno.test(`script fonts: ${script.id} text is told as ${script.id} and names ${script.family}`, () => {
    const sample = SCRIPT_SAMPLES[script.id] ?? "";
    const found = scriptFaceText(sample);
    assertEquals([...found.keys()], [script.id], sample);
    assertEquals(found.get(script.id), sample.replaceAll(" ", ""));
    assertEquals(scriptFaceFamily([...found.keys()][0]), script.family);
  });
}

Deno.test("script fonts: Latin, Greek, Cyrillic, CJK and symbols are no script face's, and the edges hold", () => {
  for (const text of ["Hello", "Ωμέγα", "Привет", "Łódź", "你好", "かな", "한국어", "→∑€"]) {
    assertEquals(scriptFaceText(text).size, 0, text);
  }
  assertEquals(scriptOfCodePoint(0x052f), undefined, "the last of Cyrillic Supplement");
  assertEquals(scriptOfCodePoint(0x0530), "armenian");
  assertEquals(scriptOfCodePoint(0x0600), "arabic");
  assertEquals(scriptOfCodePoint(0x0eff), "lao");
  assertEquals(scriptOfCodePoint(0x1100), undefined, "Hangul Jamo is CJK");
  assertEquals(scriptOfCodePoint(0xfb13), "armenian", "the Armenian ligatures");
  assertEquals(scriptOfCodePoint(0xfb1d), "hebrew", "the Hebrew presentation forms");
  for (const edge of NUMERIC_EDGES) {
    if (!Number.isInteger(edge) || edge < 0x0530) assertEquals(scriptOfCodePoint(edge), undefined);
  }
});

Deno.test("script fonts: mixed text names each script once, in the order it first needs it, and huge text is read to a bound", async () => {
  const found = scriptFaceText("Hello مرحبا שלום مرحبا नमस्ते");
  assertEquals([...found.keys()], ["arabic", "hebrew", "devanagari"]);
  assertEquals(found.get("arabic"), "مرحبامرحبا");
  const huge = scriptFaceText("ب".repeat(1_000_000));
  assertEquals(huge.get("arabic")?.length, 4_000);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      scriptFaceText(word);
      assertEquals(scriptFaceFamily(word), undefined, word);
      assertEquals(sliceFamily(word), undefined, word);
      assertFalse(isSlicedScript(word), word);
    }
  });
});

Deno.test("script fonts: a slice id of any script makes a path inside that script's folder, and nothing else does", () => {
  // Every script's id names its own folder and file.
  assertEquals(fontSliceFile("arabic-000"), "arabic/000.woff2");
  assertEquals(fontSliceFile("canvas-006"), "canvas/006.woff2");
  assertEquals(fontSliceFile("canvasmono-002"), "canvasmono/002.woff2");
  assertEquals(fontSliceFile("sc-004"), "sc/004.woff2");
  assertEquals(sliceScriptOf("canvasmono-002"), "canvasmono");
  assertEquals(sliceScriptOf("ethiopic-000"), "ethiopic");
  // Paths, prototype names, scripts outside the list, look-alikes and malformed numbers name none.
  const hostile = [
    ...PATH_ESCAPES,
    ...PROTOTYPE_WORDS.map((word) => `${word}-000`),
    "latin-000",
    "Arabic-000",
    "аrabic-000",
    "arabic-0000",
    "arabic-00",
    "arabic-000\n",
    "arabic-000/../../x",
    "canvas-mono-000",
    `${"a".repeat(1_000)}-000`,
  ];
  for (const id of hostile) {
    assertFalse(isFontSliceId(id), id);
    assertEquals(sliceScriptOf(id), undefined, id);
    assertThrows(() => fontSliceFile(id), ArgumentError, undefined, id);
  }
});

Deno.test("script fonts: the first load is Latin, Cyrillic and Greek of the canvas face and the canvas mono face", () => {
  assertEquals(FIRST_LOAD_SLICES.length, 6);
  for (const id of FIRST_LOAD_SLICES) assert(isFontSliceId(id), id);
  assertEquals(
    new Set(FIRST_LOAD_SLICES.map((id) => sliceScriptOf(id))),
    new Set([CANVAS_SCRIPT, CANVAS_MONO_SCRIPT]),
  );
});

Deno.test("script fonts: a manifest that lists a script outside the closed list, or a slice in another script, is refused", () => {
  const hash = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const slice = (id: string) => ({ id, range: "U+0600-06ff", bytes: 10, sha256: hash });
  const of = (scripts: unknown) => readFontManifest(JSON.stringify({ version: 1, scripts }));
  assert(of([{ id: "arabic", slices: [slice("arabic-000")] }]).ok);
  assertFalse(of([{ id: "latin", slices: [slice("arabic-000")] }]).ok, "a script not listed");
  assertFalse(of([{ id: "hebrew", slices: [slice("arabic-000")] }]).ok, "a slice of another");
  assertFalse(of([{ id: "canvas", slices: [slice("canvasmono-000")] }]).ok, "a longer name");
  assertFalse(
    of([{ id: "arabic", slices: [slice("arabic-000"), slice("arabic-000")] }]).ok,
    "an id twice",
  );
  assertFalse(
    of([{ id: "arabic", slices: [{ ...slice("arabic-000"), bytes: MAX_FONT_SLICE_BYTES + 1 }] }])
      .ok,
    "a slice over the size cap",
  );
  for (const word of PROTOTYPE_WORDS) {
    assertFalse(of([{ id: word, slices: [slice("arabic-000")] }]).ok, word);
  }
});

Deno.test("script fonts: the canvas stacks name only bundled faces before their generic family", () => {
  const bundled = new Set([
    CANVAS_FAMILY,
    CANVAS_MONO_FAMILY,
    ...SCRIPT_FACES.map((script) => script.family),
    ...Object.values(CJK_FAMILIES),
  ]);
  for (
    const [stack, generic] of [[CANVAS_FONT_STACK, "sans-serif"], [
      CANVAS_MONO_FONT_STACK,
      "monospace",
    ]] as const
  ) {
    const families = familiesIn(stack);
    assertEquals(families.at(-1), generic);
    for (const family of families.slice(0, -1)) assert(bundled.has(family), family);
  }
  assertEquals(familiesIn(CANVAS_FONT_STACK)[0], CANVAS_FAMILY);
  assertEquals(familiesIn(CANVAS_MONO_FONT_STACK).slice(0, 2), [CANVAS_MONO_FAMILY, CANVAS_FAMILY]);
});

Deno.test("script fonts: every face of the list falls to the bundled faces before any face of the system", () => {
  const bundled = new Set([
    CANVAS_FAMILY,
    CANVAS_MONO_FAMILY,
    ...SCRIPT_FACES.map((script) => script.family),
    ...Object.values(CJK_FAMILIES),
  ]);
  for (const font of Object.values(FONT_CATALOG)) {
    const families = familiesIn(fontStack(font.id));
    assertEquals(families[0], font.family);
    const firstSystem = families.findIndex((family, index) => index > 0 && !bundled.has(family));
    const lastBundled = families.findLastIndex((family) => bundled.has(family));
    assert(lastBundled < firstSystem, `${font.id}: ${fontStack(font.id)}`);
    assertEquals(new Set(families).size, families.length, `${font.id} names a face once`);
    if (font.generic === "monospace") assertEquals(families[1], CANVAS_MONO_FAMILY, font.id);
  }
});

Deno.test("script fonts: the manifest the app carries lists every face, each holding the words people write in it", async () => {
  const text = await Deno.readTextFile(
    new URL("../../ui/fonts/cjk/manifest.json", import.meta.url),
  );
  const read = readFontManifest(text);
  assert(read.ok, read.ok ? "" : read.reason);
  const scripts = new Map(read.manifest.scripts.map((script) => [script.id, script.slices]));
  assertEquals(new Set(scripts.keys()), new Set(SLICED_SCRIPTS));
  for (const face of [CANVAS_SCRIPT, CANVAS_MONO_SCRIPT]) {
    const index = indexSlices(scripts.get(face) ?? [], () => true);
    assertEquals(index.slicesFor("A"), [`${face}-000`], `${face} holds Latin first`);
    assertEquals(index.slicesFor("Ж"), [`${face}-001`], `${face} holds Cyrillic second`);
    assertEquals(index.slicesFor("Ω"), [`${face}-002`], `${face} holds Greek third`);
    assertEquals(index.slicesFor("ł"), [`${face}-003`], `${face} holds Latin Extended`);
    assertEquals(index.slicesFor("ệ"), [`${face}-006`], `${face} holds Vietnamese`);
  }
  for (const face of SCRIPT_FACES) {
    const slices = scripts.get(face.id) ?? [];
    assertEquals(slices.length, 1, face.id);
    const index = indexSlices(slices, () => true);
    assertEquals(index.slicesFor(SCRIPT_SAMPLES[face.id] ?? ""), [`${face.id}-000`], face.id);
  }
});
