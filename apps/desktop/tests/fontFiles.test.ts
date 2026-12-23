import { assert, assertEquals, assertRejects } from "@std/assert";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { join, toFileUrl } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { FONT_MANIFEST_REQUEST, fontSliceFile, readFontManifest } from "@notorious/protocol";
import { FONT_FILES_URL, FontFiles, readFontManifestText } from "../ui/fontFiles.ts";
import { FormatError, IOError, NotFoundError, NotoriousError } from "@notorious/validation/errors";

/**
 * The base64 SHA-256 of some bytes.
 */
async function hashOf(bytes: Uint8Array): Promise<string> {
  return encodeBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))));
}

/**
 * Runs `body` with a fonts folder holding one slice, `sc-004`, and its manifest text.
 */
async function withFolder(
  body: (folder: URL, manifest: string, bytes: Uint8Array) => Promise<void>,
  options: { readonly listed?: Uint8Array } = {},
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-fonts-" });
  try {
    const bytes = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 253]);
    await Deno.mkdir(join(root, "sc"));
    await Deno.writeFile(join(root, fontSliceFile("sc-004")), bytes);
    const listed = options.listed ?? bytes;
    const manifest = JSON.stringify({
      version: 1,
      scripts: [{
        id: "sc",
        slices: [{
          id: "sc-004",
          range: "U+4e00-4e10",
          bytes: listed.length,
          sha256: await hashOf(listed),
        }],
      }],
    });
    await body(new URL(`${toFileUrl(root).href}/`), manifest, bytes);
  } finally {
    await removeWithRetry(root);
  }
}

Deno.test("font files: the manifest, and a listed slice as base64 bytes", async () => {
  await withFolder(async (folder, manifest, bytes) => {
    const fonts = new FontFiles(folder);
    assertEquals(await fonts.answer(manifest, FONT_MANIFEST_REQUEST), manifest);
    assertEquals(decodeBase64(await fonts.answer(manifest, "sc-004")), bytes);
    // Asked again, from the manifest it already parsed.
    assertEquals(decodeBase64(await fonts.answer(manifest, "sc-004")), bytes);
  });
});

Deno.test("font files: hostile requests are refused by name and never reach the disk", async () => {
  await withFolder(async (folder, manifest) => {
    const fonts = new FontFiles(folder);
    // Paths, look-alike ids, prototype names and values that are not text at all.
    const requests: unknown[] = [
      "../manifest.json",
      "sc/004",
      "sc-004/../../x",
      "sc-005",
      "jp-004",
      "SC-004",
      "",
      "sc-004\0",
      "x".repeat(100_000),
      ...PROTOTYPE_WORDS,
      undefined,
      null,
      4,
      { toString: () => "sc-004" },
      ["sc-004"],
    ];
    await expectPrototypeUntouched(async () => {
      for (const request of requests) {
        await assertRejects(() => fonts.answer(manifest, request), NotoriousError, "not a font");
      }
    });
  });
});

Deno.test("font files: a file changed on disk, missing, or of another size is refused, not handed over", async () => {
  await withFolder(async (folder, manifest) => {
    const fonts = new FontFiles(folder);
    await Deno.writeFile(
      new URL(fontSliceFile("sc-004"), folder),
      new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9]),
    );
    await assertRejects(
      () => fonts.answer(manifest, "sc-004"),
      FormatError,
      "not the one the manifest lists",
    );
    await Deno.writeFile(new URL(fontSliceFile("sc-004"), folder), new Uint8Array([1]));
    await assertRejects(
      () => fonts.answer(manifest, "sc-004"),
      FormatError,
      "not the one the manifest lists",
    );
    await Deno.remove(new URL(fontSliceFile("sc-004"), folder));
    await assertRejects(() => fonts.answer(manifest, "sc-004"), IOError, "could not be read");
  });
});

Deno.test("font files: a build with no manifest, or a manifest that is not one, hands nothing over", async () => {
  await withFolder(async (folder) => {
    const fonts = new FontFiles(folder);
    for (const manifest of [null, undefined]) {
      await assertRejects(
        () => fonts.answer(manifest, "sc-004"),
        NotFoundError,
        "carries no CJK fonts",
      );
      await assertRejects(
        () => fonts.answer(manifest, "manifest"),
        NotFoundError,
        "carries no CJK fonts",
      );
    }
    await assertRejects(() => fonts.answer("{}", "sc-004"), FormatError);
    await assertRejects(() => fonts.answer("not json", "sc-004"), FormatError, "not JSON");
    await assertRejects(
      () =>
        fonts.answer(JSON.stringify({ version: 1, scripts: [{ id: "sc", slices: [] }] }), "sc-004"),
      Error,
    );
  });
  assertEquals(await readFontManifestText(new URL("file:///nowhere-at-all/fonts/")), undefined);
});

Deno.test("font files: a slice the manifest lists with another hash than its file is refused", async () => {
  await withFolder(async (folder, manifest) => {
    await assertRejects(
      () => new FontFiles(folder).answer(manifest, "sc-004"),
      FormatError,
      "not the one the manifest lists",
    );
  }, { listed: new Uint8Array([7, 7, 7, 7, 7, 7, 7, 7]) });
});

Deno.test("font files: the build's own folder hands over every slice its manifest lists, as it hashes", async () => {
  const text = await readFontManifestText();
  assert(text !== undefined, "the build carries the CJK fonts");
  const fonts = new FontFiles(FONT_FILES_URL);
  assertEquals(await fonts.answer(text, FONT_MANIFEST_REQUEST), text);
  const read = readFontManifest(text);
  assert(read.ok);
  let count = 0;
  for (const script of read.manifest.scripts) {
    for (const slice of script.slices) {
      const bytes = decodeBase64(await fonts.answer(text, slice.id));
      assertEquals(bytes.length, slice.bytes, slice.id);
      assertEquals(await hashOf(bytes), slice.sha256, slice.id);
      count++;
    }
  }
  assert(count > 400, `${count} slices`);
});

Deno.test("font files: a script face's slice and a canvas slice are handed over by id, and a look-alike is refused (ADR-0415)", async () => {
  const text = await readFontManifestText();
  assert(text !== undefined, "the build carries the sliced fonts");
  const fonts = new FontFiles(FONT_FILES_URL);
  for (const id of ["canvas-000", "canvasmono-002", "arabic-000", "ethiopic-000"]) {
    const bytes = decodeBase64(await fonts.handle({ cjk: text }, id));
    assertEquals(new TextDecoder().decode(bytes.slice(0, 4)), "wOF2", id);
  }
  const hostile = ["аrabic-000", "latin-000", "arabic-999", "canvas-mono-000", "../arabic-000"];
  for (const id of hostile) {
    await assertRejects(() => fonts.handle({ cjk: text }, id), NotoriousError, undefined, id);
  }
});
