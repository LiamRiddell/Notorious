/**
 * @module
 * The block faces the core hands the page (#125, ADR-0263): the Latin and Cyrillic files of the
 * closed font list (`FACE_FONTS`), listed in `packages/ui/fonts/faces.json` with each file's
 * family, weight, characters, size and SHA-256. The core and the page check every file against
 * that manifest, and the page's head names the manifest's own hash.
 *
 *     deno run --allow-read --allow-write=packages/ui/fonts tools/faceFonts.ts
 *
 * writes the manifest from the files. `faceProblems` is the read-only check that the manifest and
 * the files agree, run by the tests, so a file replaced without the manifest is caught.
 */
import { encodeBase64 } from "@std/encoding";
import { type FacesManifest, readFacesManifest } from "@notorious/protocol";
import { FACE_FONTS } from "./kitStyles.ts";
import { fallbackWhenExpected } from "@notorious/validation/errors";

/**
 * Where the face files and their manifest are kept.
 */
export const FACE_FONTS_FOLDER: URL = new URL("../packages/ui/fonts/", import.meta.url);

/**
 * The manifest's file name.
 */
export const FACES_MANIFEST_FILE = "faces.json";

/**
 * The base64 SHA-256 of some bytes.
 */
async function sha256Base64(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  return encodeBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", copy)));
}

/**
 * The manifest of the face files in `folder`, as JSON text ending in a newline.
 */
export async function facesManifestText(folder: URL = FACE_FONTS_FOLDER): Promise<string> {
  const faces = await Promise.all(FACE_FONTS.map(async (font) => {
    const bytes = await Deno.readFile(new URL(font.file, folder));
    return {
      id: font.file.replace(/\.woff2$/, ""),
      family: font.family,
      weight: font.weight,
      // The manifest writes hexadecimal in lower case, as the page reads it.
      range: (font.range ?? "").toLowerCase().replaceAll("u+", "U+"),
      bytes: bytes.length,
      sha256: await sha256Base64(bytes),
    };
  }));
  return `${JSON.stringify({ version: 1, faces }, null, 2)}\n`;
}

/**
 * Everything wrong between the manifest in `folder` and the files beside it; none when they agree.
 */
export async function faceProblems(folder: URL = FACE_FONTS_FOLDER): Promise<string[]> {
  let written: string;
  try {
    written = await Deno.readTextFile(new URL(FACES_MANIFEST_FILE, folder));
  } catch (error) {
    // A manifest that is missing, a folder, or one the tool may not read is the problem this
    // check reports.
    const expected = [
      Deno.errors.NotFound,
      Deno.errors.IsADirectory,
      Deno.errors.PermissionDenied,
    ];
    return fallbackWhenExpected(error, [`${FACES_MANIFEST_FILE} cannot be read`], ...expected);
  }
  const read = readFacesManifest(written);
  if (!read.ok) return [read.reason];
  try {
    return await facesMismatches(read.manifest, written, folder);
  } catch (thrown) {
    return [`a face file cannot be read: ${thrown instanceof Error ? thrown.message : "unknown"}`];
  }
}

/**
 * How the manifest differs from what the files say it should be.
 */
async function facesMismatches(
  manifest: FacesManifest,
  written: string,
  folder: URL,
): Promise<string[]> {
  const problems: string[] = [];
  const expected = await facesManifestText(folder);
  if (expected !== written) {
    for (const face of manifest.faces) {
      const bytes = await Deno.readFile(new URL(`${face.id}.woff2`, folder)).catch(
        (error: unknown) => fallbackWhenExpected(error, null, Deno.errors.NotFound),
      );
      if (bytes === null) problems.push(`${face.id}.woff2 is missing`);
      else if (bytes.length !== face.bytes || await sha256Base64(bytes) !== face.sha256) {
        problems.push(`${face.id}.woff2 is not the file the manifest lists`);
      }
    }
    if (problems.length === 0) problems.push("the manifest is not the one the files make");
  }
  return problems;
}

if (import.meta.main) {
  await Deno.writeTextFile(
    new URL(FACES_MANIFEST_FILE, FACE_FONTS_FOLDER),
    await facesManifestText(),
  );
}
