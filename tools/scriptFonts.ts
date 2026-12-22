/**
 * @module
 * The canvas faces and the script faces the app carries (ADR-0415): Noto Sans and Noto Sans Mono
 * in every subset Fontsource publishes for them, and one Noto Sans face for each script they do
 * not hold, as slices beside the CJK ones in `packages/ui/fonts/cjk/` (`<script>/<number>.woff2`),
 * listed in the same `manifest.json` with each slice's characters, size and SHA-256. This tool
 * copies them from the Fontsource packages `@fontsource-variable/noto-sans`, `noto-sans-mono` and
 * `noto-sans-<script>` (each tarball unpacked by the person running it into `<folder>/<package>/`,
 * which makes `<folder>/<package>/package/`; nothing in them is run, and no glyph is changed) and
 * writes the manifest again, keeping the CJK scripts' entries as they are.
 *
 *     deno run --allow-read --allow-write=packages/ui/fonts/cjk tools/scriptFonts.ts <folder>
 *
 * The weight axis files (`wght-normal`) are the ones taken: upright, 100 to 900.
 */
import {
  CANVAS_MONO_SCRIPT,
  CANVAS_SCRIPT,
  readFontManifest,
  SCRIPT_FACE_IDS,
} from "@notorious/protocol";
import { ArgumentError, FormatError, NotFoundError } from "@notorious/validation/errors";
import { CJK_FONTS_FOLDER, fontProblems, mergedManifest, sha256Base64 } from "./cjkFonts.ts";

/**
 * Where a script's files come from: the Fontsource package and the subsets taken from it, in the
 * order their slices are numbered.
 */
export interface ScriptSource {
  readonly script: string;
  readonly packageName: string;
  readonly subsets: readonly string[];
}

/**
 * The subsets of the two canvas faces, in slice order. The first three are the first load
 * (`FIRST_LOAD_SLICES`): Latin, Cyrillic and Greek.
 */
const CANVAS_SUBSETS = Object.freeze(
  ["latin", "cyrillic", "greek", "latin-ext", "cyrillic-ext", "greek-ext", "vietnamese"] as const,
);

/**
 * Every sliced script but the CJK ones, with where its files come from. A script face takes only
 * its own subset: the Latin and the symbols each package also carries are the canvas face's.
 */
export const SCRIPT_SOURCES: readonly ScriptSource[] = Object.freeze([
  { script: CANVAS_SCRIPT, packageName: "noto-sans", subsets: CANVAS_SUBSETS },
  { script: CANVAS_MONO_SCRIPT, packageName: "noto-sans-mono", subsets: CANVAS_SUBSETS },
  ...SCRIPT_FACE_IDS.map((script) => ({
    script,
    packageName: `noto-sans-${script}`,
    subsets: [script],
  })),
]);

/**
 * The unicode-range of each subset's weight axis file in a Fontsource `wght.css`, by subset, as
 * the manifest writes ranges: lower-case hexadecimal, no spaces.
 */
export function sheetSubsets(css: string, packageName: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const pattern = /\/\*\s*([a-z0-9-]+)-wght-normal\s*\*\/[^}]*?unicode-range:\s*([^;}]+);/g;
  for (const match of css.matchAll(pattern)) {
    const name = match[1] ?? "";
    if (!name.startsWith(`${packageName}-`)) continue;
    const range = (match[2] ?? "").trim().toLowerCase().replaceAll(/\s+/g, "").replaceAll(
      "u+",
      "U+",
    );
    found.set(name.slice(packageName.length + 1), range);
  }
  return found;
}

/**
 * Copies one script's subsets from its unpacked package into the folder and answers its manifest
 * entry.
 */
async function copyScript(source: ScriptSource, folder: string, into: URL) {
  const root = `${folder}/${source.packageName}/package`;
  const ranges = sheetSubsets(await Deno.readTextFile(`${root}/wght.css`), source.packageName);
  await Deno.mkdir(new URL(`${source.script}/`, into), { recursive: true });
  const slices = [];
  for (const [index, subset] of source.subsets.entries()) {
    const range = ranges.get(subset);
    if (range === undefined) {
      throw new NotFoundError({ message: `${source.packageName} has no ${subset} subset` });
    }
    const digits = String(index).padStart(3, "0");
    const bytes = await Deno.readFile(
      `${root}/files/${source.packageName}-${subset}-wght-normal.woff2`,
    );
    await Deno.writeFile(new URL(`${source.script}/${digits}.woff2`, into), bytes);
    slices.push({
      id: `${source.script}-${digits}`,
      range,
      bytes: bytes.length,
      sha256: await sha256Base64(bytes),
    });
  }
  return { id: source.script, slices };
}

if (import.meta.main) {
  const folder = Deno.args[0];
  if (folder === undefined) {
    throw new ArgumentError({ message: "name the folder the packages are unpacked in" });
  }
  const read = readFontManifest(
    await Deno.readTextFile(new URL("manifest.json", CJK_FONTS_FOLDER)),
  );
  const scripts = [];
  for (const source of SCRIPT_SOURCES) {
    scripts.push(await copyScript(source, folder, CJK_FONTS_FOLDER));
  }
  await Deno.writeTextFile(
    new URL("manifest.json", CJK_FONTS_FOLDER),
    mergedManifest(read.ok ? read.manifest : null, scripts),
  );
  const problems = await fontProblems();
  if (problems.length > 0) throw new FormatError({ message: problems.join("\n") });
}
