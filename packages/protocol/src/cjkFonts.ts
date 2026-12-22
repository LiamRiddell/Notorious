/**
 * @module
 * The Chinese, Japanese and Korean faces a block's text may fall to (#125, ADR-0261). A CJK face is
 * megabytes, so it cannot ride in the page the way the Latin and Cyrillic faces do (ADR-0252):
 * Noto Sans SC, TC, JP and KR are cut into slices by `unicode-range`, as Google Fonts cuts them,
 * and the core hands the page a slice the first time text needs it, through a bound function. This
 * module is the contract both ends read: the manifest that lists every slice with the characters
 * it covers and the SHA-256 of its bytes, the names, and the choice of script and slice for a text.
 *
 * The page's head names the manifest's hash (`PAGE_FONTS_META`), the manifest names each slice's,
 * so a slice is trusted only if the chain from the page's own text holds.
 *
 * The same manifest also lists the slices of the canvas faces and of the scripts with a Noto Sans
 * face of their own (ADR-0415, `scriptFonts.ts`): one manifest, one hash in the head and one bound
 * function for every face that arrives a slice at a time. The folder keeps the name `cjk/` it was
 * given by ADR-0261.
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
  CANVAS_FAMILY,
  CANVAS_MONO_FAMILY,
  CANVAS_MONO_SCRIPT,
  CANVAS_SCRIPT,
  SCRIPT_FACE_IDS,
  scriptFaceFamily,
} from "./scriptFonts.ts";

/**
 * The CJK scripts, each its own typeface because the same Han character is drawn differently in
 * each: Simplified Chinese, Traditional Chinese, Japanese and Korean.
 */
export const CJK_SCRIPTS = Object.freeze(["sc", "tc", "jp", "kr"] as const);

/**
 * One CJK script's id.
 */
export type CjkScript = (typeof CJK_SCRIPTS)[number];

/**
 * The CSS family each script's slices are registered under: the name the font has in Google Fonts.
 */
export const CJK_FAMILIES: Readonly<Record<CjkScript, string>> = Object.freeze({
  sc: "Noto Sans SC",
  tc: "Noto Sans TC",
  jp: "Noto Sans JP",
  kr: "Noto Sans KR",
});

/**
 * Every script the manifest may list: the four CJK scripts, the canvas face and the canvas mono
 * face, and the scripts with a face of their own (ADR-0415). Each is lower-case letters only, so a
 * script names one folder and nothing else.
 */
export const SLICED_SCRIPTS: readonly string[] = Object.freeze([
  ...CJK_SCRIPTS,
  CANVAS_SCRIPT,
  CANVAS_MONO_SCRIPT,
  ...SCRIPT_FACE_IDS,
]);

/**
 * The scripts as a `Set`, so `__proto__` or a look-alike name is no script.
 */
const SLICED_SCRIPT_IDS: ReadonlySet<string> = new Set(SLICED_SCRIPTS);

/**
 * Whether a value is the id of a script the manifest may list.
 */
export function isSlicedScript(value: unknown): value is string {
  return typeof value === "string" && SLICED_SCRIPT_IDS.has(value);
}

/**
 * The CSS family a script's slices are registered under, or undefined for a value that is no
 * script.
 */
export function sliceFamily(script: unknown): string | undefined {
  if (isCjkScript(script)) return CJK_FAMILIES[script];
  if (script === CANVAS_SCRIPT) return CANVAS_FAMILY;
  if (script === CANVAS_MONO_SCRIPT) return CANVAS_MONO_FAMILY;
  return scriptFaceFamily(script);
}

/**
 * The script a well-formed slice id belongs to: the part before its number.
 */
export function sliceScriptOf(id: string): string | undefined {
  if (!isFontSliceId(id)) return undefined;
  return id.slice(0, id.lastIndexOf("-"));
}

