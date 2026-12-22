/**
 * @module
 * Reading a binding call's input (ADR-0413): JSON text from the isolate, its size and nesting
 * checked before it is parsed into objects, and parsed with `JSON.parse`, so a `__proto__` key is
 * a plain key and never a prototype. The command's schema reads it next, in the gateway.
 */

/**
 * Why a binding input was refused, in words for the agent.
 */
export type InputRefusal = { readonly ok: false; readonly message: string };

/**
 * Whether JSON text nests deeper than `depth`, counting only brackets outside strings.
 */
export function nestsDeeper(text: string, depth: number): boolean {
  let level = 0;
  let inString = false;
  let escaped = false;
  for (const character of text) {
    if (inString) {
      // Inside a string, a backslash escapes the next character and a quote ends it.
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{" || character === "[") level += 1;
    else if (character === "}" || character === "]") level -= 1;
    if (level > depth) return true;
  }
  return false;
}

/**
 * The input as a value, or why it was refused: too long, too deep, or not JSON.
 */
export function readBindingInput(
  text: string,
  maxCharacters: number,
  maxDepth: number,
): { readonly ok: true; readonly value: unknown } | InputRefusal {
  if (text.length > maxCharacters) {
    return { ok: false, message: `a call's input is at most ${maxCharacters} characters of JSON` };
  }
  if (nestsDeeper(text, maxDepth)) {
    return { ok: false, message: `a call's input nests at most ${maxDepth} deep` };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    // Only text that is not JSON throws, and it is refused.
    if (!(error instanceof SyntaxError)) throw error;
    return { ok: false, message: "a call's input is not JSON" };
  }
}
