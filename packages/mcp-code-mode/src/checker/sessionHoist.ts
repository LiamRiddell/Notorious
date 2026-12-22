/**
 * @module
 * What makes a script's top-level variables survive in a script session (ADR-0413 decision 16,
 * #1776). A session keeps one QuickJS context between runs, and a script runs as the body of an
 * async function, so a `const` or a `let` at its top level would die with the run. For a session
 * the checker rewrites the script's own top-level declarations so each name lives on the context's
 * global, where the next run finds it as a free name:
 *
 * - `const x = 1, y = 2` becomes `globalThis.x = 1, globalThis.y = 2`, and `let x;` assigns
 *   `undefined`; a destructuring pattern becomes an assignment pattern, `;({ a: globalThis.a } = o)`.
 * - A function declaration stays where it is (it is hoisted, so a call before it still works) and
 *   is also put on the global at the script's start, as is a class once its declaration is run.
 * - A declaration inside a block, a loop or a function is untouched: only the top level persists.
 *
 * Names the script already has as its own globals (`console`, `notorious`, `Math` and the rest of
 * the allowlist) and `__proto__` are refused with the line, since assigning them would change what
 * the script's own world is made of or the global's prototype. Every edit inserts or removes text
 * on one line and never a line break, so every line, and every error's line, stays the script's own.
 * The tree is read from the stripped JavaScript wrapped in the async function the isolate wraps it
 * in, so a top-level `await` and `return` parse.
 */
import ts from "typescript";
import { ignoreExpected } from "@notorious/validation/errors";
import { ALLOWED_GLOBALS } from "../isolate/allowlist.ts";

/**
 * What the rewrite answers: the script as JavaScript with its top-level names on the global, or
 * why a script cannot be a session's.
 */
export type HoistAnswer =
  | { readonly ok: true; readonly code: string }
  | { readonly ok: false; readonly line: number; readonly message: string };

/**
 * The names a session's script may not declare at its top level: its own globals, and the name
 * that would change the global's prototype.
 */
const PROTECTED_NAMES: ReadonlySet<string> = new Set([
  ...ALLOWED_GLOBALS,
  "globalThis",
  "notorious",
  "console",
  "NotoriousError",
  "undefined",
  "NaN",
  "Infinity",
  "eval",
  "arguments",
  "__proto__",
]);

/**
 * The text the script is wrapped in to be read: an async function whose body is the script, so
 * `await` and `return` at its top level parse. The wrapper adds one line before the script's own.
 */
const WRAPPER_START = "async function __session() {\n";

/**
 * One edit of the wrapped text: at `at`, `remove` characters become `insert`.
 */
interface Edit {
  readonly at: number;
  readonly remove: number;
  readonly insert: string;
}

/**
 * What the walk over the top level collects: the edits, the functions to put on the global at the
 * start, and the first name that may not be declared.
 */
interface Walk {
  readonly file: ts.SourceFile;
  readonly edits: Edit[];
  readonly functions: string[];
  refused: { readonly line: number; readonly message: string } | null;
}

/**
 * The line of `node` in the script itself, one before the wrapped text's.
 */
function scriptLineOf(file: ts.SourceFile, node: ts.Node): number {
  return Math.max(1, file.getLineAndCharacterOfPosition(node.getStart(file)).line);
}

/**
 * Records the first name that may not be declared at a session's top level.
 */
function checkName(walk: Walk, identifier: ts.Identifier): boolean {
  if (!PROTECTED_NAMES.has(identifier.text)) return true;
  walk.refused ??= {
    line: scriptLineOf(walk.file, identifier),
    message: `line ${scriptLineOf(walk.file, identifier)} declares \`${identifier.text}\` at the ` +
      "top level of a session script, which is a name the script already has; name the variable " +
      "something else",
  };
  return false;
}

/**
 * Rewrites the names a binding pattern declares so each is assigned to the global, keeping the
 * pattern's own shape: a shorthand property becomes a property of its own name.
 */
