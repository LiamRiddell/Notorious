/**
 * @module
 * The page-storage gate (ADR-0289): the page's own storage (`localStorage`, `sessionStorage`,
 * IndexedDB, cookies) belongs to its origin, and the desktop app serves the page from a port it
 * picks at each start, so anything kept there is lost at every real start. Device state goes to
 * the core (`app.device.keep`); this gate fails when source code reaches for page storage again.
 *
 * Three files are allowed, each for a reason that is written beside it. Everything else, strings
 * included (`Reflect.get(globalThis, "localStorage")`), is a finding; comments are not. The gate
 * reads names, so a name built at run time ("local" + "Storage") is beyond it, and review is the
 * second line.
 *
 * ```mermaid
 * flowchart LR
 *   SRC["packages/*, apps/*, storybook: .ts and .tsx, not tests"] --> SCAN["each line without its comment"]
 *   SCAN -->|"names page storage"| ALLOW{"allow-listed file?"}
 *   ALLOW -->|"no"| FINDING["finding: file, line, name"]
 * ```
 */
import { fromFileUrl, join, relative, SEPARATOR } from "@std/path";
import { scanTypeScript } from "./style/scanner.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * The files that may name page storage, and why.
 */
export const ALLOWED: Readonly<Record<string, string>> = Object.freeze({
  "packages/app/src/legacyPageStorage.ts":
    "reads old local storage once to bring values to the core, then removes them",
  "packages/app/src/pendingRequests.ts":
    "the window's session storage holds unanswered requests for a reload of this window only",
  "packages/app/src/pageKeepPart.ts":
    "the window's session storage holds the selection and panel a recovery reload of this window opens with (ADR-0324)",
});

/**
 * The names of page storage.
 */
const NAMES = /\b(localStorage|sessionStorage|indexedDB|openDatabase|document\s*\.\s*cookie)\b/g;

/**
 * Folders the gate never reads.
 */
const SKIPPED = new Set(["node_modules", ".git", ".claude", "dist", "generated", "fixtures"]);

/**
 * One use of page storage.
 */
export interface StorageFinding {
  readonly file: string;
  readonly line: number;
  readonly name: string;
}

/**
 * The names of page storage in `source`, with their lines, leaving out comments.
 */
export function storageNames(source: string): { line: number; name: string }[] {
  const found: { line: number; name: string }[] = [];
  const raw = source.split(/\r?\n/);
  scanTypeScript(source).forEach((scanned, at) => {
    const text = raw[at] ?? "";
    const own = scanned.comment === "" ? text : text.replace(scanned.comment, "");
    for (const match of own.matchAll(NAMES)) found.push({ line: at + 1, name: match[1] ?? "" });
  });
  return found;
}

/**
 * Whether a path (relative to the repository, with `/`) is source the gate reads: TypeScript that
 * is not a test.
 */
export function readsPath(path: string): boolean {
  if (!/\.tsx?$/.test(path) || /\.test\.tsx?$/.test(path)) return false;
  if (path.split("/").includes("tests")) return false;
  return /^(packages\/[^/]+\/src|apps|storybook)\//.test(path);
}

/**
 * Every source file under `folder`, as paths relative to `root` with `/`.
 */
async function sources(root: string, folder: string): Promise<string[]> {
  const paths: string[] = [];
  for await (const entry of Deno.readDir(join(root, folder))) {
    if (SKIPPED.has(entry.name)) continue;
    const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
    if (entry.isDirectory) paths.push(...await sources(root, path));
    else if (entry.isFile && readsPath(path)) paths.push(path);
  }
  return paths;
}

/**
 * Every use of page storage in the repository's source outside the allow-list.
 */
export async function checkPageStorage(root: string): Promise<StorageFinding[]> {
  const findings: StorageFinding[] = [];
  for (const folder of ["packages", "apps", "storybook"]) {
    try {
      for (const file of await sources(root, folder)) {
        if (Object.hasOwn(ALLOWED, file)) continue;
        const source = await Deno.readTextFile(join(root, file));
        for (const { line, name } of storageNames(source)) findings.push({ file, line, name });
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return findings;
}

if (import.meta.main) {
  const root = fromFileUrl(new URL("..", import.meta.url));
  const findings = await checkPageStorage(root);
  for (const one of findings) {
    printError(
      `${
        relative(root, join(root, one.file)).split(SEPARATOR).join("/")
      }:${one.line} ${one.name}: ` +
        "device state goes to the core (app.device.keep), not the page's storage (ADR-0289)",
    );
  }
  if (findings.length > 0) Deno.exit(1);
  printLine("page storage: no use outside the allow-list");
}
