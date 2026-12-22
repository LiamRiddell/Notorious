/**
 * @module
 * Reads a component file's text for hot apply (ADR-0641, docs/architecture/dev-feedback.md, Hot
 * apply): which files may be patched into an open page, which of their top level names are
 * components, the hooks each component calls (its signature, so a changed hook list resets state
 * and an unchanged one keeps it), and the imports the page must hand a patch. Everything here is
 * plain text analysis of one file, so it is tested without a bundler or a page. The analysis is
 * conservative on purpose: a file it cannot vouch for is not patched, and the page reloads.
 */

/**
 * The folders, under the repository root, whose component files may be patched.
 */
export const HOT_FOLDERS: readonly string[] = ["packages", "apps/desktop"];

/**
 * The most imports one patched file may have; a larger file reloads.
 */
export const MAX_HOT_IMPORTS = 200;

/**
 * Whether `path` (absolute or relative to `root`) is a component file hot apply may patch: a
 * `.tsx` file under one of the folders, and not a test, a story, a dependency or generated output.
 */
export function isHotFile(root: string, path: string): boolean {
  const plain = path.replaceAll("\\", "/");
  const base = root.replaceAll("\\", "/").replace(/\/+$/, "");
  const relative = plain.toLowerCase().startsWith(`${base.toLowerCase()}/`)
    ? plain.slice(base.length + 1)
    : plain;
  if (!relative.endsWith(".tsx") || relative.includes("..")) return false;
  if (/(^|\/)(node_modules|generated|tests?|stories|\.git)\//.test(relative)) return false;
  if (/\.(test|stories|story)\.tsx$/.test(relative)) return false;
  return HOT_FOLDERS.some((folder) => relative.startsWith(`${folder}/`));
}

/**
 * The key a file is known by in the page: its path from the root with forward slashes.
 */
export function hotKey(root: string, path: string): string {
  const plain = path.replaceAll("\\", "/");
  const base = root.replaceAll("\\", "/").replace(/\/+$/, "");
  return plain.toLowerCase().startsWith(`${base.toLowerCase()}/`)
    ? plain.slice(base.length + 1)
    : plain;
}

/**
 * Whether `name` reads as a component's name: a capital, then letters and digits with at least one
 * lower case letter (so `Panel` is, `PANEL` and `DEFAULT_SIZE` are not).
 */
export function isComponentName(name: string): boolean {
  return /^[A-Z][A-Za-z0-9]*$/.test(name) && /[a-z]/.test(name);
}

/**
 * The module specifiers a file imports for values, in order and without repeats. A type only
 * import is not listed, because the page has no module for it.
 */
export function importSpecifiers(source: string): string[] {
  const found = new Set<string>();
  const pattern = /^import\s+(?!type\b)[^"';]*?\bfrom\s*["']([^"']+)["']/gm;
  for (const match of source.matchAll(pattern)) {
    const specifier = match[1];
    if (specifier !== undefined) found.add(specifier);
  }
  return [...found];
}

/**
 * What one component declaration looks like: its name and the text up to the next top level
 * declaration, in which its hooks are looked for.
 */
export interface ComponentFacts {
  readonly names: readonly string[];
  /**
   * The hook calls of each component in the order they are written, joined by commas.
   */
  readonly signatures: Readonly<Record<string, string>>;
}

const DECLARATION_START =
  /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\b|const\b|let\b|var\b|class\b|type\b|interface\b|enum\b|import\b|export\b)/m;
const FUNCTION_DECLARATION = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Z]\w*)/;
const CONSTANT_DECLARATION =
  /^(?:export\s+)?const\s+([A-Z]\w*)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>|(?:React\.)?(?:memo|forwardRef)\s*[<(])/;

/**
 * The text of each top level declaration: a line that starts in the first column and what follows
 * it up to the next such line.
 */
function declarations(source: string): string[] {
  const lines = source.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (DECLARATION_START.test(line) && current.length > 0) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  blocks.push(current.join("\n"));
  return blocks;
}

/**
 * The components a file declares at its top level, exported or not, and each one's hook calls.
 */
