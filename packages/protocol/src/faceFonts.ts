/**
 * @module
 * The Latin and Cyrillic faces a block's text may take, as the core hands them to the page (#125,
 * ADR-0263). ADR-0252 carried them inline in the page's style sheet, about 1.15 MB of base64 the
 * page held before it drew anything; ADR-0263 moves all but the kit's own two typefaces out of the
 * page, into files the core hands over through the bound function that already hands over the CJK
 * slices (`notoriousFont`, ADR-0261). This module is the contract both ends read: the manifest
 * that lists each file with its family, weight, characters and the SHA-256 of its bytes, the
 * names, and the choice of files for a typeface and a text.
 *
 * The chain of trust is the CJK one: the page's head names the manifest's hash
 * (`PAGE_FACES_META`), the manifest names each file's.
 */
import { ArgumentError, ignoreExpected } from "@notorious/validation/errors";
import {
  check,
  type InferReadonly,
  list,
  literal,
  number,
  object,
  type Schema,
  text,
} from "@notorious/validation";
import {
  FONT_HASH_PATTERN,
  FONT_RANGE_PATTERN,
  MAX_FONT_SLICE_BYTES,
  parseFontRange,
} from "./cjkFonts.ts";

/**
 * The name of the `<meta>` element that carries the base64 SHA-256 of the faces manifest's text.
 */
export const PAGE_FACES_META = "notorious-face-fonts";

/**
 * What the page sends the bound function (`notoriousFont`) to be handed the faces manifest.
 */
export const FACES_MANIFEST_REQUEST = "faces";

/**
 * The longest faces manifest the page reads, in characters; the real one is about 6,000.
 */
export const MAX_FACES_MANIFEST_LENGTH = 65_536;

/**
 * The most faces the manifest lists.
 */
export const MAX_FACE_FILES = 64;

/**
 * A face file's id: the file's name without its extension, `<slug>-latin` or `<slug>-cyrillic`,
 * lower case letters, digits and single hyphens only, so it can name no path.
 */
export const FACE_ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-(?:latin|cyrillic)$/;

/**
 * The longest face id.
 */
export const MAX_FACE_ID_LENGTH = 40;

/**
 * The longest CSS family list the page reads a face request from, in characters.
 */
export const MAX_FACE_FAMILY_LIST = 600;

/**
 * One face file: a WOFF2 holding one script of one typeface at the weights in `weight`.
 */
export const FACE_FILE: Schema<{
  readonly id: string;
  readonly family: string;
  readonly weight: string;
  readonly range: string;
  readonly bytes: number;
  readonly sha256: string;
}> = object({
  id: text({ min: 7, max: MAX_FACE_ID_LENGTH, pattern: FACE_ID_PATTERN }),
  family: text({ min: 1, max: 64, pattern: /^[A-Za-z][A-Za-z ]*$/ }),
  weight: text({ max: 7, pattern: /^\d{3}(?: \d{3})?$/ }),
  range: text({ min: 6, max: 1_024, pattern: FONT_RANGE_PATTERN }),
  bytes: number({ min: 1, max: MAX_FONT_SLICE_BYTES, whole: true }),
  sha256: text({ max: 44, pattern: FONT_HASH_PATTERN }),
});

/**
 * The manifest of the faces the core hands the page.
 */
export const FACES_MANIFEST = object({
  version: literal(1),
  faces: list(FACE_FILE, { min: 1, max: MAX_FACE_FILES }),
});

/**
 * A faces manifest, as read.
 */
export type FacesManifest = InferReadonly<typeof FACES_MANIFEST>;

/**
 * Reads the manifest's text, or says why it is refused. Beyond its shape, no id may appear twice
 * and a face's range must be one the page can read.
 */
export function readFacesManifest(
  source: string,
): { readonly ok: true; readonly manifest: FacesManifest } | {
  readonly ok: false;
  readonly reason: string;
} {
  if (source.length === 0 || source.length > MAX_FACES_MANIFEST_LENGTH) {
    return { ok: false, reason: "the faces manifest is empty or too large" };
  }
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    // JSON.parse refuses text that is not JSON with a SyntaxError, which is the answer.
    ignoreExpected(error, SyntaxError);
    return { ok: false, reason: "the faces manifest is not JSON" };
  }
  const result = check(FACES_MANIFEST, value, "manifest");
  if (!result.ok) return { ok: false, reason: `${result.problem.path} ${result.problem.message}` };
  const ids = new Set<string>();
  for (const face of result.value.faces) {
    if (ids.has(face.id)) return { ok: false, reason: `the face ${face.id} is listed twice` };
    ids.add(face.id);
    if (parseFontRange(face.range) === null) {
      return { ok: false, reason: `the face ${face.id} has a range the page cannot read` };
    }
  }
  return { ok: true, manifest: result.value };
}

/**
 * Whether a value is a face id of the right shape. Whether the manifest lists it is for the
 * manifest to say.
 */
export function isFaceId(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_FACE_ID_LENGTH &&
    FACE_ID_PATTERN.test(value);
}

/**
 * The name of a face's file under the fonts folder. The id must be a well-formed one
 * (`isFaceId`), so no other path can be made.
 */
export function faceFile(id: string): string {
  if (!isFaceId(id)) {
    throw new ArgumentError({ message: "not a face id", context: { argument: "id" } });
  }
  return `${id}.woff2`;
}

/**
 * The CSS family names a font family list holds, unquoted, in order: `"Inter", "Noto Sans JP",
 * sans-serif` is `Inter`, `Noto Sans JP`, `sans-serif`. A list that is too long or not text names
 * none.
 */
export function familiesOf(list: unknown): readonly string[] {
  if (typeof list !== "string" || list.length > MAX_FACE_FAMILY_LIST) return [];
  return list.split(",").map((part) => part.trim().replace(/^(["'])(.*)\1$/, "$2").trim()).filter(
    (name) => name !== "",
  );
}

/**
 * The ids of the faces a text needs in the typefaces of a font family list: for each listed
 * typeface the manifest holds, the files whose range holds a character of `characters`. Where
 * `characters` is empty the files holding a space are meant, the Latin ones: a typeface always
 * has those ready for the text people type most. Each id appears once, in the manifest's order.
 */
export function facesFor(
  manifest: FacesManifest,
  familyList: unknown,
  characters: string,
): readonly string[] {
  const families = new Set(familiesOf(familyList));
  if (families.size === 0) return [];
  const codes = new Set<number>();
  for (const character of characters.slice(0, 4_000)) codes.add(character.codePointAt(0) ?? 0);
  if (codes.size === 0) codes.add(0x20);
  const found: string[] = [];
  for (const face of manifest.faces) {
    if (!families.has(face.family)) continue;
    const ranges = parseFontRange(face.range) ?? [];
    if ([...codes].some((code) => ranges.some(([from, to]) => code >= from && code <= to))) {
      found.push(face.id);
    }
  }
  return found;
}
