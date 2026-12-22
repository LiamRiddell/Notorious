/**
 * @module
 * Makes the patch for one saved component file (ADR-0641, docs/architecture/dev-feedback.md, Hot
 * apply) and writes it where the development server picks it up. The file is compiled by itself
 * with esbuild's transform, which takes about 10 ms where the page's rebuild takes half a second,
 * and its imports are rewritten to read the modules the page already holds. A file that cannot be
 * vouched for (hot source analysis) gets an entry with the reason instead of code, and the tab
 * reloads as it always did.
 */
import { join } from "@std/path";
import * as esbuild from "esbuild";
import { GENERATED_FOLDER } from "./status.ts";
import { HOT_FILE, type HotEntry, MAX_PATCH_CHARACTERS } from "./hotEvents.ts";
import {
  BASELINES,
  hotKey,
  isHotFile,
  patchEpilogue,
  plainValueRefusal,
  readImportsFromPage,
  unsafeReason,
} from "./hotSource.ts";

/**
 * Where the hot file is written.
 */
export const HOT_PATH = join(GENERATED_FOLDER, HOT_FILE);

/**
 * An entry that says no patch was made, and why, in words the overlay can show.
 */
function refused(id: number, message: string): HotEntry {
  return { version: 1, id, covers: false, message };
}

/**
 * Compiles `source` as a patch: its own code with the registration epilogue, with JSX compiled the
 * way the page's build compiles it, and its imports read from the page.
 */
export async function compilePatch(key: string, source: string): Promise<string> {
  const result = await esbuild.transform(`${source}${patchEpilogue(source)}`, {
    loader: "tsx",
    jsx: "automatic",
    jsxImportSource: "react",
    format: "esm",
    target: "es2022",
    sourcefile: key,
    sourcemap: "inline",
    sourcesContent: false,
  });
  return readImportsFromPage(result.code, key);
}

/**
 * The entry for the save of `path`: a patch when the file is one hot apply may patch, else the
 * reason it is not. `root` is the repository root.
 */
export async function patchEntry(root: string, path: string, id: number): Promise<HotEntry> {
  if (!isHotFile(root, path)) {
    return refused(id, "the file is not a component the page can swap in place");
  }
  const key = hotKey(root, path);
  let source: string;
  try {
    source = await Deno.readTextFile(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return refused(id, "the file is gone");
  }
  // The page runs the text before this save (or will, after the reload a refusal causes).
  const before = BASELINES.replace(key, source);
  const reason = unsafeReason(source) ?? plainValueRefusal(before, source);
  if (reason !== null) return refused(id, reason);
  try {
    const code = await compilePatch(key, source);
    if (code.length > MAX_PATCH_CHARACTERS) return refused(id, "the patch is too large");
    return { version: 1, id, covers: true, file: key, code };
  } catch (error) {
    // esbuild rejects with the file's own syntax errors; the build's error panel names them.
    if (!Array.isArray(Reflect.get(Object(error), "errors"))) throw error;
    return refused(id, "the file does not compile yet");
  }
}

/**
 * Writes `entry` whole to `path`: a scratch file first and then a rename, so a reader never sees
 * half an entry.
 */
export async function writeHotEntry(path: string, entry: HotEntry): Promise<void> {
  const scratch = `${path}.writing`;
  await Deno.writeTextFile(scratch, JSON.stringify(entry));
  await Deno.rename(scratch, path);
}

/**
 * Records the text of each hot file in `paths` as the page now runs it, for the saves that were not
 * patched one by one (a burst of several files reloads the page onto all of them).
 */
export async function refreshBaselines(root: string, paths: readonly string[]): Promise<void> {
  for (const path of paths.filter((candidate) => isHotFile(root, candidate))) {
    try {
      BASELINES.replace(hotKey(root, path), await Deno.readTextFile(path));
    } catch (error) {
      // A file removed since the save has nothing to record; any other failure is not expected.
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
}
