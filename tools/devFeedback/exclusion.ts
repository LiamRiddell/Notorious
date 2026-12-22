/**
 * @module
 * The checks that keep the dev feedback tool out of everything that ships (ADR-0562). The tool
 * lives under `tools/devFeedback/`; no file of `packages/` or `apps/` may name it, and no build may
 * hold its marker. Three callers use these: a test of the production bundle, the verify step `dev feedback exclusion` on
 * the sources, and both packaging tasks, which refuse to pack a build that carries the marker.
 */
import { join, relative } from "@std/path";
import { InvalidOperationError } from "@notorious/validation/errors";
import { printError, printLine } from "../terminal.ts";
import { FEEDBACK_MARKER, FEEDBACK_MODULE_FOLDER } from "./marker.ts";

/**
 * The folders whose sources ship, which may not name the tool.
 */
export const SHIPPED_FOLDERS: readonly string[] = ["packages", "apps"];

/**
 * Folders never read: installed libraries and generated output.
 */
const SKIPPED = new Set(["node_modules", ".git", "generated", "dist"]);

/**
 * The words that give the tool away in a source: its folder name in an import, its marker, and
 * its store's folder.
 */
const GIVEAWAYS: readonly string[] = [FEEDBACK_MODULE_FOLDER, FEEDBACK_MARKER, "/.feedback"];

/**
 * True when `text` holds the marker.
 */
export function holdsMarker(text: string): boolean {
  return text.includes(FEEDBACK_MARKER);
}

/**
 * True when the file at `path` holds the marker, read in chunks that overlap by the marker's
 * length so a marker split across two chunks is found.
 */
export async function fileHoldsMarker(path: string): Promise<boolean> {
  const marker = new TextEncoder().encode(FEEDBACK_MARKER);
  const file = await Deno.open(path, { read: true });
  // The readable closes the file when it ends, and when this returns early it cancels the read.
  let carried: Uint8Array = new Uint8Array(0);
  for await (const chunk of file.readable) {
    const joined = new Uint8Array(carried.length + chunk.length);
    joined.set(carried);
    joined.set(chunk, carried.length);
    if (indexOfBytes(joined, marker) !== -1) return true;
    carried = joined.slice(Math.max(0, joined.length - marker.length + 1));
  }
  return false;
}

/**
 * Where `needle` starts in `haystack`, or -1.
 */
function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  const last = haystack.length - needle.length;
  for (let start = 0; start <= last; start += 1) {
    let index = 0;
    while (index < needle.length && haystack[start + index] === needle[index]) index += 1;
    if (index === needle.length) return start;
  }
  return -1;
}

/**
 * Refuses a build that holds the marker: each of `paths` is read, and the first that holds it is
 * named in an `InvalidOperationError`. A release never packs a page that carries the tool.
 */
export async function refuseMarkerInBuild(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    if (await fileHoldsMarker(path)) {
      throw new InvalidOperationError({
        message: `${path} holds the dev feedback marker; the overlay must never ship`,
      });
    }
  }
}

/**
 * The source files under the shipped folders of `root` that name the tool, as paths relative to
 * `root`. Only `.ts`, `.tsx`, `.json`, `.js`, `.mjs`, `.css` and `.html` files are read.
 */
export async function shippedSourcesNamingTheTool(root: string): Promise<string[]> {
  const found: string[] = [];
  const visit = async (folder: string): Promise<void> => {
    for await (const entry of Deno.readDir(folder)) {
      const path = join(folder, entry.name);
      if (entry.isDirectory && !SKIPPED.has(entry.name)) await visit(path);
      else if (entry.isFile && /\.(?:tsx?|json|js|mjs|css|html)$/.test(entry.name)) {
        const text = await Deno.readTextFile(path);
        if (GIVEAWAYS.some((word) => text.includes(word))) {
          found.push(relative(root, path).replaceAll("\\", "/"));
        }
      }
    }
  };
  for (const folder of SHIPPED_FOLDERS) {
    try {
      await visit(join(root, folder));
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return found.sort();
}

/**
 * The files under `folder`, at any depth, that hold the marker, as paths relative to it. A built
 * Storybook is checked this way, so a published build never carries the overlay.
 */
export async function filesHoldingMarker(folder: string): Promise<string[]> {
  const found: string[] = [];
  const visit = async (current: string): Promise<void> => {
    for await (const entry of Deno.readDir(current)) {
      const path = join(current, entry.name);
      if (entry.isDirectory) await visit(path);
      else if (entry.isFile && await fileHoldsMarker(path)) {
        found.push(relative(folder, path).replaceAll("\\", "/"));
      }
    }
  };
  await visit(folder);
  return found.sort();
}

/**
 * The shipped sources that name the tool, as boundary violations (ADR-0562): the tool lives in
 * `tools/devFeedback/` and only a development entry (`tools/pageDev.ts`, Storybook's
 * configuration) may import it.
 */
export async function feedbackToolViolations(
  root: string,
): Promise<{ file: string; line: number; specifier: string; message: string }[]> {
  return (await shippedSourcesNamingTheTool(root)).map((file) => ({
    file,
    line: 1,
    specifier: "",
    message: "a shipped source names the dev feedback tool, which must never ship (ADR-0562)",
  }));
}

if (import.meta.main && Deno.args[0] === "--build") {
  // `--build <folder>`: refuse a built Storybook, or any built folder, that holds the marker.
  const folder = Deno.args[1] ?? "dist/storybook";
  const holding = await filesHoldingMarker(folder);
  if (holding.length > 0) {
    printError(
      `${folder} holds the dev feedback marker in ${holding.length} file(s):\n${
        holding.join("\n")
      }`,
    );
    Deno.exit(1);
  }
  printLine(`${folder} holds no dev feedback marker.`);
} else if (import.meta.main) {
  const found = await feedbackToolViolations(Deno.args[0] ?? Deno.cwd());
  if (found.length > 0) {
    printError(
      `Dev feedback exclusion: ${found.length} shipped source(s) name the tool\n${
        found.map((violation) => violation.file).join("\n")
      }`,
    );
    Deno.exit(1);
  }
  printLine("Dev feedback exclusion: no shipped source names the tool.");
}
