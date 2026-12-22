/**
 * @module
 * Tests for the core handing the page the block faces (#125, ADR-0263): the manifest, a listed
 * face as base64, and a refusal, by name, of anything else: paths, look-alike ids, files changed
 * on disk, missing or of another size, and a build with no manifest.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { join, toFileUrl } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { FACES_MANIFEST_REQUEST, readFacesManifest } from "@notorious/protocol";
import {
  FACE_FILES_URL,
  FontFiles,
  type FontManifests,
  readFacesManifestText,
} from "../ui/fontFiles.ts";
import { FormatError, IOError, NotFoundError, NotoriousError } from "@notorious/validation/errors";

/**
 * The base64 SHA-256 of some bytes.
 */
async function hashOf(bytes: Uint8Array): Promise<string> {
  return encodeBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))));
}

/**
 * Runs `body` with a fonts folder holding one face, `inter-latin`, and its manifest text.
 */
async function withFolder(
  body: (folder: URL, manifest: string, bytes: Uint8Array) => Promise<void>,
  options: { readonly listed?: Uint8Array } = {},
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-faces-" });
  try {
    const bytes = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 253]);
    await Deno.writeFile(join(root, "inter-latin.woff2"), bytes);
    // A file that must never be reachable by an id, beside the faces and above them.
    await Deno.writeTextFile(join(root, "secret.txt"), "secret");
    const listed = options.listed ?? bytes;
    const manifest = JSON.stringify({
      version: 1,
      faces: [{
        id: "inter-latin",
        family: "Inter",
        weight: "100 900",
        range: "U+0000-00ff",
        bytes: listed.length,
        sha256: await hashOf(listed),
      }],
    });
    await body(new URL(`${toFileUrl(root).href}/`), manifest, bytes);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("face files: the manifest, and a listed face as base64 bytes", async () => {
  await withFolder(async (folder, manifest, bytes) => {
    const fonts = new FontFiles(undefined, folder);
    assertEquals(await fonts.answerFace(manifest, FACES_MANIFEST_REQUEST), manifest);
    assertEquals(decodeBase64(await fonts.answerFace(manifest, "inter-latin")), bytes);
    // Asked again, from the manifest it already parsed.
    assertEquals(decodeBase64(await fonts.answerFace(manifest, "inter-latin")), bytes);
  });
});

Deno.test("face files: hostile requests are refused by name and never reach the disk", async () => {
  await withFolder(async (folder, manifest) => {
    const fonts = new FontFiles(undefined, folder);
    // Paths, look-alike ids, ids of the other kinds of file, prototype names, and values that are
    // not text at all.
    const requests: unknown[] = [
      "../secret.txt",
      "..\\secret",
      "secret",
      "inter-latin/../secret",
      "inter-latin.woff2",
      "../inter-latin",
      "inter-cyrillic",
      "noto-sans-latin",
      "Inter-latin",
      "intеr-latin",
      "",
      "inter-latin\0",
      "x".repeat(100_000),
      ...PROTOTYPE_WORDS,
      undefined,
      null,
      4,
      { toString: () => "inter-latin" },
      ["inter-latin"],
    ];
    // Every one is refused by name, and none leaves a mark on the prototypes.
    await expectPrototypeUntouched(async () => {
      for (const request of requests) {
        await assertRejects(
          () => fonts.answerFace(manifest, request),
          NotoriousError,
          "not a font",
        );
      }
    });
  });
});

Deno.test("face files: a face changed on disk, missing, or of another size is refused, not handed over", async () => {
  await withFolder(async (folder, manifest) => {
    const fonts = new FontFiles(undefined, folder);
    const file = new URL("inter-latin.woff2", folder);
    // Tampered with the same size, then a different size.
    await Deno.writeFile(file, new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9]));
    await assertRejects(
      () => fonts.answerFace(manifest, "inter-latin"),
      FormatError,
      "not the one the manifest lists",
    );
    await Deno.writeFile(file, new Uint8Array([1]));
    await assertRejects(
      () => fonts.answerFace(manifest, "inter-latin"),
      FormatError,
      "not the one the manifest lists",
    );
    await Deno.remove(file);
    await assertRejects(
      () => fonts.answerFace(manifest, "inter-latin"),
      IOError,
      "could not be read",
    );
  });
});

Deno.test("face files: a face the manifest lists with another hash than its file is refused", async () => {
  await withFolder(async (folder, manifest) => {
    await assertRejects(
      () => new FontFiles(undefined, folder).answerFace(manifest, "inter-latin"),
      FormatError,
      "not the one the manifest lists",
    );
  }, { listed: new Uint8Array([7, 7, 7, 7, 7, 7, 7, 7]) });
});

Deno.test("face files: a build with no manifest, or a manifest that is not one, hands nothing over", async () => {
  await withFolder(async (folder) => {
    const fonts = new FontFiles(undefined, folder);
    for (const manifest of [null, undefined]) {
      await assertRejects(
        () => fonts.answerFace(manifest, "inter-latin"),
        NotFoundError,
        "carries no block faces",
      );
      await assertRejects(
        () => fonts.answerFace(manifest, "faces"),
        NotFoundError,
        "carries no block faces",
      );
    }
    await assertRejects(() => fonts.answerFace("{}", "inter-latin"), FormatError);
    await assertRejects(() => fonts.answerFace("not json", "inter-latin"), FormatError, "not JSON");
    await assertRejects(
      () => fonts.answerFace(JSON.stringify({ version: 1, faces: [] }), "inter-latin"),
      Error,
    );
  });
  assertEquals(await readFacesManifestText(new URL("file:///nowhere-at-all/fonts/")), undefined);
});

Deno.test("face files: one function answers by the kind of id, and the kinds never cross", async () => {
  await withFolder(async (folder, manifest, bytes) => {
    const fonts = new FontFiles(undefined, folder);
    const manifests: FontManifests = { cjk: null, faces: manifest };
    assertEquals(await fonts.handle(manifests, "faces"), manifest);
    assertEquals(decodeBase64(await fonts.handle(manifests, "inter-latin")), bytes);
    // No CJK manifest, so a CJK id or "manifest" is refused; and a face id never reads CJK files.
    await assertRejects(() => fonts.handle(manifests, "manifest"), NotFoundError, "no CJK fonts");
    await assertRejects(() => fonts.handle(manifests, "sc-004"), NotFoundError, "no CJK fonts");
    await assertRejects(
      () => fonts.handle({ cjk: manifest }, "inter-latin"),
      NotFoundError,
      "no block",
    );
    await assertRejects(() => fonts.handle({}, "faces"), NotFoundError, "no block faces");
    await assertRejects(() => fonts.handle(manifests, 5), Error);
  });
});

Deno.test("face files: the build's own folder hands over every face its manifest lists, as it hashes", async () => {
  const text = await readFacesManifestText();
  assert(text !== undefined, "the build carries the block faces");
  const fonts = new FontFiles(undefined, FACE_FILES_URL);
  assertEquals(await fonts.answerFace(text, FACES_MANIFEST_REQUEST), text);
  const read = readFacesManifest(text);
  assert(read.ok);
  // Eleven faces in Latin and Cyrillic; Noto Sans is handed over with the slices (ADR-0415).
  assertEquals(read.manifest.faces.length, 22);
  for (const face of read.manifest.faces) {
    const bytes = decodeBase64(await fonts.answerFace(text, face.id));
    assertEquals(bytes.length, face.bytes, face.id);
    assertEquals(await hashOf(bytes), face.sha256, face.id);
    assertEquals(new TextDecoder().decode(bytes.slice(0, 4)), "wOF2", `${face.id} is woff2`);
  }
});
