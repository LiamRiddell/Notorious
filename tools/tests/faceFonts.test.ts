import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { readFacesManifest } from "@notorious/protocol";
import { FACE_FONTS, KIT_FONTS, PAGE_FONTS } from "../kitStyles.ts";
import {
  FACE_FONTS_FOLDER,
  faceProblems,
  FACES_MANIFEST_FILE,
  facesManifestText,
} from "../faceFonts.ts";

/**
 * Copies the face files and the manifest to a temporary folder, runs `body` with it, removes it.
 */
async function withCopy(body: (folder: URL, root: string) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-face-tool-" });
  try {
    for (const font of FACE_FONTS) {
      await Deno.copyFile(new URL(font.file, FACE_FONTS_FOLDER), join(root, font.file));
    }
    await Deno.copyFile(new URL(FACES_MANIFEST_FILE, FACE_FONTS_FOLDER), join(root, "faces.json"));
    await body(new URL(`${toFileUrl(root).href}/`), root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("face fonts tool: the folder the app carries agrees with its manifest, byte for byte", async () => {
  assertEquals(await faceProblems(), []);
  const written = await Deno.readTextFile(new URL(FACES_MANIFEST_FILE, FACE_FONTS_FOLDER));
  assertEquals(await facesManifestText(), written);
});

Deno.test("face fonts tool: the manifest lists the block faces and not the kit's two, each once", async () => {
  const read = readFacesManifest(await facesManifestText());
  assert(read.ok);
  const faces = read.manifest.faces;
  assertEquals(faces.length, FACE_FONTS.length);
  assertEquals(new Set(faces.map((face) => face.id)).size, FACE_FONTS.length);
  const inPage = new Set(PAGE_FONTS.map((font) => font.family));
  for (const face of faces) assert(!inPage.has(face.family), face.family);
  assertEquals(KIT_FONTS.length, FACE_FONTS.length + PAGE_FONTS.length);
});

Deno.test("face fonts tool: a changed or missing file is a named problem", async () => {
  await withCopy(async (folder, root) => {
    assertEquals(await faceProblems(folder), []);
    await Deno.writeFile(join(root, "inter-latin.woff2"), new Uint8Array([1, 2, 3]));
    const changed = await faceProblems(folder);
    assertEquals(changed.length, 1);
    assertStringIncludes(changed.join(), "inter-latin.woff2 is not the file the manifest lists");
    await Deno.remove(join(root, "lora-cyrillic.woff2"));
    const missing = await faceProblems(folder);
    assertEquals(missing.length, 1);
    assertStringIncludes(missing.join(), "a face file cannot be read");
  });
});

Deno.test("face fonts tool: a manifest that cannot be read, or says another thing, is the one problem", async () => {
  await withCopy(async (folder, root) => {
    await Deno.writeTextFile(join(root, "faces.json"), "not json");
    assertEquals(await faceProblems(folder), ["the faces manifest is not JSON"]);
    await Deno.remove(join(root, "faces.json"));
    assertEquals(await faceProblems(folder), ["faces.json cannot be read"]);
    // Right shape, different words (a weight edited by hand): the files make another manifest.
    const text = await facesManifestText(folder);
    await Deno.writeTextFile(join(root, "faces.json"), text.replace('"100 900"', '"100 800"'));
    assertEquals(await faceProblems(folder), ["the manifest is not the one the files make"]);
  });
  assertEquals((await faceProblems(new URL("file:///nowhere-at-all/fonts/"))).length, 1);
});
