/**
 * @module
 *
 * The `file-names` rule of docs/style-guide.md (ADR-0043): TypeScript files and the folders
 * that hold them are named in camelCase, as in the monaco-editor source, with a file's role as
 * a dotted suffix (`board.worker.ts`, `textModel.test.ts`). A package's own folder keeps its
 * package name (`packages/collaboration-server`), because that name is the import specifier.
 */
import type { Violation } from "./rules.ts";

/**
 * One camelCase word: a lowercase letter, then letters and digits.
 */
const CAMEL_CASE = /^[a-z][a-zA-Z0-9]*$/;

/**
 * A package's folder name, as its import specifier spells it: lowercase words joined by
 * hyphens.
 */
const PACKAGE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/**
 * The folders whose children are packages, each named after its package.
 */
const PACKAGE_PARENTS = new Set(["packages", "apps"]);

/**
 * The extensions the rule names: TypeScript, with and without JSX.
 */
const SOURCE_EXTENSIONS = [".ts", ".tsx"];

/**
 * Whether the rule reads `path`: every TypeScript file, with or without JSX.
 */
export function namesAreChecked(path: string): boolean {
  return SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension));
}

/**
 * The parts of a TypeScript path that break the rule: each folder, then the file's name and
 * each dotted suffix before its extension. Folders and files whose names start with a dot
 * belong to tools (`.storybook`) and are left alone.
 */
export function checkFileName(path: string): Violation[] {
  const segments = path.split("/");
  const fileName = segments.pop() ?? "";
  const out: Violation[] = [];
  segments.forEach((folder, index) => {
    const isPackage = PACKAGE_PARENTS.has(segments[index - 1] ?? "") && index === 1;
    if (folder.startsWith(".") || CAMEL_CASE.test(folder)) return;
    if (isPackage && PACKAGE_NAME.test(folder)) return;
    out.push(violation(path, `folder "${folder}" is not camelCase; write ${camelCase(folder)}`));
  });
  if (fileName.startsWith(".")) return out;
  const parts = fileName.split(".").slice(0, -1);
  const wrong = parts.filter((part) => !CAMEL_CASE.test(part));
  if (wrong.length > 0) {
    const suggestion = parts.map(camelCase).join(".") + fileName.slice(fileName.lastIndexOf("."));
    out.push(violation(path, `"${fileName}" is not camelCase; write ${suggestion}`));
  }
  return out;
}

/**
 * The camelCase spelling of a name written with underscores, hyphens or a leading capital:
 * `page_bridge` becomes `pageBridge`, and a `_test` suffix becomes the `.test` role.
 */
export function camelCase(name: string): string {
  const role = name.replace(/_test$/, ".test");
  return role.split(".").map(joinWords).join(".");
}

/**
 * One name part with its underscores and hyphens removed, each following word capitalized and
 * the first letter lowercase: `page_bridge` becomes `pageBridge`.
 */
function joinWords(part: string): string {
  const joined = part
    .split(/[_-]+/)
    .filter((word) => word !== "")
    .map((word, index) => index === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
  return joined.charAt(0).toLowerCase() + joined.slice(1);
}

/**
 * One `file-names` finding against the whole file.
 */
function violation(path: string, message: string): Violation {
  return { path, line: 0, rule: "file-names", message };
}