function hoistPattern(walk: Walk, pattern: ts.BindingPattern): void {
  const inObject = ts.isObjectBindingPattern(pattern);
  for (const element of pattern.elements) {
    if (ts.isOmittedExpression(element)) continue;
    const name = element.name;
    if (!ts.isIdentifier(name)) {
      hoistPattern(walk, name);
      continue;
    }
    if (!checkName(walk, name)) continue;
    // A rest element (`...rest`) has no property name either, but it is not a shorthand property.
    const shorthand = inObject && element.propertyName === undefined &&
      element.dotDotDotToken === undefined;
    const insert = shorthand ? `${name.text}: globalThis.` : "globalThis.";
    walk.edits.push({ at: name.getStart(walk.file), remove: 0, insert });
  }
}

/**
 * Rewrites one top-level `const`, `let` or `var` statement into assignments to the global.
 */
function hoistVariables(walk: Walk, statement: ts.VariableStatement): void {
  const { declarations } = statement.declarationList;
  const first = declarations[0];
  if (first === undefined) return;
  // The keyword and the space after it go; a pattern needs a guard against the line before it.
  const start = statement.getStart(walk.file);
  const guard = ts.isIdentifier(first.name) ? "" : ";";
  walk.edits.push({ at: start, remove: first.getStart(walk.file) - start, insert: guard });
  for (const declaration of declarations) {
    const name = declaration.name;
    if (ts.isIdentifier(name)) {
      if (!checkName(walk, name)) continue;
      walk.edits.push({ at: name.getStart(walk.file), remove: 0, insert: "globalThis." });
      if (declaration.initializer === undefined) {
        walk.edits.push({ at: name.getEnd(), remove: 0, insert: " = undefined" });
      }
      continue;
    }
    // An assignment pattern is an expression only in parentheses, closed after its initializer.
    walk.edits.push({ at: declaration.getStart(walk.file), remove: 0, insert: "(" });
    hoistPattern(walk, name);
    walk.edits.push({ at: declaration.getEnd(), remove: 0, insert: ")" });
  }
}

/**
 * Walks the statements at the script's top level, collecting what the rewrite does to each.
 */
function hoistStatements(walk: Walk, statements: ts.NodeArray<ts.Statement>): void {
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      hoistVariables(walk, statement);
    } else if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      if (checkName(walk, statement.name)) walk.functions.push(statement.name.text);
    } else if (ts.isClassDeclaration(statement) && statement.name !== undefined) {
      // A class is not hoisted, so it is put on the global once its declaration has run.
      if (checkName(walk, statement.name)) {
        const text = `;globalThis.${statement.name.text} = ${statement.name.text};`;
        walk.edits.push({ at: statement.getEnd(), remove: 0, insert: text });
      }
    }
  }
}

/**
 * Applies the edits from the end of the text to its start, so each keeps its place.
 */
function applyEdits(text: string, edits: readonly Edit[]): string {
  let out = text;
  const ordered = [...edits].sort((left, right) => right.at - left.at);
  for (const edit of ordered) {
    out = out.slice(0, edit.at) + edit.insert + out.slice(edit.at + edit.remove);
  }
  return out;
}

/**
 * The script with its top-level names put on the global for a session's next run, or why it
 * cannot be one. The script is JavaScript already stripped of its types.
 */
export function hoistTopLevel(code: string): HoistAnswer {
  const wrapped = `${WRAPPER_START}${code}\n}`;
  let file: ts.SourceFile;
  try {
    file = ts.createSourceFile(
      "/session.js",
      wrapped,
      ts.ScriptTarget.ES2022,
      false,
      ts.ScriptKind.JS,
    );
  } catch (error) {
    // TypeScript's parser recurses; a script nested past the stack is refused, not rewritten.
    ignoreExpected(error, RangeError);
    return { ok: false, line: 1, message: "the script nests too deeply to keep as a session" };
  }
  const body = file.statements[0];
  if (body === undefined || !ts.isFunctionDeclaration(body) || body.body === undefined) {
    return { ok: true, code };
  }
  const walk: Walk = { file, edits: [], functions: [], refused: null };
  hoistStatements(walk, body.body.statements);
  if (walk.refused !== null) return { ok: false, ...walk.refused };
  // Functions are hoisted, so they are put on the global at the very start, before the first line.
  const names = walk.functions.map((name) => `globalThis.${name} = ${name};`).join(" ");
  if (names.length > 0) {
    walk.edits.push({ at: WRAPPER_START.length, remove: 0, insert: `${names} ` });
  }
  const rewritten = applyEdits(wrapped, walk.edits);
  return { ok: true, code: rewritten.slice(WRAPPER_START.length, rewritten.length - 2) };
}