/**
 * The CJK families as a CSS font family list, in the order they are tried. Kana and Hangul are
 * drawn only by their own script, so the order matters only for Han, which the page loads in one
 * script at a time (`scriptForText`).
 */
export const CJK_FALLBACK_STACK = '"Noto Sans JP", "Noto Sans KR", "Noto Sans SC", "Noto Sans TC"';

/**
 * The name of the bound function the page calls to be handed a CJK font file: given `"manifest"`
 * it answers the manifest's text, given a slice's id it answers the file's bytes as base64.
 */
export const PAGE_FONTS_BINDING = "notoriousFont";

/**
 * The name of the `<meta>` element that carries the base64 SHA-256 of the manifest's text, which
 * every file the page is handed is checked through.
 */
export const PAGE_FONTS_META = "notorious-fonts";

/**
 * What the page sends the bound function to be handed the manifest.
 */
export const FONT_MANIFEST_REQUEST = "manifest";

/**
 * The longest manifest text the page reads, in characters; the real one is about 400,000.
 */
export const MAX_FONT_MANIFEST_LENGTH = 1_500_000;

/**
 * The largest slice file the page accepts, in bytes; the real largest is Noto Sans Ethiopic's
 * one slice, about 200,000, and the largest CJK slice is about 90,000.
 */
export const MAX_FONT_SLICE_BYTES = 262_144;

/**
 * The longest a slice file is as base64: four characters for every three bytes.
 */
export const MAX_FONT_SLICE_BASE64 = Math.ceil(MAX_FONT_SLICE_BYTES / 3) * 4;

/**
 * A slice's id: its script and its number, as in `sc-004` or `arabic-000`. The script is one of
 * the closed list, so the id can name no other folder.
 */
export const FONT_SLICE_ID_PATTERN = new RegExp(`^(?:${SLICED_SCRIPTS.join("|")})-\\d{3}$`);

/**
 * The longest slice id: the longest script's name, a hyphen and three digits.
 */
const MAX_SLICE_ID_LENGTH = Math.max(...SLICED_SCRIPTS.map((script) => script.length)) + 4;

/**
 * A base64 SHA-256: 44 characters, the last of them the padding.
 */
export const FONT_HASH_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

/**
 * A `unicode-range` value as the manifest writes it: lower-case hexadecimal code points and
 * ranges, separated by commas, no wildcards.
 */
export const FONT_RANGE_PATTERN =
  /^U\+[0-9a-f]{1,6}(?:-[0-9a-f]{1,6})?(?:,U\+[0-9a-f]{1,6}(?:-[0-9a-f]{1,6})?)*$/;

/**
 * The most slices a script has, and the longest range text a slice has, as bounds the manifest is
 * read against.
 */
const MAX_SLICES = 256;
const MAX_RANGE_LENGTH = 8_192;

/**
 * One slice of a CJK face: a WOFF2 file holding the characters in its range.
 */
export const FONT_SLICE: Schema<{
  readonly id: string;
  readonly range: string;
  readonly bytes: number;
  readonly sha256: string;
}> = object({
  id: text({ max: MAX_SLICE_ID_LENGTH, pattern: FONT_SLICE_ID_PATTERN }),
  range: text({ max: MAX_RANGE_LENGTH, min: 6, pattern: FONT_RANGE_PATTERN }),
  bytes: number({ min: 1, max: MAX_FONT_SLICE_BYTES, whole: true }),
  sha256: text({ max: 44, pattern: FONT_HASH_PATTERN }),
});

/**
 * The manifest of the faces the app hands over a slice at a time: the CJK faces, the canvas faces
 * and the script faces.
 */
export const FONT_MANIFEST = object({
  version: literal(1),
  scripts: list(
    object({
      id: text({
        max: MAX_SLICE_ID_LENGTH - 4,
        pattern: new RegExp(`^(?:${SLICED_SCRIPTS.join("|")})$`),
      }),
      slices: list(FONT_SLICE, { min: 1, max: MAX_SLICES }),
    }),
    { min: 1, max: SLICED_SCRIPTS.length },
  ),
});