export function componentFacts(source: string): ComponentFacts {
  const names: string[] = [];
  const signatures: Record<string, string> = {};
  for (const block of declarations(source)) {
    const first = block.split("\n", 1)[0] ?? "";
    const name = FUNCTION_DECLARATION.exec(first)?.[1] ?? CONSTANT_DECLARATION.exec(first)?.[1];
    if (name === undefined || !isComponentName(name) || names.includes(name)) continue;
    names.push(name);
    const hooks = [...block.matchAll(/\b(use[A-Z]\w*)\s*[<(]/g)].map((match) => match[1] ?? "");
    signatures[name] = hooks.join(",");
  }
  return { names, signatures };
}

/**
 * Lines that continue the statement above them although they start in the first column: closers,
 * comments and the stars of a comment block.
 */
const CONTINUATION = /^(?:[}\])`>]|\/\/|\/\*|\*)/;

/**
 * Whether `line` is only a comment: a line comment, or part of a block comment with no code after
 * the comment's end (`/* note *\/ run();` is code).
 */
function commentOnly(line: string): boolean {
  const text = line.trim();
  if (text.startsWith("//")) return true;
  if (!text.startsWith("/*") && !text.startsWith("*")) return false;
  const end = text.indexOf("*/");
  if (end === -1) return true;
  const after = text.slice(end + 2).trim();
  return after === "" || after.startsWith("//");
}

/**
 * The top level statements of a file, each as its lines. A statement starts at a line in the first
 * column that is not a closer or a comment; the file is formatted code, so what is nested is
 * indented. A line the formatter would not leave there is read as a statement of its own, which the
 * allowlist then judges, so an odd file reloads rather than being patched.
 */
function topLevelStatements(source: string): string[][] {
  const statements: string[][] = [];
  for (const line of source.split("\n")) {
    // Blank lines and comments say nothing the allowlist judges.
    if (line.trim() === "" || commentOnly(line)) continue;
    const starts = !/^\s/.test(line) && !CONTINUATION.test(line);
    const last = statements.at(-1);
    if (starts || last === undefined) statements.push([line]);
    else last.push(line);
  }
  return statements;
}

/**
 * Whether `text` wraps a component in a call: `inVaultMessages(Screen)`, `observer(function ...)`,
 * `connect(Panel)`. The wrapper is a function of the component, not a new place to hold state, but
 * a call that creates something (`createStore(Screen)`) is not that.
 */
