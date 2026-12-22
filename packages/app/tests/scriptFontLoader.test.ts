/**
 * @module
 * Tests for the canvas faces and the script faces as the page brings them in (ADR-0415): the first
 * load is asked for at once and redrawn once, each script's text asks for its own face's slice and
 * registers it under that face's family, the canvas mono face is asked for only where a stack
 * names it, and a slice whose hash does not match, a hostile file, a prototype name or an oversized
 * text is refused without stopping anything else.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  CANVAS_FAMILY,
  CANVAS_FONT_STACK,
  CANVAS_MONO_FAMILY,
  CANVAS_MONO_FONT_STACK,
  FIRST_LOAD_SLICES,
  FONT_MANIFEST_REQUEST,
  SCRIPT_FACES,
} from "@notorious/protocol";
import { bytesToBase64 } from "../src/base64.ts";
import { CjkFontLoader, type CjkFontPort } from "../src/cjkFontLoader.ts";
import { sha256Base64Of } from "../src/sha256.ts";

/**
 * A word of each script with a face of its own.
 */
const SAMPLES: Readonly<Record<string, string>> = Object.freeze({
  arabic: "مرحبا",
  hebrew: "שלום",
  devanagari: "नमस्ते",
  bengali: "হ্যালো",
  gurmukhi: "ਸਤ",
  gujarati: "નમસ્તે",
  oriya: "ନମସ୍କାର",
  tamil: "வணக்கம்",
  telugu: "హలో",
  kannada: "ಹಲೋ",
  malayalam: "ഹലോ",
  sinhala: "ආයුබෝවන්",
  thai: "สวัสดี",
  lao: "ສະບາຍດີ",
  myanmar: "မင်္ဂလာပါ",
  georgian: "გამარჯობა",
  ethiopic: "ሰላም",
  khmer: "សួស្តី",
  armenian: "Բարեւ",
});

/**
 * The canvas faces' slices in the fake manifest: Latin, Cyrillic, Greek, then Latin Extended.
 */
const CANVAS_RANGES = ["U+0000-00ff", "U+0400-045f", "U+0370-03ff", "U+0100-024f"];

/**
 * The bytes of a fake slice.
 */
function bytesOf(seed: number, length = 48): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (seed * 31 + index * 7) & 255);
}

/**
 * The fake manifest's slices: the two canvas faces' four each and one for every script face, its
 * range the script's own blocks.
 */
function fakeSlices(): Map<string, { readonly range: string; readonly bytes: Uint8Array }> {
  const slices = new Map<string, { readonly range: string; readonly bytes: Uint8Array }>();
  let seed = 1;
  for (const script of ["canvas", "canvasmono"]) {
    CANVAS_RANGES.forEach((range, index) => {
      slices.set(`${script}-00${index}`, { range, bytes: bytesOf(seed++) });
    });
  }
  for (const face of SCRIPT_FACES) {
    const range = face.blocks.map(([first, last]) => `U+${first.toString(16)}-${last.toString(16)}`)
      .join(",");
    slices.set(`${face.id}-000`, { range, bytes: bytesOf(seed++) });
  }
  return slices;
}

/**
 * A fake core and page over the fake manifest; `tamper` changes what the core answers.
 */
async function setup(
  tamper: {
    slice?: (id: string, base64: string) => unknown;
    addFace?: (family: string) => Promise<void> | undefined;
  } = {},
) {
  // The manifest lists every fake slice with its real size and hash, by script.
  const files = fakeSlices();
  const scripts = new Map<string, unknown[]>();
  for (const [id, file] of files) {
    const script = id.slice(0, id.lastIndexOf("-"));
    const sha256 = await sha256Base64Of(file.bytes, globalThis);
    const listed = { id, range: file.range, bytes: file.bytes.length, sha256 };
    scripts.set(script, [...(scripts.get(script) ?? []), listed]);
  }
  const manifest = JSON.stringify({
    version: 1,
    scripts: [...scripts].map(([id, slices]) => ({ id, slices })),
  });
  const hash = await sha256Base64Of(new TextEncoder().encode(manifest), globalThis);
  // The fake core answers from the files, as tampered; the page records what it registers.
  const asked: string[] = [];
  const added: { family: string; range: string }[] = [];
  let changed = 0;
  const port: CjkFontPort = {
    request: (what) => {
      asked.push(what);
      if (what === FONT_MANIFEST_REQUEST) return Promise.resolve(manifest);
      const file = files.get(what);
      if (file === undefined) return Promise.resolve(undefined);
      const base64 = bytesToBase64(file.bytes);
      return Promise.resolve(tamper.slice === undefined ? base64 : tamper.slice(what, base64));
    },
    expectedManifestHash: () => hash,
    sha256: (bytes) => sha256Base64Of(bytes, globalThis),
    addFace: async (family, _bytes, range) => {
      await tamper.addFace?.(family);
      added.push({ family, range });
    },
    language: () => "en-US",
    changed: () => changed++,
    now: () => 1_000,
  };
  return { loader: new CjkFontLoader(port), asked, added, changed: () => changed, files };
}