/**
 * A manifest, as read.
 */
export type FontManifest = InferReadonly<typeof FONT_MANIFEST>;

/**
 * Reads the manifest's text, or says why it is refused. Beyond its shape, every slice's id must
 * belong to its script, no id may appear twice, and a script may appear once.
 */
export function readFontManifest(
  source: string,
): { readonly ok: true; readonly manifest: FontManifest } | {
  readonly ok: false;
  readonly reason: string;
} {
  if (source.length === 0 || source.length > MAX_FONT_MANIFEST_LENGTH) {
    return { ok: false, reason: "the font manifest is empty or too large" };
  }
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    // JSON.parse refuses text that is not JSON with a SyntaxError, which is the answer.
    ignoreExpected(error, SyntaxError);
    return { ok: false, reason: "the font manifest is not JSON" };
  }
  const result = check(FONT_MANIFEST, value, "manifest");
  if (!result.ok) return { ok: false, reason: `${result.problem.path} ${result.problem.message}` };
  const problem = manifestProblem(result.value);
  return problem === null ? { ok: true, manifest: result.value } : { ok: false, reason: problem };
}

/**
 * What is wrong with a manifest that has the right shape, or null.
 */
function manifestProblem(manifest: FontManifest): string | null {
  const scripts = new Set<string>();
  const ids = new Set<string>();
  for (const script of manifest.scripts) {
    if (scripts.has(script.id)) return `the script ${script.id} is listed twice`;
    scripts.add(script.id);
    for (const slice of script.slices) {
      if (!slice.id.startsWith(`${script.id}-`)) {
        return `the slice ${slice.id} is not in the script ${script.id}`;
      }
      if (ids.has(slice.id)) return `the slice ${slice.id} is listed twice`;
      ids.add(slice.id);
    }
  }
  return null;
}

/**
 * Whether a value is the id of a CJK script.
 */
export function isCjkScript(value: unknown): value is CjkScript {
  return CJK_SCRIPTS.some((script) => script === value);
}

/**
 * Whether a value is a slice id of the right shape. Whether the manifest lists it is for the
 * manifest to say.
 */
export function isFontSliceId(value: unknown): value is string {
  return typeof value === "string" && FONT_SLICE_ID_PATTERN.test(value);
}

/**
 * The path of a slice's file under the fonts folder: `<script>/<number>.woff2`. The id must be a
 * well-formed one (`isFontSliceId`), so no other path can be made.
 */
export function fontSliceFile(id: string): string {
  if (!isFontSliceId(id)) {
    throw new ArgumentError({ message: "not a font slice id", context: { argument: "id" } });
  }
  const hyphen = id.lastIndexOf("-");
  return `${id.slice(0, hyphen)}/${id.slice(hyphen + 1)}.woff2`;
}

/**
 * The code point ranges of a `unicode-range` value, as pairs of first and last, or null where the
 * text is not one the manifest may hold.
 */
export function parseFontRange(
  range: string,
): readonly (readonly [number, number])[] | null {
  if (!FONT_RANGE_PATTERN.test(range) || range.length > MAX_RANGE_LENGTH) return null;
  const pairs: [number, number][] = [];
  for (const part of range.split(",")) {
    const [first = "", last] = part.slice(2).split("-");
    const from = Number.parseInt(first, 16);
    const to = last === undefined ? from : Number.parseInt(last, 16);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || to > 0x10ffff) return null;
    pairs.push([from, to]);
  }
  return pairs;
}

/**
 * Whether a code point is one the CJK faces cover and the Latin and Cyrillic faces do not: Hangul,
 * the CJK radicals, symbols and punctuation, kana, the bopomofo, the ideographs and their
 * compatibility forms, the full-width forms and the ideograph planes.
 */
