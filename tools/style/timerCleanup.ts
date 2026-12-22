/**
 * @module
 *
 * The `timer-cleanup` rule of docs/style-guide.md (#3148, pitfall P26): a timer started in a
 * component's effect is cleared when the effect ends, and an animation or transition end handler
 * checks that the state it ends is still the one that started. Without the clear, an exit timer
 * fires after the surface unmounted or reopened (#3098: S1 an exit that finishes after a reopen,
 * S4 exit timers left on unmount).
 *
 * The rule reads the text of a TypeScript file with comments blanked, because the scanner cannot
 * tell JSX text from code. It finds each `useEffect` and `useLayoutEffect` callback, and in it each
 * `setTimeout`, `setInterval` and `requestAnimationFrame`. The callback must return, at its own
 * level, a cleanup that calls the matching clear (`clearTimeout`, `clearInterval`,
 * `cancelAnimationFrame`) on every path: a clear in a branch of the cleanup, or a cleanup returned
 * from a branch of the effect, does not count. A handler named by a variable is not read.
 */
import type { Violation } from "./rules.ts";

/**
 * The pattern that holds, printed with every finding.
 */
const HOLDING_PATTERN =
  "useEffect(() => { const id = setTimeout(...); return () => clearTimeout(id); }, [...])";

/**
 * Each timer start and the clear that ends it.
 */
const CLEARS: Readonly<Record<string, string>> = Object.freeze({
  setTimeout: "clearTimeout",
  setInterval: "clearInterval",
  requestAnimationFrame: "cancelAnimationFrame",
});

/**
 * The folders whose sources are chrome: the app's screens, the UI package and the plugins.
 */
const CHROME_SOURCE = /^packages\/(?:app\/src|ui\/src|plugin-[a-z][a-z0-9-]*\/src)\//;

/**
 * The folders whose test files the rule skips: a test may leave a timer on purpose.
 */
const TEST_FILE = /(?:\.test\.tsx?|\.stories\.tsx?)$/;

/**
 * Whether the rule reads `path`: a TypeScript file with or without JSX in the chrome, not a test
 * or a story.
 */
export function timerCleanupIsChecked(path: string): boolean {
  return typeof path === "string" && CHROME_SOURCE.test(path) && /\.tsx?$/.test(path) &&
    !TEST_FILE.test(path);
}

/**
 * `text` with every comment replaced by spaces, newlines kept, so offsets and lines still match.
 * Strings are passed over whole so a comment mark inside one is left alone.
 */
export function blankComments(text: string, blankStrings = false): string {
  // Walk once, copying code and strings, blanking each comment to spaces of its own length.
  let out = "";
  let index = 0;
  while (index < text.length) {
    const character = text[index] ?? "";
    const next = text[index + 1] ?? "";
    if (character === "/" && next === "/") {
      const end = text.indexOf("\n", index);
      const stop = end === -1 ? text.length : end;
      out += " ".repeat(stop - index);
      index = stop;
    } else if (character === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(index, stop).replace(/[^\n]/g, " ");
      index = stop;
    } else if (character === '"' || character === "'" || character === "`") {
      const stop = endOfString(text, index);
      const kept = text.slice(index, stop);
      out += blankStrings ? kept.replace(/[^\n]/g, " ") : kept;
      index = stop;
    } else {
      out += character;
      index += 1;
    }
  }
  return out;
}

/**
 * The index just past the string that starts at `start`, or the end of the text when it never
 * closes. A backslash skips the next character.
 */
function endOfString(text: string, start: number): number {
  const quote = text[start];
  let index = start + 1;
  while (index < text.length) {
    const character = text[index];
    if (character === "\\") index += 2;
    else if (character === quote) return index + 1;
    else if (character === "\n" && quote !== "`") return index;
    else index += 1;
  }
  return text.length;
}

/**
 * The index of the bracket that closes the one at `open`, or -1 when it never closes. Strings are
 * passed over whole.
 */
export function closeOf(text: string, open: number): number {
  const pairs: Readonly<Record<string, string>> = { "(": ")", "{": "}", "[": "]" };
  const stack: string[] = [];
  let index = open;
  while (index < text.length) {
    const character = text[index] ?? "";
    if (character === '"' || character === "'" || character === "`") {
      index = endOfString(text, index);
      continue;
    }
    const closer = Object.hasOwn(pairs, character) ? pairs[character] : undefined;
    if (closer !== undefined) stack.push(closer);
    else if (character === ")" || character === "}" || character === "]") {
      if (stack.pop() !== character) return -1;
      if (stack.length === 0) return index;
    }
    index += 1;
  }
  return -1;
}

/**
 * The line, counted from 1, of an offset.
 */
function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) if (text[index] === "\n") line += 1;
  return line;
}

/**
 * The depth of `offset` inside `body`, which starts just after an opening brace: how many brackets
 * are open there.
 */
function depthAt(body: string, offset: number): number {
  let depth = 0;
  let index = 0;
  while (index < offset) {
    const character = body[index] ?? "";
    if (character === '"' || character === "'" || character === "`") {
      index = endOfString(body, index);
      continue;
    }
    if (character === "(" || character === "{" || character === "[") depth += 1;
    if (character === ")" || character === "}" || character === "]") depth -= 1;
    index += 1;
  }
  return depth;
}