Deno.test("script font loader: the first load is asked for at once and draws again once", async () => {
  const run = await setup();
  run.loader.preload(FIRST_LOAD_SLICES);
  await run.loader.idle();
  assertEquals(run.asked, [FONT_MANIFEST_REQUEST, ...FIRST_LOAD_SLICES]);
  assertEquals(
    run.added.map((face) => face.family).sort(),
    [...Array(3).fill(CANVAS_FAMILY), ...Array(3).fill(CANVAS_MONO_FAMILY)].sort(),
  );
  assertEquals(run.changed(), 1, "one redraw for the whole first load");
  run.loader.preload(FIRST_LOAD_SLICES);
  await run.loader.idle();
  run.loader.want("Hello, wörld", CANVAS_FONT_STACK);
  await run.loader.idle();
  assertEquals(run.asked.length, 7, "nothing loaded is asked for again, and Latin-1 needs nothing");
});

for (const face of SCRIPT_FACES) {
  Deno.test(`script font loader: ${face.id} text brings in ${face.family} and nothing else`, async () => {
    const run = await setup();
    run.loader.want(`Note: ${SAMPLES[face.id] ?? ""}`, CANVAS_FONT_STACK);
    await run.loader.idle();
    assertEquals(run.asked, [FONT_MANIFEST_REQUEST, `${face.id}-000`]);
    assertEquals(run.added.map((added) => added.family), [face.family]);
    assertEquals(run.changed(), 1);
  });
}

Deno.test("script font loader: Latin Extended asks the canvas face, and the canvas mono face only where the stack names it", async () => {
  const run = await setup();
  run.loader.want("Łódź", CANVAS_FONT_STACK);
  await run.loader.idle();
  assertEquals(run.asked.slice(1), ["canvas-003"]);
  run.loader.want("Łódź", CANVAS_MONO_FONT_STACK);
  await run.loader.idle();
  assertEquals(run.asked.slice(1), ["canvas-003", "canvasmono-003"]);
  assertEquals(run.added.map((face) => face.family), [CANVAS_FAMILY, CANVAS_MONO_FAMILY]);
});

Deno.test("script font loader: text in several scripts brings each face in one batch, with one redraw", async () => {
  const run = await setup();
  run.loader.want("مرحبا שלום", CANVAS_FONT_STACK);
  run.loader.want("สวัสดี", CANVAS_FONT_STACK);
  await run.loader.idle();
  assertEquals(new Set(run.asked.slice(1)), new Set(["arabic-000", "hebrew-000", "thai-000"]));
  assertEquals(run.changed(), 1);
});

Deno.test("script font loader: a slice whose bytes do not match the manifest's hash is refused, and the rest still arrive", async () => {
  const run = await setup({
    slice: (id, base64) => id === "arabic-000" ? bytesToBase64(bytesOf(999)) : base64,
  });
  run.loader.want("مرحبا שלום", CANVAS_FONT_STACK);
  await run.loader.idle();
  assertFalse(run.loader.loaded().has("arabic-000"));
  assert(run.loader.loaded().has("hebrew-000"));
  assertEquals(run.added.map((face) => face.family), ["Noto Sans Hebrew"]);
  run.loader.want("مرحبا", CANVAS_FONT_STACK);
  await run.loader.idle();
  assertEquals(run.asked.filter((id) => id === "arabic-000").length, 1, "left alone a while");
});

Deno.test("script font loader: a hostile file is refused, whatever the core hands over", async () => {
  const answers: readonly unknown[] = [
    "",
    "not base64 at all!",
    "A".repeat(400_000),
    bytesToBase64(bytesOf(5, 47)),
    bytesToBase64(bytesOf(5, 49)),
    { toString: () => "AAAA" },
    null,
    42,
  ];
  for (const answer of answers) {
    const run = await setup({ slice: () => answer });
    run.loader.want("שלום", CANVAS_FONT_STACK);
    await run.loader.idle();
    assertEquals(run.added, [], String(answer).slice(0, 20));
    assertEquals(run.changed(), 0);
  }
  // Bytes that match but that the browser does not read as a font are refused by its font set.
  const broken = await setup({
    addFace: (family) =>
      family === "Noto Sans Thai"
        ? Promise.reject(new DOMException("not a font", "SyntaxError"))
        : undefined,
  });
  broken.loader.want("สวัสดี שלום", CANVAS_FONT_STACK);
  await broken.loader.idle();
  assertFalse(broken.loader.loaded().has("thai-000"));
  assert(broken.loader.loaded().has("hebrew-000"));
});

Deno.test("script font loader: prototype names, malformed ids and oversized text ask for nothing they should not", async () => {
  const run = await setup();
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      run.loader.want(word, word);
      await run.loader.idle();
      run.loader.preload([word, `${word}-000`]);
      await run.loader.idle();
    }
    run.loader.preload(["../canvas-000", "canvas-000/x", "latin-000", "canvas-999"]);
    await run.loader.idle();
  });
  assertEquals(run.asked.filter((what) => what !== FONT_MANIFEST_REQUEST), [], "none is listed");
  assertEquals(run.added, []);
  run.loader.want("ب".repeat(1_000_000), CANVAS_FONT_STACK);
  await run.loader.idle();
  run.loader.want("ب".repeat(30_000), CANVAS_FONT_STACK);
  await run.loader.idle();
  assertEquals(run.asked.filter((what) => what === "arabic-000").length, 1);
});
