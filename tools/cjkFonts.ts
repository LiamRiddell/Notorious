/**
 * @module
 * The CJK font slices the app carries (#125, ADR-0261): Noto Sans SC, TC, JP and KR, cut by
 * `unicode-range` as Google Fonts cuts them, in `packages/ui/fonts/cjk/`. This tool makes that
 * folder from the Fontsource packages `@fontsource-variable/noto-sans-{sc,tc,jp,kr}` (unpacked
 * by the person running it, each in its own folder; the files are the Google Fonts files, no
 * glyph changed) and writes `manifest.json`, which lists each slice with its characters and the
 * SHA-256 of its bytes. The core and the page check every file against that manifest. The same
 * manifest lists the canvas and script faces' slices (ADR-0415, `tools/scriptFonts.ts`); writing
 * the CJK scripts again keeps their entries.
 *
 *     deno run --allow-read --allow-write=packages/ui/fonts/cjk tools/cjkFonts.ts \
 *       sc=<folder> tc=<folder> jp=<folder> kr=<folder>
 *
 * `fontProblems` is the read-only check that the folder and its manifest agree, run by the tests.
 */
import { encodeBase64 } from "@std/encoding";
import {
  CJK_SCRIPTS,
  type CjkScript,
  type FontManifest,
  fontSliceFile,
  readFontManifest,
  SLICED_SCRIPTS,
} from "@notorious/protocol";
import { ArgumentError, FormatError } from "@notorious/validation/errors";

/**
 * Where the slices and their manifest are kept.
 */
export const CJK_FONTS_FOLDER: URL = new URL("../packages/ui/fonts/cjk/", import.meta.url);

/**
 * The base64 SHA-256 of some bytes.
 */
export async function sha256Base64(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  return encodeBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", copy)));
}

/**
 * One `@font-face` block of a Fontsource sheet: the number of the file and the characters it
 * covers.
 */
export interface SheetSlice {
  readonly number: number;
  readonly range: string;
}

/**
 * The numbered slices of a Fontsource `wght.css`, which names each as `[<number>]` in the comment
 * above its rule. The Latin, Cyrillic and Vietnamese slices (not numbered) are left out: the app
 * carries Latin and Cyrillic faces of its own.
 */
export function sheetSlices(css: string): SheetSlice[] {
  const slices: SheetSlice[] = [];
  const pattern =
    /\/\*\s*noto-sans-[a-z]+-\[(\d{1,3})\]-wght-normal\s*\*\/[^}]*?unicode-range:\s*([^;}]+);/g;
  for (const match of css.matchAll(pattern)) {
    const number = Number(match[1]);
    const range = (match[2] ?? "").trim().toLowerCase().replaceAll(/\s+/g, "").replaceAll(
      "u+",
      "U+",
    );
    if (Number.isInteger(number)) slices.push({ number, range });
  }
  return slices;
}

/**
 * Copies a script's slices from an unpacked Fontsource package into the folder and answers its
 * manifest entry.
 */
async function copyScript(script: CjkScript, source: string) {
  const css = await Deno.readTextFile(`${source}/wght.css`);
  const slices = [];
  await Deno.mkdir(new URL(`${script}/`, CJK_FONTS_FOLDER), { recursive: true });
  for (const { number, range } of sheetSlices(css)) {
    const digits = String(number).padStart(3, "0");
    const bytes = await Deno.readFile(
      `${source}/files/noto-sans-${script}-${number}-wght-normal.woff2`,
    );
    await Deno.writeFile(new URL(`${script}/${digits}.woff2`, CJK_FONTS_FOLDER), bytes);
    slices.push({
      id: `${script}-${digits}`,
      range,
      bytes: bytes.length,
      sha256: await sha256Base64(bytes),
    });
  }
  return { id: script, slices };
}

/**
 * Every disagreement between the manifest and the files beside it: a manifest that cannot be
 * read, a file that is missing, of another size or with another hash, and a file the manifest
 * does not list. None when they agree.
 */
export async function fontProblems(folder: URL = CJK_FONTS_FOLDER): Promise<string[]> {
  const problems: string[] = [];
  const read = readFontManifest(await Deno.readTextFile(new URL("manifest.json", folder)));
  if (!read.ok) return [read.reason];
  const listed = new Set<string>();
  for (const script of read.manifest.scripts) {
    for (const slice of script.slices) {
      const path = fontSliceFile(slice.id);
      listed.add(path);
      let bytes: Uint8Array;
      try {
        bytes = await Deno.readFile(new URL(path, folder));
      } catch (error) {
        // A slice not there is the problem this check reports; any other failure is not.
        if (!(error instanceof Deno.errors.NotFound)) throw error;
        problems.push(`${path} is missing`);
        continue;
      }
      if (bytes.length !== slice.bytes) problems.push(`${path} is ${bytes.length} bytes`);
      if (await sha256Base64(bytes) !== slice.sha256) problems.push(`${path} has another hash`);
    }
  }
  for (const script of SLICED_SCRIPTS) {
    try {
      for await (const entry of Deno.readDir(new URL(`${script}/`, folder))) {
        if (!listed.has(`${script}/${entry.name}`)) {
          problems.push(`${script}/${entry.name} is not listed`);
        }
      }
    } catch (error) {
      // A script the manifest does not carry has no folder; any other failure is passed on.
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return problems;
}

/**
 * A manifest's text with `replaced` scripts in place of the ones of the same id and the rest kept
 * as they were: the CJK scripts first, then `replaced` in its order, then any other kept.
 */
export function mergedManifest(
  manifest: FontManifest | null,
  replaced: FontManifest["scripts"],
): string {
  const ids = new Set(replaced.map((script) => script.id));
  const kept = (manifest?.scripts ?? []).filter((script) => !ids.has(script.id));
  const cjk = new Set<string>(CJK_SCRIPTS);
  const scripts = [
    ...kept.filter((script) => cjk.has(script.id)),
    ...replaced,
    ...kept.filter((script) => !cjk.has(script.id)),
  ];
  return `${JSON.stringify({ version: 1, scripts })}\n`;
}

if (import.meta.main) {
  const sources = new Map<string, string>();
  for (const argument of Deno.args) {
    const [name = "", ...rest] = argument.split("=");
    sources.set(name, rest.join("="));
  }
  const scripts = [];
  for (const script of CJK_SCRIPTS) {
    const source = sources.get(script);
    if (source === undefined) {
      throw new ArgumentError({ message: `name the ${script} package: ${script}=<folder>` });
    }
    scripts.push(await copyScript(script, source));
  }
  const manifestUrl = new URL("manifest.json", CJK_FONTS_FOLDER);
  const read = readFontManifest(await Deno.readTextFile(manifestUrl));
  await Deno.writeTextFile(manifestUrl, mergedManifest(read.ok ? read.manifest : null, scripts));
  const problems = await fontProblems();
  if (problems.length > 0) throw new FormatError({ message: problems.join("\n") });
}
