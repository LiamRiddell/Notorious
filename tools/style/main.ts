/**
 * @module
 *
 * The style check (docs/style-guide.md): reads every source, document and configuration file
 * in the repository and reports each line that breaks a rule, with the rule's name. Run with
 * `deno task style`; `deno task verify` runs it as one of its gates.
 */
import { fromFileUrl, join, relative, SEPARATOR } from "@std/path";
import { checkEscapeHatches, findEscapeHatches, findRuleSwitches } from "./escapeHatches.ts";
import { checkFileName, namesAreChecked } from "./fileNames.ts";
import { scanTypeScript } from "./scanner.ts";
import { checkFileSize, fileSizeIsChecked, type Oversized, staleEntries } from "./fileSize.ts";
import {
  checkHandMade,
  HAND_MADE_LIST,
  type HandMade,
  nuiPartsAreChecked,
  staleHandMade,
} from "./handMade.ts";
import { checkJson, dictionary, number, object } from "@notorious/validation";
import { checkTypeFloor, typeFloorIsChecked } from "./typeFloor.ts";
import { checkDesign, planned } from "./designPlan.ts";
import { checkControlStates, readShippedSheet } from "./controlStates.ts";
import { checkTimerCleanup, timerCleanupIsChecked } from "./timerCleanup.ts";
import { designSourceIsChecked } from "./designSource.ts";
import { checkTypeRamp, typeRampIsChecked } from "./typeRamp.ts";
import {
  checkTypedErrors,
  findUntypedErrors,
  findUntypedErrorsInText,
  typedErrorsAreChecked,
} from "./typedErrors.ts";
import { printError, printLine } from "../terminal.ts";
import {
  checkMarkdown,
  checkPathNames,
  checkText,
  checkTypeScript,
  type RuleName,
  type Violation,
} from "./rules.ts";

/**
 * Folders the check never reads: version control, dependencies, build output, local tools'
 * worktrees, test fixtures that are hostile on purpose, the page bundle, the local data of
 * `deno task page:dev`, the drafts and run history `deno task ui:check` keeps in `.uicheck` and
 * the build and history it writes beside a surface in `.workbench` (both ignored by git, like
 * `.dev-data`), the shadcn/ui components kept exactly as its CLI writes them, and the
 * Notorious UI kit's build, kept exactly as the design system publishes it.
 */
export const SKIPPED_FOLDERS: ReadonlySet<string> = new Set([
  ".git",
  ".dev-data",
  ".uicheck",
  ".workbench",
  "generated",
  "node_modules",
  "dist",
  ".kilo",
  ".claude",
  "fixtures",
  "base",
  "kit",
]);

/**
 * The file kinds the check reads, by extension.
 */
const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".md",
  ".json",
  ".jsonc",
  ".yml",
  ".yaml",
  ".css",
  ".html",
]);

/**
 * Files the check never reads: the lock file is written by Deno, the license text is the
 * license's own, and the third-party notices hold other projects' license texts word for word
 * (#1201).
 */
const SKIPPED_FILES = new Set(["deno.lock", "LICENSE", "THIRD_PARTY_NOTICES.md"]);

/**
 * The file kinds whose names the `file-names` rule reads. Files with JSX are named like any
 * other TypeScript file, although their text is not checked yet.
 */
const NAMED_EXTENSIONS = new Set([".ts", ".tsx"]);

/**
 * Every file under `root` with one of `extensions`, as paths relative to it with forward
 * slashes. The check reads its text rules over every text file kind by default.
 */
export async function listFiles(
  root: string,
  extensions: ReadonlySet<string> = TEXT_EXTENSIONS,
): Promise<string[]> {
  const out: string[] = [];
  const walk = async (folder: string): Promise<void> => {
    for await (const entry of Deno.readDir(folder)) {
      const full = join(folder, entry.name);
      if (entry.isDirectory && !SKIPPED_FOLDERS.has(entry.name)) await walk(full);
      const extension = entry.name.slice(entry.name.lastIndexOf("."));
      if (entry.isFile && !SKIPPED_FILES.has(entry.name) && extensions.has(extension)) {
        out.push(relative(root, full).split(SEPARATOR).join("/"));
      }
    }
  };
  await walk(root);
  return out.sort();
}

/**
 * The files over the size limit that are listed with their lengths, read through a schema; a file
 * that is missing, is not JSON or is not that shape lists nothing, so every long file then fails.
 */
export async function readOversized(root: string): Promise<Oversized> {
  const text = await Deno.readTextFile(join(root, "tools/style/oversizedFiles.json")).catch(
    (error) => {
      // A missing list is an empty one: every file over the limit then breaks the rule.
      if (error instanceof Deno.errors.NotFound) return "{}";
      throw error;
    },
  );
  const read = checkJson(
    dictionary(number({ min: 1_001, max: 1_000_000, whole: true }), {
      max: 1_000,
    }),
    text,
    "oversizedFiles.json",
  );
  return read.ok ? read.value : {};
}

/**
 * The hand-made controls and floating surfaces that are listed by file, read through a schema; a
 * file that is missing, is not JSON or is not that shape lists nothing, so every one then fails.
 */