export function isCjkCodePoint(code: number): boolean {
  return (code >= 0x1100 && code <= 0x11ff) || (code >= 0x2e80 && code <= 0x2fdf) ||
    (code >= 0x3000 && code <= 0x30ff) || (code >= 0x3100 && code <= 0x318f) ||
    (code >= 0x31a0 && code <= 0x4dbf) || (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xa960 && code <= 0xa97f) || (code >= 0xac00 && code <= 0xd7ff) ||
    (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xffef) || (code >= 0x20000 && code <= 0x2fa1f);
}

/**
 * The CJK script a person's language prefers for Han characters: Japanese and Korean for their
 * languages, Traditional for Chinese written in Taiwan, Hong Kong or Macau or in Hant, and
 * Simplified for everything else.
 */
export function scriptForLanguage(language: unknown): CjkScript {
  if (typeof language !== "string") return "sc";
  const tag = language.toLowerCase().slice(0, 35);
  if (tag === "ja" || tag.startsWith("ja-")) return "jp";
  if (tag === "ko" || tag.startsWith("ko-")) return "kr";
  if (/^zh-(?:tw|hk|mo|hant)(?:$|-)/.test(tag)) return "tc";
  return "sc";
}

/**
 * The script a text is drawn in: Japanese where it holds kana, Korean where it holds Hangul, else
 * the person's `preferred` one. Kana and Hangul only exist in their own script's face, so they
 * decide it; Han alone follows the person's language.
 */
export function scriptForText(value: string, preferred: CjkScript): CjkScript {
  let hangul = false;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 0x3040 && code <= 0x30ff) return "jp";
    if (
      (code >= 0x1100 && code <= 0x11ff) || (code >= 0x3130 && code <= 0x318f) ||
      (code >= 0xac00 && code <= 0xd7ff)
    ) hangul = true;
  }
  return hangul ? "kr" : preferred;
}

/**
 * A script's slices indexed by code point: sorted ranges that say which slice holds a character.
 */
export interface SliceIndex {
  /**
   * The ids of the slices holding any of `characters` the index asks for (the CJK ones, unless it
   * was made to ask for others), each once, in the order the characters first need them.
   */
  slicesFor(characters: string): readonly string[];
  /**
   * The unicode-range text of a slice, or undefined for an id the script does not hold.
   */
  rangeOf(id: string): string | undefined;
}

/**
 * The most code points one script's index holds: the real ones cover about 30,000.
 */
const MAX_INDEXED_CODE_POINTS = 200_000;

/**
 * Indexes a script's slices. A slice whose range cannot be read is left out, so the characters it
 * would have held fall to the system's face, and the first slice listing a character holds it.
 * `asks` says which characters a lookup may ask a slice for: the CJK ones for a CJK script (the
 * Latin and Cyrillic its slices also list are the canvas face's), every one for the others.
 */
export function indexSlices(
  slices: readonly { readonly id: string; readonly range: string }[],
  asks: (code: number) => boolean = isCjkCodePoint,
): SliceIndex {
  // Every code point of every readable range points at the first slice that lists it.
  const holder = new Map<number, string>();
  const ranges = new Map<string, string>();
  for (const slice of slices) {
    const pairs = parseFontRange(slice.range);
    if (pairs === null) continue;
    ranges.set(slice.id, slice.range);
    for (const [from, to] of pairs) {
      for (let code = from; code <= to && holder.size < MAX_INDEXED_CODE_POINTS; code++) {
        if (!holder.has(code)) holder.set(code, slice.id);
      }
    }
  }
  return {
    rangeOf: (id) => ranges.get(id),
    slicesFor: (characters) => {
      const found = new Set<string>();
      for (const character of characters) {
        const code = character.codePointAt(0) ?? 0;
        if (!asks(code)) continue;
        const id = holder.get(code);
        if (id !== undefined) found.add(id);
      }
      return [...found];
    },
  };
}
