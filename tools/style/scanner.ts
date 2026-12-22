/**
 * @module
 *
 * A small TypeScript scanner for the style rules. It does not parse TypeScript; it walks the
 * source once, character by character, and separates three things on every line:
 *
 * - the code, with the contents of strings, template literals and regular expressions blanked
 *   out, so braces and names inside them are never mistaken for code;
 * - the comments, so prose rules (dashes, filler words) read only what people wrote;
 * - nothing else: blank characters keep every column where it was.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> code
 *   code --> lineComment: //
 *   code --> blockComment: /*
 *   code --> text: quote or backtick
 *   code --> pattern: / where a value may start
 *   text --> code: closing quote
 *   text --> code: ${ (template, until its })
 *   lineComment --> code: end of line
 *   blockComment --> code: end of comment
 *   pattern --> code: closing /
 * ```
 */

/**
 * One line of a scanned file.
 */
export interface ScannedLine {
  /**
   * The line's code, with string, template and pattern contents blanked to spaces.
   */
  readonly code: string;
  /**
   * The text of any comment on the line, without its `//`, `/*` or `*` markers.
   */
  readonly comment: string;
}

/**
 * The characters after which a `/` starts a regular expression rather than a division.
 */
const PATTERN_FOLLOWS = new Set([
  "",
  "(",
  ",",
  "=",
  ":",
  "[",
  "!",
  "&",
  "|",
  "?",
  "{",
  "}",
  ";",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "~",
  "^",
]);

/**
 * The words after which a `/` starts a regular expression rather than a division.
 */
const PATTERN_FOLLOWS_WORDS =
  /(?:^|[^\w$])(return|typeof|case|of|in|yield|await|void|delete|throw|else)$/;

/**
 * Scans a TypeScript source into lines of code and comment.
 */
export function scanTypeScript(source: string): ScannedLine[] {
  const scanner = new Scanner(source);
  scanner.run();
  return scanner.lines();
}

/**
 * Scans a TypeScript source into lines of code, with the text of strings and templates kept and
 * only the comments and regular expressions blanked: for the rules that read what a string says
 * (a duration, a color, a class name) and must never read a comment.
 */
export function scanTypeScriptKeepingText(source: string): ScannedLine[] {
  const scanner = new Scanner(source, true);
  scanner.run();
  return scanner.lines();
}

/**
 * The scanner's state while it walks one source.
 */
class Scanner {
  readonly #source: string;
  readonly #keepText: boolean;
  #code = "";
  #comment = "";
  readonly #codeLines: string[] = [];
  readonly #commentLines: string[] = [];
  /**
   * For each template literal being read, how many `{` are open in its current `${}`.
   */
  readonly #templates: number[] = [];

  constructor(source: string, keepText = false) {
    this.#source = source.replace(/\r\n?/g, "\n");
    this.#keepText = keepText;
  }

