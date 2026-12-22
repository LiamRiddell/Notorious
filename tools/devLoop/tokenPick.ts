/**
 * @module
 * Writes a picked canvas variation into the token source without an agent turn. A variation of a block
 * drawn on the canvas is only token values (rules on `&` that set a custom property to another kit
 * token), so the whole edit is mechanical: the token's entry in `tokens.json` and each line of `tokens.css` that sets it take the
 * other token's value (the literal, for each theme). The loop runs
 * `deno task tokens:sync` and the other light gates after it, as for any edit, and a pick this cannot
 * write (any other shape of variation, an entry it cannot read, an alias that would loop) is left to
 * the agent, which is told the same thing in the pick prompt.
 */
import { isAbsolute, relative, resolve } from "@std/path";
import { loggedFallback } from "@notorious/validation/errorReports";
import type { StoredRound } from "../devFeedback/variations.ts";

/**
 * The token source and its compiled file, relative to the repository root.
 */
export const TOKEN_FILES = {
  source: "packages/ui/tokens/tokens.json",
  compiled: "packages/ui/tokens/tokens.css",
} as const;

/**
 * What a direct write did: the files it changed (relative to the root) and a plain account of it.
 */
export interface TokenPickResult {
  readonly files: readonly string[];
  readonly answer: string;
}

