/**
 * @module
 * Tests for the contract of the block faces the core hands the page (#125, ADR-0263): the
 * manifest, the face ids that can name only a file in the fonts folder, and the choice of files
 * for a typeface and a text.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  FACE_ID_PATTERN,
  faceFile,
  facesFor,
  type FacesManifest,
  familiesOf,
  isFaceId,
  MAX_FACE_FAMILY_LIST,
  MAX_FACES_MANIFEST_LENGTH,
  readFacesManifest,
} from "../module.ts";

const HASH = "MQDndehhbNJhG+7PojpCY9cDdYZ4m0PwNSNqLm+9TGI=";
const LATIN = "U+0000-00ff,U+0131,U+2000-206f";
const CYRILLIC = "U+0301,U+0400-045f,U+0490-0491";

/**
 * A manifest of two typefaces, each in Latin and Cyrillic, with `change` applied to the text.
 */
function manifestText(change: (value: Record<string, unknown>) => void = () => {}): string {
  const face = (id: string, family: string, range: string) => ({
    id,
    family,
    weight: "100 900",
    range,
    bytes: 1000,
    sha256: HASH,
  });
  const value: Record<string, unknown> = {
    version: 1,
    faces: [
      face("inter-latin", "Inter", LATIN),
      face("inter-cyrillic", "Inter", CYRILLIC),
      face("noto-serif-latin", "Noto Serif", LATIN),
      face("noto-serif-cyrillic", "Noto Serif", CYRILLIC),
    ],
  };
  change(value);
  return JSON.stringify(value);
}

function manifestOf(): FacesManifest {
  const read = readFacesManifest(manifestText());
  assert(read.ok);
  return read.manifest;
}

Deno.test("face fonts: a manifest is read when its shape is right", () => {
  const read = readFacesManifest(manifestText());
  assert(read.ok);
  assertEquals(read.manifest.faces.map((face) => face.id), [
    "inter-latin",
    "inter-cyrillic",
    "noto-serif-latin",
    "noto-serif-cyrillic",
  ]);
});

/**
 * A manifest text in which `field` of the face at `index` is `value`.
 */
function withFace(index: number, field: string, value: unknown): string {
  return manifestText((manifest) => {
    const faces = manifest["faces"];
    if (!Array.isArray(faces)) throw new Error("the manifest has no faces");
    const face: unknown = faces[index];
    if (typeof face !== "object" || face === null) throw new Error("no such face");
    Reflect.set(face, field, value);
  });
}

Deno.test("face fonts: a manifest that is not right is refused with a reason, never read", () => {
  // Each pair is a manifest text and a word its refusal must hold.
  const refused: [string, string][] = [
    ["", "empty"],
    ["not json", "not JSON"],
    ["[]", "manifest"],
    [manifestText((manifest) => manifest["version"] = 2), "version"],
    [manifestText((manifest) => manifest["faces"] = []), "faces"],
    // An id that could name a path, a file with an extension, or a prototype name.
    [withFace(0, "id", "../inter-latin"), "id"],
    [withFace(0, "id", "inter-latin.woff2"), "id"],
    [withFace(0, "id", "inter"), "id"],
    [withFace(0, "id", "__proto__-latin"), "id"],
    // Words that would break out of the style rule a face becomes.
    [withFace(0, "family", 'X"; } body { x: y'), "family"],
    [withFace(0, "weight", "400; color: red"), "weight"],
    [withFace(0, "range", "U+0-ffffff,*"), "range"],
    // Sizes that are none, huge or fractional, and a hash of the wrong shape.
    [withFace(0, "bytes", 0), "bytes"],
    [withFace(0, "bytes", 10 ** 9), "bytes"],
    [withFace(0, "bytes", 1.5), "bytes"],
    [withFace(0, "sha256", "short"), "sha256"],
    // The same id twice, and a range that runs backwards.
    [withFace(1, "id", "inter-latin"), "listed twice"],
    [withFace(1, "range", "U+5-1"), "range"],
  ];
  for (const [source, word] of refused) {
    const read = readFacesManifest(source);
    assert(!read.ok, `${source.slice(0, 60)} was refused`);
    assert(read.reason.length > 0 && read.reason.includes(word), `${word}: ${read.reason}`);
  }
  // A manifest past the length the page reads is refused before it is parsed.
  assert(!readFacesManifest("x".repeat(MAX_FACES_MANIFEST_LENGTH + 1)).ok);
});