export async function readHandMade(root: string): Promise<HandMade> {
  const text = await Deno.readTextFile(join(root, HAND_MADE_LIST)).catch((error) => {
    // A missing list is an empty one: every hand-made part then breaks the rule.
    if (error instanceof Deno.errors.NotFound) return "{}";
    throw error;
  });
  const count = number({ min: 0, max: 1_000, whole: true });
  const read = checkJson(
    dictionary(object({ controls: count, surfaces: count }), { max: 1_000 }),
    text,
    "handMadeParts.json",
  );
  return read.ok ? read.value : {};
}

/**
 * Every rule broken by one file.
 */
export function checkFile(path: string, text: string): Violation[] {
  const out = [...checkText(path, text), ...checkPathNames(path)];
  if (path.endsWith(".ts")) out.push(...checkTypeScript(path, text));
  if (path.endsWith(".md")) out.push(...checkMarkdown(path, text));
  return out;
}

/**
 * Checks every file under `root`.
 */
export async function checkRepository(root: string): Promise<Violation[]> {
  const out: Violation[] = [];
  const oversized = await readOversized(root);
  const sized = new Set<string>();
  const handMade = await readHandMade(root);
  const partsRead = new Set<string>();
  for (const path of await listFiles(root)) {
    out.push(...checkFile(path, await Deno.readTextFile(join(root, path))));
  }
  // The source rules read each named file once, then the design rules mark their findings with
  // the dated plan, so a rule still being swept warns and does not fail.
  for (const path of await listFiles(root, NAMED_EXTENSIONS)) {
    if (namesAreChecked(path)) out.push(...checkFileName(path));
    const source = await Deno.readTextFile(join(root, path));
    out.push(...checkSourceEscapeHatches(path, source));
    if (fileSizeIsChecked(path)) {
      sized.add(path);
      out.push(...checkFileSize(path, source, oversized));
    }
    if (nuiPartsAreChecked(path)) {
      partsRead.add(path);
      out.push(...checkHandMade(path, source, handMade));
    }
    if (typedErrorsAreChecked(path)) out.push(...checkSourceTypedErrors(path, source));
    if (typeRampIsChecked(path)) out.push(...checkTypeRamp(path, source));
    if (typeFloorIsChecked(path)) out.push(...checkTypeFloor(path, source));
    if (designSourceIsChecked(path)) out.push(...checkDesign(path, source));
    if (timerCleanupIsChecked(path)) out.push(...planned(checkTimerCleanup(path, source)));
  }
  out.push(...staleEntries(oversized, sized));
  out.push(...checkControlStates(await readShippedSheet(root)));
  out.push(...staleHandMade(handMade, partsRead));
  return out;
}

/**
 * The `no-escape-hatches` findings for one TypeScript file. A `.tsx` file is read for the
 * comments that switch rules off only, because the scanner cannot tell its JSX text from code.
 */
export function checkSourceEscapeHatches(path: string, text: string): Violation[] {
  const hatches = path.endsWith(".tsx")
    ? findRuleSwitches(text)
    : findEscapeHatches(scanTypeScript(text));
  return checkEscapeHatches(path, hatches);
}

/**
 * The `typed-errors` findings for one TypeScript file (ADR-0321). A `.tsx` file is read from
 * its text with comment lines taken off, because the scanner cannot tell its JSX text from code.
 */
export function checkSourceTypedErrors(path: string, text: string): Violation[] {
  const found = path.endsWith(".tsx")
    ? findUntypedErrorsInText(text, path)
    : findUntypedErrors(scanTypeScript(text), path);
  return checkTypedErrors(path, found);
}

/**
 * How many violations each rule has.
 */
export function countByRule(violations: readonly Violation[]): Map<RuleName, number> {
  const counts = new Map<RuleName, number>();
  for (const violation of violations) {
    counts.set(violation.rule, (counts.get(violation.rule) ?? 0) + 1);
  }
  return counts;
}

/**
 * The repository folder of a module two folders below it, such as this one, as a file system
 * path. The URL is decoded rather than its pathname read, so a drive letter on Windows, a space
 * or a non-ASCII letter in a folder name gives the real path. A URL that is not a file URL is
 * refused with a `TypeError`.
 */
export function repositoryRootOf(moduleUrl: string | URL): string {
  return fromFileUrl(new URL("../../", moduleUrl));
}

/**
 * The repository this style check belongs to, as a file system path.
 */
export const REPOSITORY_ROOT: string = repositoryRootOf(import.meta.url);

if (import.meta.main) {
  const violations = await checkRepository(REPOSITORY_ROOT);
  const quiet = Deno.args.includes("--summary");
  for (const violation of quiet ? [] : violations) {
    const kind = violation.severity === "warning" ? " (warning)" : "";
    printLine(`${violation.path}:${violation.line} ${violation.rule}${kind}: ${violation.message}`);
  }
  for (const [rule, count] of countByRule(violations)) printError(`${rule}: ${count}`);
  if (violations.some((violation) => violation.severity !== "warning")) Deno.exitCode = 1;
}
