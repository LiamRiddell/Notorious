/**
 * @module
 * Which lines of a note Solve truly calculates (#3938). Solve Engine reads a good deal of prose
 * as if it were a sum: it lifts a quoted sentence out as a string, a number or a quantity out of
 * words it does not know (a MAC address is 13.59), and a bare number as itself. None of that is
 * a calculation, so a line counts only when the engine's parts cover all of it and what it reads
 * is more than one number or one quoted string said back. Every other line is left with no
 * result, so the card, the canvas, the pictures, the exports, the collapsed summary and the Total
 * all see it as text.
 *
 * ```mermaid
 * flowchart LR
 *   LINE["A line with a result"] --> PARTS["The engine's parts of it"]
 *   PARTS --> COVER{"Parts cover the whole line,\nno unknown name?"}
 *   COVER -->|"no"| TEXT["Text: no result"]
 *   COVER -->|"yes"| SAID{"More than one number or\nstring said back?"}
 *   SAID -->|"no"| TEXT
 *   SAID -->|"yes"| SUM["A calculation: its result stays"]
 * ```
 */
import type { ExpressionEngine } from "solve-engine";
import { LanguageService } from "solve-engine/language";

/**
 * A token as the engine's lexer gives it.
 */
interface LexedToken {
  readonly type: unknown;
  readonly value: unknown;
}

/**
 * The token types that make the word before them a name the line defines.
 */
const ASSIGNS: ReadonlySet<unknown> = new Set(["EQUALS", "PLUS_EQUALS", "MINUS_EQUALS"]);

/**
 * The name a line defines, from its tokens: `name = ...`, `name += ...` and `name -= ...` define
 * a name, `name(x, y) = ...` a function; any other line defines none.
 */
export function definedName(tokens: readonly LexedToken[]): string | null {
  const [first, second] = tokens;
  if (first?.type !== "IDENT" || typeof first.value !== "string") return null;
  if (ASSIGNS.has(second?.type)) return first.value;
  if (second?.type !== "LPAREN") return null;
  // A function: the brackets close, and `=` follows them.
  const closes = tokens.findIndex((token) => token.type === "RPAREN");
  return closes > 1 && tokens[closes + 1]?.type === "EQUALS" ? first.value : null;
}

/**
 * One part of a line as the engine's language service reads it.
 */
export interface LinePart {
  readonly from: number;
  readonly to: number;
  readonly category: string;
}

/**
 * The longest line judged; a longer one is prose to the note, as the editor asks about none.
 */
export const MAX_JUDGED_LINE = 2_000;

/**
 * What may stand before a line's first part: a list marker and a label (`Total:`), the label
 * having one colon.
 */
const BEFORE_PARTS = /^\s*(?:[-*+]\s+|\d{1,9}[.)]\s+)?(?:[^:\n]+:\s*)?$/;

/**
 * A line that is one word.
 */
const LONE_WORD = /^\s*[\p{L}_][\p{L}\p{N}_]*\s*$/u;

/**
 * What may follow the last part: spaces and a `//` comment.
 */
const TRAILING = /^\s*(?:\/\/.*)?$/;

/**
 * The parts that are a literal said back when they are the line's only part.
 */
const LITERAL = /^(?:number|string|colou?r)$/;

/**
 * Whether the parts leave anything of the line unread: text between them, or after the last, that
 * is not a space.
 */
function leavesText(line: string, parts: readonly LinePart[]): boolean {
  let end = parts[0]?.from ?? 0;
  for (const part of parts) {
    if (line.slice(end, part.from).trim() !== "") return true;
    end = part.to;
  }
  return !TRAILING.test(line.slice(end));
}

/**
 * Whether `line`, which has a result, is a calculation: `parts` are the engine's parts of it.
 * Its parts must reach from after a list marker and a label to the end of the line, apart from a
 * trailing `//` comment, and be more than one literal said back.
 */
export function isCalculation(line: string, parts: readonly LinePart[]): boolean {
  const first = parts[0];
  if (first === undefined) return false;
  if (!BEFORE_PARTS.test(line.slice(0, first.from)) || leavesText(line, parts)) return false;
  // One literal alone is the line said back, except a number after a label (`rent: 800`).
  if (parts.length === 1 && LITERAL.test(first.category)) {
    return first.category === "number" && line.slice(0, first.from).includes(":");
  }
  return true;
}

/**
 * A line the engine reads, as far as this module needs it.
 */
interface ReadLine {
  readonly lineNumber: number;
  readonly result: unknown;
}

/**
 * The language service of each engine, made on first use, which reads the parts of a line.
 */
const SERVICES = new WeakMap<ExpressionEngine, LanguageService>();

/**
 * How many lines' parts the language service keeps, as `noteLanguage.ts` does.
 */
const SLOTS = 4_096;

/**
 * The engine's language service for reading the parts of lines.
 */
function serviceOf(engine: ExpressionEngine): LanguageService {
  let service = SERVICES.get(engine);
  if (service === undefined) {
    service = new LanguageService(engine);
    SERVICES.set(engine, service);
  }
  return service;
}

/**
 * `parsed` with the result taken off every line that is no calculation, `read` being the text
 * the engine read it from: a line with no result stays as it is, and a line that is a
 * calculation keeps its result.
 */
export function withoutProse<Line extends ReadLine>(
  engine: ExpressionEngine,
  read: string,
  parsed: readonly Line[],
): Line[] {
  const service = serviceOf(engine);
  const lines = read.split(/\r?\n/);
  return parsed.map((line) => {
    if (line.result === null) return line;
    const index = line.lineNumber - 1;
    const text = lines[index] ?? "";
    if (text.length > MAX_JUDGED_LINE) return { ...line, result: null };
    // A lone word with a result is a name the note defines or a constant of Solve's.
    if (LONE_WORD.test(text)) return line;
    const parts = service.getSemanticTokens(text, (index % SLOTS) + 1);
    return isCalculation(text, parts) ? line : { ...line, result: null };
  });
}