/**
 * The block body of the callback that starts at the first argument after `open`, as its offsets
 * (just after `{` and at `}`), or null for an expression body or a callback that is not inline.
 */
function callbackBlock(text: string, open: number): { start: number; end: number } | null {
  const arrow = /^\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{/.exec(
    text.slice(open + 1, open + 400),
  );
  const named = /^\s*(?:async\s*)?function\b[^{]*\{/.exec(text.slice(open + 1, open + 400));
  const found = arrow ?? named;
  if (found === null) return null;
  const brace = open + 1 + found[0].length - 1;
  const end = closeOf(text, brace);
  return end === -1 ? null : { start: brace + 1, end };
}

/**
 * A top level `return` of an effect body: where its value starts and ends, at depth zero.
 */
function topLevelReturns(body: string): Array<{ value: string; depth: number; at: number }> {
  const found: Array<{ value: string; depth: number; at: number }> = [];
  for (const match of body.matchAll(/\breturn\b/g)) {
    const start = match.index + match[0].length;
    const depth = depthAt(body, match.index);
    found.push({ value: statementFrom(body, start), depth, at: start });
  }
  return found;
}

/**
 * The text of the statement that starts at `start`: to the `;` or newline at depth zero after
 * brackets close.
 */
function statementFrom(body: string, start: number): string {
  let depth = 0;
  let index = start;
  while (index < body.length) {
    const character = body[index] ?? "";
    if (character === '"' || character === "'" || character === "`") {
      index = endOfString(body, index);
      continue;
    }
    if (character === "(" || character === "{" || character === "[") depth += 1;
    if (character === ")" || character === "}" || character === "]") depth -= 1;
    if (depth < 0) break;
    if (depth === 0 && (character === ";" || (character === "\n" && index > start + 1))) {
      if (character === ";" || !/(=>|[({,])\s*$/.test(body.slice(start, index))) break;
    }
    index += 1;
  }
  return body.slice(start, index);
}

/**
 * Whether the clear at `at` in the cleanup `value` only runs on some paths: it stands in an `if`
 * or `else` block, behind `&&`, `||` or `?`, or after an `if (...)` with no block.
 */
function clearIsConditional(value: string, at: number): boolean {
  const before = value.slice(0, at);
  const statement = before.slice(Math.max(before.lastIndexOf(";"), before.lastIndexOf("{")) + 1);
  if (/(?:&&|\|\||\?)\s*(?:[\w$.]+\.)?$/.test(statement) || /\bif\s*\(.*\)\s*$/.test(statement)) {
    return true;
  }
  let depth = 0;
  for (let index = at - 1; index >= 0; index -= 1) {
    const character = value[index];
    if (character === "}") depth += 1;
    if (character !== "{") continue;
    if (depth > 0) {
      depth -= 1;
      continue;
    }
    const header = value.slice(Math.max(0, index - 80), index);
    if (/\b(?:if\s*\([^]*\)|else(?:\s+if\s*\([^]*\))?|catch\s*\([^]*\)|catch)\s*$/.test(header)) {
      return true;
    }
  }
  return false;
}

/**
 * Why an effect body does not clear a timer of `starter`, as a sentence, or null when it does.
 */
function missingClear(body: string, starter: string): string | null {
  const clear = CLEARS[starter] ?? "";
  const returns = topLevelReturns(body);
  const inBranch = returns.filter((entry) => entry.depth > 0 && entry.value.includes(clear));
  const own = returns.filter((entry) => entry.depth === 0);
  const named = own.find((entry) => /^\s*[A-Za-z_$][\w$.]*\s*$/.test(entry.value));
  if (named !== undefined) return null;
  const cleanup = own.find((entry) => /=>|function/.test(entry.value));
  if (cleanup === undefined) {
    return inBranch.length > 0
      ? `${starter} is cleared only in a branch: the effect returns its cleanup from an if or a callback`
      : `${starter} is started in an effect that returns no cleanup`;
  }
  const calls = [...cleanup.value.matchAll(new RegExp(String.raw`\b${clear}\s*\(`, "g"))];
  if (calls.length === 0) return `${starter} is not cleared: the cleanup never calls ${clear}`;
  const always = calls.some((call) => !clearIsConditional(cleanup.value, call.index));
  return always ? null : `${starter} is cleared only in a branch of the cleanup`;
}

/**
 * `body` with the cleanups it returns at its own level blanked, so a timer a cleanup starts (a
 * one-shot after the unmount) is not read as one the effect leaves running.
 */
function withoutCleanups(body: string): string {
  let masked = body;
  for (const entry of topLevelReturns(body)) {
    if (entry.depth !== 0 || !/=>|function/.test(entry.value)) continue;
    masked = masked.slice(0, entry.at) + entry.value.replace(/[^\n]/g, " ") +
      masked.slice(entry.at + entry.value.length);
  }
  return masked;
}

/**
 * Whether the block the timer at `offset` stands in also returns a clear: a branch that starts a
 * timer and returns its own cleanup.
 */
function clearedInOwnBlock(body: string, offset: number, clear: string): boolean {
  let depth = 0;
  let open = -1;
  for (let index = offset - 1; index >= 0 && open === -1; index -= 1) {
    if (body[index] === "}") depth += 1;
    if (body[index] !== "{") continue;
    if (depth === 0) open = index;
    else depth -= 1;
  }
  if (open === -1) return false;
  const close = closeOf(body, open);
  const block = body.slice(open, close === -1 ? body.length : close);
  return new RegExp(String.raw`\breturn\b[^;]*\b${clear}\s*\(`).test(block);
}

/**
 * The inline effect callbacks of a file, with each one's body text and where it starts.
 */
function effectBodies(text: string): Array<{ start: number; body: string }> {
  const found: Array<{ start: number; body: string }> = [];
  for (const effect of text.matchAll(/\buse(?:Layout)?Effect\s*\(/g)) {
    const block = callbackBlock(text, effect.index + effect[0].length - 1);
    if (block !== null) {
      found.push({ start: block.start, body: text.slice(block.start, block.end) });
    }
  }
  return found;
}

/**
 * The `timer-cleanup` findings for the timers in the effects of one file. A timer is also held
 * when another effect of the file returns the matching clear (a set of timers one cleanup walks).
 */
function checkEffects(path: string, source: string, text: string): Violation[] {
  const out: Violation[] = [];
  const effects = effectBodies(text);
  const cleared = (clear: string) =>
    effects.some((other) =>
      topLevelReturns(other.body).some((entry) =>
        entry.depth === 0 && entry.value.includes(`${clear}(`)
      )
    );
  for (const { start, body } of effects) {
    // Each kind of timer is read once per effect, at its first start.
    const searched = withoutCleanups(body);
    const starters = new Set<string>();
    for (
      const timer of searched.matchAll(/\b(setTimeout|setInterval|requestAnimationFrame)\s*\(/g)
    ) {
      const starter = timer[1] ?? "";
      const clear = CLEARS[starter] ?? "";
      if (starters.has(starter) || clearedInOwnBlock(searched, timer.index, clear)) continue;
      starters.add(starter);
      const why = missingClear(body, starter);
      if (why === null || (why.includes("no cleanup") && cleared(clear))) continue;
      const message = `${why}; the pattern that holds: ${HOLDING_PATTERN}`;
      out.push({ path, line: lineOf(source, start + timer.index), rule: "timer-cleanup", message });
    }
  }
  return out;
}

/**
 * A guard in a handler: a comparison, a condition or a read of what ended.
 */
const GUARD = /\bif\s*\(|===|!==|&&|\|\||\s\?\s|\bpropertyName\b|\banimationName\b|\bswitch\s*\(/;

/**
 * The `timer-cleanup` findings for the `transitionend` and `animationend` handlers of one file: an
 * inline handler with no guard ends its state whichever transition or animation ended, and
 * whichever state is current by then.
 */
function checkEndHandlers(path: string, source: string, text: string): Violation[] {
  const out: Violation[] = [];
  const attribute = /\bon(?:Transition|Animation)End\s*=\s*\{/g;
  const listener = /addEventListener\s*\(\s*["'](?:transition|animation)end["']\s*,/g;
  const starts = [
    ...[...text.matchAll(attribute)].map((match) => ({ at: match.index + match[0].length - 1 })),
    ...[...text.matchAll(listener)].map((match) => ({ at: match.index + match[0].length })),
  ];
  for (const start of starts) {
    const handler = handlerText(text, start.at);
    if (handler === null || /^\s*[A-Za-z_$][\w$.]*\s*$/.test(handler) || GUARD.test(handler)) {
      continue;
    }
    out.push({
      path,
      line: lineOf(source, start.at),
      rule: "timer-cleanup",
      message: "this end handler ends its state without checking it: compare event.propertyName " +
        "or event.animationName, event.target and the current state before it ends the exit",
    });
  }
  return out;
}

/**
 * The text of the handler whose expression starts at `at` (a `{` of a JSX attribute, or the start of
 * the second argument of a listener), or null when it never closes.
 */
function handlerText(text: string, at: number): string | null {
  if (text[at] === "{") {
    const end = closeOf(text, at);
    return end === -1 ? null : text.slice(at + 1, end);
  }
  let depth = 0;
  for (let index = at; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (character === "(" || character === "{" || character === "[") depth += 1;
    if (character === "}" || character === "]") depth -= 1;
    if (character === ")") {
      if (depth === 0) return text.slice(at, index);
      depth -= 1;
    }
    if (depth < 0) return null;
  }
  return null;
}

/**
 * Every place in `source` that starts a timer in an effect it never clears, or ends an exit with
 * no check of the state it ends.
 */
export function checkTimerCleanup(path: string, source: string): Violation[] {
  if (typeof source !== "string" || source.length > 2_000_000) return [];
  const text = blankComments(source);
  // Effects are read with strings blanked too, so code in a string is not an effect.
  const code = blankComments(source, true);
  return [...checkEffects(path, source, code), ...checkEndHandlers(path, source, text)];
}