const TOKEN_NAME = /^--[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TOKEN_REFERENCE = /^var\((--[a-z0-9]+(?:-[a-z0-9]+)*)\)$/;
const ALIAS_HOPS = 12;

/**
 * One change a pick makes: `token` is set to `other`, both names with their leading dashes.
 */
interface Aliasing {
  readonly token: string;
  readonly other: string;
}

/**
 * Reads the aliasings of a variation, or null when it is any other shape: a selector other than
 * `&`, a props change, a value that is not one `var(--token)`, or a name that is not a plain token.
 */
export function aliasingsOf(
  picked: StoredRound["variations"][number],
): Aliasing[] | null {
  if (picked.props.length > 0 || picked.rules.length === 0) return null;
  const found = new Map<string, string>();
  for (const rule of picked.rules) {
    if (rule.selector.trim() !== "&") return null;
    for (const { property, value } of rule.declarations) {
      const other = TOKEN_REFERENCE.exec(value.trim())?.[1];
      if (!TOKEN_NAME.test(property) || other === undefined || other === property) return null;
      found.set(property, other);
    }
  }
  return found.size === 0 ? null : [...found].map(([token, other]) => ({ token, other }));
}

/**
 * What a token holds: one value, or a value for each theme.
 */
type TokenValue = string | { readonly light: string; readonly dark: string };

/**
 * The line index of the entry named `bare` in the token source (the line holding its name), or -1
 * when it is missing or named twice.
 */
function entryLine(lines: readonly string[], bare: string): number {
  const wanted = `"name": "${bare}",`;
  const at = lines.flatMap((line, index) => line.trim() === wanted ? [index] : []);
  return at.length === 1 ? at[0] ?? -1 : -1;
}

/**
 * The value of token `bare` with aliases followed to the literal, or null when the token is missing,
 * its value is not a string or a light and dark pair of strings, or its aliases do not end.
 */
function valueOf(tokens: ReadonlyMap<string, unknown>, bare: string): TokenValue | null {
  let value: unknown = tokens.get(bare);
  for (let hop = 0; hop < ALIAS_HOPS; hop++) {
    if (typeof value === "string") {
      const alias = /^\{([a-z0-9-]+)\}$/.exec(value)?.[1];
      if (alias === undefined) return value;
      value = tokens.get(alias);
    } else if (typeof value === "object" && value !== null) {
      const light = Reflect.get(value, "light");
      const dark = Reflect.get(value, "dark");
      return typeof light === "string" && typeof dark === "string" ? { light, dark } : null;
    } else {
      return null;
    }
  }
  return null;
}

/**
 * Every token's raw value by name, read from the source's JSON: any object that has a `name` and a
 * `value`, at any depth (the file groups its tokens by kind), to a depth the file never reaches.
 */
function rawValues(json: string): Map<string, unknown> {
  const found = new Map<string, unknown>();
  const visit = (node: unknown, depth: number): void => {
    if (typeof node !== "object" || node === null || depth > 8) return;
    const name: unknown = Reflect.get(node, "name");
    if (typeof name === "string" && Reflect.has(node, "value")) {
      found.set(name, Reflect.get(node, "value"));
      return;
    }
    for (const child of Object.values(node)) visit(child, depth + 1);
  };
  visit(JSON.parse(json), 0);
  return found;
}

/**
 * Rewrites the value of entry `bare` to `next`, keeping the shape the entry has (one value, or a
 * light and dark pair), or answers false when the entry is not of the shape the writer knows or the
 * new value has no value for a pair the entry needs. The source says the value the file holds, not an
 * alias, because an alias is only allowed for some kinds of token and the sync refuses the rest.
 */
function writeEntry(lines: string[], bare: string, next: TokenValue): boolean {
  const name = entryLine(lines, bare);
  if (name < 0) return false;
  const first = name + 1;
  const head = (lines[first] ?? "").trim();
  const paired = head === '"value": {';
  let last = first;
  if (paired) last = lines.findIndex((line, index) => index > first && line.trim() === "},");
  else if (!/^"value": ".*",$/.test(head)) return false;
  if (last < 0 || !(lines[last + 1] ?? "").trim().startsWith('"usage":')) return false;
  if (!paired && typeof next !== "string") return false;
  const indent = /^\s*/.exec(lines[first] ?? "")?.[0] ?? "";
  const light = typeof next === "string" ? next : next.light;
  const dark = typeof next === "string" ? next : next.dark;
  const written = paired
    ? [
      `${indent}"value": {`,
      `${indent}  "light": ${JSON.stringify(light)},`,
      `${indent}  "dark": ${JSON.stringify(dark)}`,
      `${indent}},`,
    ]
    : [`${indent}"value": ${JSON.stringify(light)},`];
  lines.splice(first, last - first + 1, ...written);
  return true;
}

/**
 * Rewrites every line of the compiled file that sets `token`, a line in a dark block with the dark
 * value and any other with the light one, and answers how many it changed.
 */
function writeCss(lines: string[], token: string, next: TokenValue): number {
  let changed = 0;
  let dark = false;
  for (const [index, line] of lines.entries()) {
    if (/^\S.*\{\s*$/.test(line)) dark = /^\[data-theme="dark"\]/.test(line);
    const match = /^(\s*)(--[a-z0-9-]+):\s*[^;]+;\s*$/.exec(line);
    if (match?.[2] !== token) continue;
    const value = typeof next === "string" ? next : dark ? next.dark : next.light;
    lines[index] = `${match[1]}${token}: ${value};`;
    changed++;
  }
  return changed;
}

/**
 * Reads a file inside the repository, answering its text, or null when it is missing or outside.
 */
async function readInside(root: string, file: string): Promise<string | null> {
  const from = relative(resolve(root), resolve(root, file));
  if (from.startsWith("..") || isAbsolute(from)) return null;
  return await Deno.readTextFile(resolve(root, file)).catch((error: unknown) =>
    loggedFallback(error, null, "process", Deno.errors.NotFound)
  );
}

/**
 * Writes the picked variation into the token source and its compiled file, or answers null and
 * writes nothing when it cannot be done exactly (the agent then does it). Both files are read and
 * rewritten whole, in their own line ending, and only after every change has been made in memory.
 */
export async function writeTokenPick(
  root: string,
  picked: StoredRound["variations"][number],
): Promise<TokenPickResult | null> {
  const aliasings = aliasingsOf(picked);
  const json = await readInside(root, TOKEN_FILES.source);
  const css = await readInside(root, TOKEN_FILES.compiled);
  if (aliasings === null || json === null || css === null) return null;
  // Every change is made on the lines in memory first, and the files are written only if all of them
  // were made, so a pick that cannot be exact leaves both files as they were.
  const jsonEnd = json.includes("\r\n") ? "\r\n" : "\n";
  const cssEnd = css.includes("\r\n") ? "\r\n" : "\n";
  const jsonLines = json.split(jsonEnd);
  const cssLines = css.split(cssEnd);
  // A source that is not JSON is left to the agent, and the failure is logged.
  const values = (() => {
    try {
      return rawValues(json);
    } catch (error) {
      return loggedFallback(error, null, "process", SyntaxError);
    }
  })();
  if (values === null) return null;
  for (const { token, other } of aliasings) {
    const value = valueOf(values, other.slice(2));
    if (value === null || !writeEntry(jsonLines, token.slice(2), value)) return null;
    if (writeCss(cssLines, token, value) === 0) return null;
  }
  await Deno.writeTextFile(resolve(root, TOKEN_FILES.source), jsonLines.join(jsonEnd));
  await Deno.writeTextFile(resolve(root, TOKEN_FILES.compiled), cssLines.join(cssEnd));
  const said = aliasings.map(({ token, other }) => `${token} now takes the value of ${other}`).join(
    ", ",
  );
  return {
    files: [TOKEN_FILES.source, TOKEN_FILES.compiled],
    answer:
      `I wrote the picked look into the kit's tokens, in tokens.json and tokens.css: ${said}.`,
  };
}