Deno.test("face fonts: a face id makes a file name in the fonts folder and nothing else", () => {
  assertEquals(faceFile("inter-latin"), "inter-latin.woff2");
  assertEquals(faceFile("dm-mono-400-latin"), "dm-mono-400-latin.woff2");
  // Empty and partial ids, paths, extensions, look-alike letters, the other kinds of request and
  // values that are not text: none is a face id and none makes a path.
  const hostile: unknown[] = [
    "",
    "inter",
    "inter-latin ",
    "Inter-latin",
    "inter_latin",
    "../inter-latin",
    "..\\inter-latin",
    "a/b-latin",
    "inter-latin/../../x",
    "inter-latin.woff2",
    "inter-latin\n",
    "inter-latin\0",
    "-inter-latin",
    "inter--latin",
    "inter-greek",
    "intеr-latin",
    "x".repeat(100_000),
    ...PROTOTYPE_WORDS,
    "manifest",
    "faces",
    "sc-004",
    undefined,
    null,
    7,
    ["inter-latin"],
    { toString: () => "inter-latin" },
  ];
  for (const id of hostile) {
    assertEquals(isFaceId(id), false, String(id).slice(0, 40));
    if (typeof id === "string") assertThrows(() => faceFile(id), Error, "not a face id");
  }
  assert(FACE_ID_PATTERN.test("noto-serif-cyrillic"));
});

Deno.test("face fonts: a font family list is read to its names, unquoted", () => {
  assertEquals(familiesOf('"Inter", "Noto Sans JP", \'Lora\', sans-serif'), [
    "Inter",
    "Noto Sans JP",
    "Lora",
    "sans-serif",
  ]);
  assertEquals(familiesOf("Inter"), ["Inter"]);
  assertEquals(familiesOf(""), []);
  assertEquals(familiesOf(",,"), []);
  assertEquals(familiesOf("x".repeat(MAX_FACE_FAMILY_LIST + 1)), []);
  for (const value of [undefined, null, 4, {}, ["Inter"]]) assertEquals(familiesOf(value), []);
});

Deno.test("face fonts: the files a text needs are the ones whose range holds a character of it", () => {
  const manifest = manifestOf();
  const stack = '"Inter", "Noto Sans JP", sans-serif';
  // Nothing typed yet means the everyday Latin text.
  assertEquals(facesFor(manifest, stack, ""), ["inter-latin"]);
  assertEquals(facesFor(manifest, stack, "Hello, world"), ["inter-latin"]);
  assertEquals(facesFor(manifest, stack, "Привет"), ["inter-cyrillic"]);
  assertEquals(facesFor(manifest, stack, "Hi Привет"), ["inter-latin", "inter-cyrillic"]);
  assertEquals(facesFor(manifest, '"Noto Serif", serif', "Ж"), ["noto-serif-cyrillic"]);
  // A typeface the manifest does not list, a script it does not cover and a list with none.
  assertEquals(facesFor(manifest, '"Bricolage Grotesque", sans-serif', "abc"), []);
  assertEquals(facesFor(manifest, stack, "你好"), []);
  assertEquals(facesFor(manifest, "sans-serif", "abc"), []);
});

Deno.test("face fonts: hostile family lists and texts choose nothing they should not, and never throw", () => {
  const manifest = manifestOf();
  for (const family of [...PROTOTYPE_WORDS, undefined, null, 5, {}, "", '"Inter', "Inteг"]) {
    assertEquals(facesFor(manifest, family, "abc"), [], String(family));
  }
  // Look-alike letters and lone surrogates are other characters, not Latin ones.
  assertEquals(facesFor(manifest, "Inter", "\ud800"), []);
  assertEquals(facesFor(manifest, "Inter", "\u{1f600}"), []);
  // A huge text costs a bounded look and still answers.
  assertEquals(facesFor(manifest, "Inter", "Ж".repeat(1_000_000)), ["inter-cyrillic"]);
  assertEquals(facesFor(manifest, "Inter", "a".repeat(1_000_000)), ["inter-latin"]);
});
