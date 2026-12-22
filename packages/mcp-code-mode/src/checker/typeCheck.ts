/**
 * @module
 * The type check (ADR-0413): a script checked against the session's declarations before it runs,
 * with TypeScript 6's language service, the one module beside the stripper that imports
 * TypeScript. The ES2022 library and the declarations are parsed once and kept; each check
 * changes only the script, so a warm check of a 200-line script takes tens of milliseconds.
 *
 * Each error names the script's own line and says what was wrong. Where TypeScript names an
 * unknown field or method without a suggestion, the nearest known name is added ("did you mean
 * `title`?"), read from the type the script was writing to.
 */
import { cutText } from "../isolate/cutText.ts";
import ts from "typescript";
import { ES_LIBRARY, ROOT_LIBRARY } from "./generated/esLibrary.ts";
import { nearestName } from "./nearestName.ts";

/**
 * One error in a script: its line in the script, what was wrong, and TypeScript's code for it.
 */
export interface CheckError {
  readonly line: number;
  readonly message: string;
  readonly code: number;
}

/**
 * The most errors one check answers; the rest are counted.
 */
export const MAX_CHECK_ERRORS = 10;

/**
 * The longest error message sent back, in characters.
 */
export const MAX_MESSAGE = 500;

/**
 * The lines the wrapper adds before the script's first: one to make the file a module, one to
 * open the function that lets a script `await` and `return` at its top level.
 */
const WRAPPER_LINES = 2;

/**
 * TypeScript's codes for a field or method a type does not have, which get a suggestion.
 */
const UNKNOWN_NAME_CODES: ReadonlySet<number> = new Set([2339, 2353]);

/**
 * The options a script is checked with: strict, but an untyped parameter is not an error, since a
 * script is written quickly and its callbacks are typed by where they are passed.
 */
const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  lib: [ROOT_LIBRARY],
  strict: true,
  noImplicitAny: false,
  noEmit: true,
  types: [],
  skipLibCheck: true,
};

/**
 * The script as the checker reads it.
 */
function wrap(source: string): string {
  return `export {};\nasync function __script() {\n${source}\n}\n`;
}

/**
 * The deepest node of `file` that holds `position`.
 */
function nodeAt(file: ts.SourceFile, position: number): ts.Node {
  let found: ts.Node = file;
  const visit = (node: ts.Node): void => {
    if (position < node.getStart(file) || position >= node.getEnd()) return;
    found = node;
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(file, visit);
  return found;
}

/**
 * The names a type the script wrote to has, for the node an unknown-name error points at.
 */
function knownNames(checker: ts.TypeChecker, node: ts.Node): string[] {
  const parent = node.parent;
  if (parent !== undefined && ts.isPropertyAccessExpression(parent)) {
    return checker.getTypeAtLocation(parent.expression).getProperties().map((symbol) =>
      symbol.name
    );
  }
  const literal = parent?.parent;
  if (literal !== undefined && ts.isObjectLiteralExpression(literal)) {
    const type = checker.getContextualType(literal);
    return type === undefined ? [] : type.getProperties().map((symbol) => symbol.name);
  }
  return [];
}

/**
 * The checker: one language service over the library, the declarations and one script.
 */
export class ScriptChecker {
  readonly #files = new Map<string, { text: string; version: number }>();
  readonly #service: ts.LanguageService;

  /**
   * A checker with the library and no declarations yet.
   */
  constructor() {
    for (const [name, text] of Object.entries(ES_LIBRARY)) {
      this.#files.set(`/lib/${name}`, { text, version: 1 });
    }
    this.#files.set("/notorious.d.ts", { text: "", version: 1 });
    this.#files.set("/script.ts", { text: wrap(""), version: 1 });
    const files = this.#files;
    this.#service = ts.createLanguageService({
      getCompilationSettings: () => OPTIONS,
      getScriptFileNames: () => ["/notorious.d.ts", "/script.ts"],
      getScriptVersion: (name) => String(files.get(name)?.version ?? 0),
      getScriptSnapshot: (name) => {
        const file = files.get(name);
        return file === undefined ? undefined : ts.ScriptSnapshot.fromString(file.text);
      },
      getCurrentDirectory: () => "/",
      getDefaultLibFileName: () => `/lib/${ROOT_LIBRARY}`,
      fileExists: (name) => files.has(name),
      readFile: (name) => files.get(name)?.text,
    }, ts.createDocumentRegistry());
  }

  #set(name: string, text: string): void {
    const file = this.#files.get(name);
    if (file?.text === text) return;
    this.#files.set(name, { text, version: (file?.version ?? 0) + 1 });
  }

  /**
   * The script's errors against `declarations`, at most MAX_CHECK_ERRORS of them.
   */
  check(source: string, declarations: string): CheckError[] {
    this.#set("/notorious.d.ts", declarations);
    this.#set("/script.ts", wrap(source));
    const diagnostics = [
      ...this.#service.getSyntacticDiagnostics("/script.ts"),
      ...this.#service.getSemanticDiagnostics("/script.ts"),
    ];
    const lines = source.split("\n").length;
    return diagnostics.flatMap((diagnostic) => this.#error(diagnostic, lines))
      .slice(0, MAX_CHECK_ERRORS);
  }

  /**
   * One diagnostic as the agent reads it, with a suggestion added where TypeScript gave none.
   */
  #error(diagnostic: ts.Diagnostic, lines: number): CheckError[] {
    const file = diagnostic.file;
    const start = diagnostic.start;
    if (file === undefined || start === undefined) return [];
    const line = file.getLineAndCharacterOfPosition(start).line + 1 - WRAPPER_LINES;
    if (line < 1 || line > lines) return [];
    // A type quoted whole can run to thousands of characters; past 100 it is named, not quoted.
    let message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")
      .replaceAll(/ type '[^']{100,}'/g, " its type");
    if (UNKNOWN_NAME_CODES.has(diagnostic.code) && !/Did you mean/.test(message)) {
      const node = nodeAt(file, start);
      const checker = this.#service.getProgram()?.getTypeChecker();
      const near = checker === undefined || !ts.isIdentifier(node)
        ? undefined
        : nearestName(node.text, knownNames(checker, node));
      if (near !== undefined) message = `${message} Did you mean '${near}'?`;
    }
    // A name the script wrote can make a message as long as the script; it is cut to its start.
    // The cut falls before a pair of UTF-16 units that make one character, never inside it.
    return [{ line, message: cutText(message, MAX_MESSAGE), code: diagnostic.code }];
  }
}