  /**
   * Walks the whole source.
   */
  run(): void {
    let at = 0;
    while (at < this.#source.length) at = this.#step(at);
    this.#endLine();
  }

  /**
   * The scanned lines.
   */
  lines(): ScannedLine[] {
    return this.#codeLines.map((code, index) => ({
      code,
      comment: this.#commentLines[index] ?? "",
    }));
  }

  #endLine(): void {
    this.#codeLines.push(this.#code);
    this.#commentLines.push(this.#comment.trim());
    this.#code = "";
    this.#comment = "";
  }

  /**
   * Adds characters to the line's code, starting a new line at each line break.
   */
  #emit(text: string, blank: boolean): void {
    for (const character of text) {
      if (character === "\n") this.#endLine();
      else this.#code += blank ? " " : character;
    }
  }

  /**
   * Reads one token starting at `at` and answers where the next one starts.
   */
  #step(at: number): number {
    const source = this.#source;
    const character = source.charAt(at);
    const next = source[at + 1];
    if (character === "/" && next === "/") return this.#lineComment(at);
    if (character === "/" && next === "*") return this.#blockComment(at);
    if (character === '"' || character === "'") return this.#quoted(at, character);
    if (character === "`") return this.#template(at + 1, "`");
    if (character === "/" && this.#patternMayStart()) return this.#pattern(at);
    if (character === "}" && this.#templates.length > 0) {
      const open = this.#templates.length - 1;
      if (this.#templates[open] === 0) {
        // The end of a `${}` inside a template: the template's text continues.
        this.#templates.pop();
        return this.#template(at + 1, "}");
      }
      this.#templates[open] = (this.#templates[open] ?? 0) - 1;
    }
    if (character === "{" && this.#templates.length > 0) {
      const open = this.#templates.length - 1;
      this.#templates[open] = (this.#templates[open] ?? 0) + 1;
    }
    this.#emit(character, false);
    return at + 1;
  }

  /**
   * True when a `/` here would start a regular expression: after an operator, an opening
   * bracket or a keyword, never after a name, a number or a closing bracket.
   */
  #patternMayStart(): boolean {
    const before = this.#code.trimEnd();
    const last = before.slice(-1);
    return PATTERN_FOLLOWS.has(last) || PATTERN_FOLLOWS_WORDS.test(before);
  }

  #lineComment(at: number): number {
    const end = this.#source.indexOf("\n", at);
    const stop = end === -1 ? this.#source.length : end;
    this.#comment += " " + this.#source.slice(at + 2, stop);
    this.#code += " ".repeat(stop - at);
    return stop;
  }

  #blockComment(at: number): number {
    const end = this.#source.indexOf("*/", at + 2);
    const stop = end === -1 ? this.#source.length : end + 2;
    const text = this.#source.slice(at, stop);
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      if (index > 0) this.#endLine();
      this.#comment += " " + line.replace(/^\s*\/?\*+\/?|\*+\/\s*$/g, "").trim();
      this.#code += " ".repeat(line.length);
    });
    return stop;
  }

  #quoted(at: number, quote: string): number {
    let end = at + 1;
    while (end < this.#source.length) {
      const character = this.#source[end];
      if (character === "\\") end += 2;
      else if (character === quote || character === "\n") break;
      else end++;
    }
    this.#emit(quote, false);
    this.#emit(this.#source.slice(at + 1, end), !this.#keepText);
    if (this.#source[end] === quote) this.#emit(quote, false);
    return Math.min(this.#source.length, end + 1);
  }

  /**
   * Reads template text from `at` up to its closing backtick or the next `${`.
   */
  #template(at: number, opener: string): number {
    this.#emit(opener, false);
    let end = at;
    while (end < this.#source.length) {
      const character = this.#source[end];
      if (character === "\\") end += 2;
      else if (character === "`") break;
      else if (character === "$" && this.#source[end + 1] === "{") break;
      else end++;
    }
    this.#emit(this.#source.slice(at, end), !this.#keepText);
    if (this.#source[end] === "`") {
      this.#emit("`", false);
      return end + 1;
    }
    if (end < this.#source.length) {
      // `${`: code until the matching `}`.
      this.#templates.push(0);
      this.#emit("${", false);
      return end + 2;
    }
    return end;
  }

  #pattern(at: number): number {
    let end = at + 1;
    let inClass = false;
    while (end < this.#source.length) {
      const character = this.#source[end];
      if (character === "\\") end += 2;
      else if (character === "\n") break;
      else if (character === "/" && !inClass) break;
      else {
        // A `/` inside a character class such as [/] does not end the pattern.
        if (character === "[") inClass = true;
        if (character === "]") inClass = false;
        end++;
      }
    }
    this.#emit("/", false);
    this.#emit(this.#source.slice(at + 1, end), true);
    if (this.#source[end] === "/") this.#emit("/", false);
    return Math.min(this.#source.length, end + 1);
  }
}