function wrapsComponent(text: string): boolean {
  const call =
    /^([A-Za-z_$][\w$.]*)\s*(?:<[^>]*>)?\(\s*(?:(?:"[^"]*"\s*,\s*)*[A-Z]\w*\s*[,)]|function\b|async\b|\(|[A-Za-z_$][\w$]*\s*=>)/
      .exec(text);
  return call !== null && !/^(?:create|make|new)(?:[A-Z_]|$)/.test(call[1] ?? "");
}

/**
 * Whether the text a constant is set to is one a second copy of it cannot disturb: a function, a
 * component wrapper, a plain literal (a string, a number, a table with content) or another name.
 * A call, a `new`, an empty table (which is filled later) or a table that makes something is not.
 */
function allowedInitializer(initializer: string, statement: string, name = ""): boolean {
  const text = initializer.trim();
  if (isComponentName(name) && wrapsComponent(text)) return true;
  if (/^(?:async\s+)?function\b/.test(text)) return true;
  if (/^(?:async\s+)?(?:[A-Za-z_$][\w$]*|\([^)]*\))\s*(?::[^=]+)?=>/.test(text)) return true;
  // A function whose parameters run over lines or take type parameters.
  if (/^(?:async\s*)?[(<]/.test(text)) return statement.includes("=>");
  if (/^(?:React\.)?(?:memo|forwardRef)\s*[<(]/.test(text)) return true;
  if (
    /^[\w$.]+(?:\[["'][^"'\n]*["']\])*;?$/.test(text) &&
    !/^(?:true|false|null|undefined|\d)/.test(text)
  ) return true;
  if (/^(?:["'`\d-]|\/[^/*]|(?:true|false|null|undefined)\b)/.test(text)) return true;
  const table = /^(?:Object\.freeze\(\s*)?[{[]\s*(.?)/.exec(text);
  if (table === null || /^[}\]]?$/.test(table[1] ?? "")) return false;
  return !/\bnew\s+[A-Z]|\b(?:create|make)[A-Z]\w*\s*[<(]/.test(statement);
}

/**
 * Whether a top level statement only declares: an import, a type, a function, a component constant
 * or a plain constant, with or without `export`.
 */
function allowedStatement(lines: readonly string[]): boolean {
  const first = lines[0] ?? "";
  // A directive such as "use client" is a string on a line of its own.
  if (/^["'][^"']*["'];?$/.test(first.trim())) return true;
  if (/^import\s*\(/.test(first)) return false;
  if (/^import\b/.test(first)) return true;
  const head = first.replace(/^export\s+(?:default\s+)?/, "");
  if (/^(?:[{*]|type\b|interface\b|declare\b|(?:async\s+)?function\b)/.test(head)) return true;
  const statement = lines.join("\n");
  const constant = /^const\s+([\w$]+)\s*(?::(?:[^=]|=>)+?)?=(?!>)\s*(.*)$/.exec(head);
  if (constant !== null) {
    // The initializer is the rest of the first line and every line after it.
    const initializer = [constant[2] ?? "", ...lines.slice(1)].join("\n").trim();
    return allowedInitializer(initializer, statement, constant[1]);
  }
  // `export default Name;` and `export default memo(...)` take the constant's rules.
  return head !== first && allowedInitializer(head, statement);
}

/**
 * Why a file may not be patched, in plain words, or null when nothing in its text forbids it. The
 * file's top level is an allowlist: imports, types, function declarations, component constants and
 * plain constants. Anything else there (a `let`, a `new`, a call such as `makeCache()` or
 * `setInterval(...)`, a class, a bare statement) is state or a side effect that a patch would run a
 * second time or hold a second copy of, and a context made there would split its providers from its
 * readers. Those files reload.
 */
export function unsafeReason(source: string): string | null {
  const imports = importSpecifiers(source).length;
  if (imports > MAX_HOT_IMPORTS) return "the file imports too many modules to patch";
  if (/\bcreateContext\s*[<(]/.test(source)) return "the file makes a React context";
  if (!topLevelStatements(source).every(allowedStatement)) {
    return "the file keeps state of its own or runs code outside its components";
  }
  if (componentFacts(source).names.length === 0) return "the file declares no component";
  return null;
}

/**
 * The JavaScript appended to a component file in the page's own build, which tells the page what
 * the file holds: `notoriousHot.register(key, exports, components, signatures, dependencies)`.
 * `dependencies` carries the namespace of each module the file imports, under the specifier the
 * file spells it with, so a patch of the file can be handed the very same module instances.
 */
export function registrationEpilogue(key: string, source: string, selfSpecifier: string): string {
  const facts = componentFacts(source);
  const specifiers = importSpecifiers(source).filter((specifier) => specifier !== selfSpecifier);
  const imports = specifiers.map((specifier, index) =>
    `import * as __hotDep${index} from ${JSON.stringify(specifier)};`
  );
  const dependencies = specifiers.map((specifier, index) =>
    `${JSON.stringify(specifier)}: __hotDep${index}`
  );
  const components = facts.names.map((name) =>
    `${JSON.stringify(name)}: typeof ${name} === "undefined" ? undefined : ${name}`
  );
  return `\n;import * as __hotSelf from ${JSON.stringify(selfSpecifier)};
import * as __hotJsx from "react/jsx-runtime";
${imports.join("\n")}
globalThis.notoriousHot?.register(${JSON.stringify(key)}, __hotSelf, {${components.join(", ")}}, ${
    JSON.stringify(facts.signatures)
  }, {"react/jsx-runtime": __hotJsx${dependencies.length > 0 ? ", " : ""}${
    dependencies.join(", ")
  }});
`;
}

/**
 * The JavaScript appended to a patch, which hands the page the components and signatures the
 * patched file holds, beside the exports the module has on its own.
 */
export function patchEpilogue(source: string): string {
  const facts = componentFacts(source);
  const components = facts.names.map((name) =>
    `${JSON.stringify(name)}: typeof ${name} === "undefined" ? undefined : ${name}`
  );
  return `\nexport const __notoriousHotModule = { components: {${
    components.join(", ")
  }}, signatures: ${JSON.stringify(facts.signatures)} };\n`;
}

/**
 * One import clause turned into the destructuring that reads the same names from the page's own
 * module `access`: `{ a, b as c }` becomes `{ a, b: c }`, a default becomes `default: X`, and a
 * namespace becomes the module itself.
 */
function clauseToDeclaration(clause: string, access: string): string {
  const namespace = /^\*\s+as\s+([\w$]+)$/.exec(clause.trim());
  if (namespace !== null) return `const ${namespace[1]} = ${access};`;
  const parts: string[] = [];
  const named = /\{([\s\S]*)\}/.exec(clause);
  const head = clause.replace(/\{[\s\S]*\}/, "").replace(/,\s*$/, "").trim();
  if (head !== "") parts.push(`default: ${head}`);
  for (const item of (named?.[1] ?? "").split(",")) {
    const trimmed = item.trim();
    if (trimmed === "") continue;
    const alias = /^([\w$]+)\s+as\s+([\w$]+)$/.exec(trimmed);
    parts.push(alias === null ? trimmed : `${alias[1]}: ${alias[2]}`);
  }
  return `const { ${parts.join(", ")} } = ${access};`;
}

/**
 * Rewrites the import statements of `code`, as esbuild prints them, to read each module from the
 * page: the patch is a module of its own, and what it imports must be what the page already
 * holds. `key` names the file whose registration lists the modules. An import the page did not
 * register fails when the patch runs, which the page answers by reloading.
 */
export function readImportsFromPage(code: string, key: string): string {
  const read = (specifier: string) =>
    `globalThis.notoriousHot.dependency(${JSON.stringify(key)}, ${JSON.stringify(specifier)})`;
  return code
    .replace(
      /^import\s+([^"';]*?)\s+from\s+"([^"]+)";?$/gm,
      (_whole, clause: string, specifier: string) => clauseToDeclaration(clause, read(specifier)),
    )
    .replace(/^import\s+"([^"]+)";?$/gm, () => "");
}

/**
 * Collapses the white space of a block, so a re-indented declaration is the same declaration.
 */
function squashed(block: string): string {
  return block.replace(/\s+/g, " ").trim();
}

const VALUE_DECLARATION =
  /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|const|let|var|class)\b/;

/**
 * The top level declarations of a file that give the modules that import it something to hold: values
 * (functions, constants, classes) that are not components. Imports and type declarations give
 * nothing and are left out.
 */
function valueBlocks(source: string): string[] {
  const components = new Set(componentFacts(source).names);
  return declarations(source).map(squashed).filter((block) => {
    if (!VALUE_DECLARATION.test(block)) return false;
    const name =
      /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/
        .exec(block)?.[1];
    return name === undefined || !components.has(name);
  });
}

/**
 * Whether the file exports a value that is not a component (a hook, a helper, a table). Modules
 * that import it hold the page's copy and are not given a new one by a patch.
 */
export function exportsPlainValues(source: string): boolean {
  return valueBlocks(source).some((block) => block.startsWith("export "));
}

/**
 * Why a patch of `after` may not stand in for `before`, or null when it may. A file that exports
 * values that are not components is patched only when none of its value declarations changed, since
 * the modules that import them keep the old ones and may depend on the old rest (a declaration it
 * only gained is not one of those); a file with none may change them freely, because only its own
 * components read them. `before` is the file as the
 * page runs it, or undefined when that is not known.
 */
export function plainValueRefusal(before: string | undefined, after: string): string | null {
  if (!exportsPlainValues(after) && (before === undefined || !exportsPlainValues(before))) {
    return null;
  }
  if (before === undefined) {
    return "the file exports values and no earlier copy is known to compare";
  }
  const was = valueBlocks(before);
  const now = valueBlocks(after);
  // A declaration the file gained is nothing any importer holds; one it lost or changed is.
  const lost = was.find((block) => !now.includes(block));
  return lost === undefined ? null : "the file exports values and one of its declarations changed";
}

/**
 * The text of each hot file as the page runs it, by key. The page build records a file as it loads
 * it the first time, and each save replaces the entry, because the page is then (or soon, by its
 * reload) running that text.
 */
export class Baselines {
  readonly #texts = new Map<string, string>();

  /**
   * Records `text` for `key` only if nothing is recorded yet.
   */
  seed(key: string, text: string): void {
    if (!this.#texts.has(key)) this.#texts.set(key, text);
  }

  /**
   * Forgets every recorded text.
   */
  clear(): void {
    this.#texts.clear();
  }

  /**
   * Answers the recorded text for `key`, then records `text` in its place.
   */
  replace(key: string, text: string): string | undefined {
    const before = this.#texts.get(key);
    this.#texts.set(key, text);
    return before;
  }
}

/**
 * The baselines the page build and the patch builder share inside one process.
 */
export const BASELINES = new Baselines();
