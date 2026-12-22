/**
 * @module
 * The `ts-blank-space` adapter of `TypeStripper` (ADR-0413): TypeScript text to JavaScript text
 * with every line kept. A construct that has no JavaScript of its own (an `enum`, a `namespace`
 * with values, a parameter property) is refused with its line, since blanking it would change
 * what the script does.
 */
import blank from "ts-blank-space";
import type { StripAnswer } from "../typeStripper.ts";

/**
 * The line of the first character at or after `position` that is not blank.
 */
export function lineAt(source: string, position: number): number {
  let at = Math.max(0, Math.min(position, source.length));
  while (at < source.length && /\s/.test(source.charAt(at))) at += 1;
  return source.slice(0, at).split("\n").length;
}

/**
 * The script as JavaScript, or why it cannot be.
 */
export function stripTypes(source: string): StripAnswer {
  let line: number | null = null;
  const code = blank(source, (node) => {
    // The nodes ts-blank-space hands back carry no parent, so the line is counted from the text:
    // the node's position, past the blank space and comments before it.
    line ??= lineAt(source, node.pos);
  });
  if (line === null) return { ok: true, code };
  return {
    ok: false,
    line,
    message: `line ${line} uses TypeScript that has no JavaScript of its own (an enum, a ` +
      "namespace or a parameter property); write it as plain objects and functions",
  };
}
