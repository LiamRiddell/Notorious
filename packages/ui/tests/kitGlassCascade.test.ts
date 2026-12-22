/**
 * @module
 * The cascade of a glass button's hover and press (#3687). The hover amendment out-ranks the kit's
 * own rules, so a pressed glass button must not match it, or the press fill would never show. A
 * small matcher for the selectors these rules use decides, for a button in each state, which of the
 * hover rule and the pressed rule match, and a specificity count shows why the exclusion is needed.
 */
import { assert, assertEquals } from "@std/assert";
import { GLASS_HOVER_CSS } from "../src/kitGlassHover.ts";
import { held, PRESSED_CSS } from "../src/kitPressed.ts";

/**
 * What a button is doing: the pointer over it, held, key held, disabled.
 */
interface State {
  readonly hover: boolean;
  readonly active: boolean;
  readonly keyPress: boolean;
  readonly disabled: boolean;
}

/**
 * Splits a selector list on its top level commas.
 */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0;
  for (let at = 0; at < text.length; at++) {
    const character = text[at];
    if (character === "(" || character === "[") depth++;
    else if (character === ")" || character === "]") depth--;
    else if (character === "," && depth === 0) {
      parts.push(text.slice(start, at).trim());
      start = at + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter((part) => part !== "");
}

/**
 * Whether the compound selector `compound` (no combinators besides a leading `:root `) matches a
 * glass `.nui-button` in `state`. Understands `.nui-button`, the variant attribute, `:hover`,
 * `:active`, `:disabled`, `[aria-disabled]`, `[data-key-press]`, `:is()` and `:not()`.
 */
function matches(compound: string, state: State): boolean {
  const bare = compound.replace(/^:root\s+/, "").trim();
  let rest = bare;
  // Read the selector from the left: a function, then a simple part, each one consumed as it holds.
  while (rest !== "") {
    const functional = /^:(is|not)\(/.exec(rest);
    if (functional !== null) {
      const open = functional[0].length;
      let depth = 1, at = open;
      while (depth > 0 && at < rest.length) {
        if (rest[at] === "(") depth++;
        else if (rest[at] === ")") depth--;
        at++;
      }
      const inner = splitTop(rest.slice(open, at - 1));
      const anyMatches = inner.some((part) => matches(part, state));
      if (functional[1] === "is" ? !anyMatches : anyMatches) return false;
      rest = rest.slice(at);
      continue;
    }
    const simple = /^(\.[a-z-]+|\[[^\]]+\]|:[a-z-]+)/.exec(rest);
    if (simple === null) throw new Error(`a selector this matcher does not read: ${rest}`);
    const token = simple[0];
    const holds = token === ".nui-button" ||
      token === '[data-variant="glass"]' ||
      (token === ":hover" && state.hover) ||
      (token === ":active" && state.active) ||
      (token === ":disabled" && state.disabled) ||
      (token === '[aria-disabled="true"]' && state.disabled) ||
      (token === '[data-key-press="true"]' && state.keyPress);
    if (!holds) return false;
    rest = rest.slice(token.length);
  }
  return true;
}

/**
 * The specificity of a compound selector as a number a, b, c packed: ids, classes and attributes
 * and pseudo-classes, then types. `:is()` and `:not()` count as their most specific argument.
 */
function specificity(compound: string): number {
  let total = 0;
  // Count the leading :root as one class, then each part read from the left adds its weight.
  let rest = compound.replace(/^:root\s+/, ":root ").trim();
  if (rest.startsWith(":root ")) {
    total += 1;
    rest = rest.slice(6);
  }
  while (rest !== "") {
    const functional = /^:(is|not)\(/.exec(rest);
    if (functional !== null) {
      const open = functional[0].length;
      let depth = 1, at = open;
      while (depth > 0 && at < rest.length) {
        if (rest[at] === "(") depth++;
        else if (rest[at] === ")") depth--;
        at++;
      }
      total += Math.max(...splitTop(rest.slice(open, at - 1)).map(specificity));
      rest = rest.slice(at);
      continue;
    }
    const simple = /^(\.[a-z-]+|\[[^\]]+\]|:[a-z-]+)/.exec(rest);
    if (simple === null) throw new Error(`a selector this counter does not read: ${rest}`);
    total += 1;
    rest = rest.slice(simple[0].length);
  }
  return total;
}

const hoverSelector = /^([^{]+)\{/.exec(GLASS_HOVER_CSS)?.[1]?.trim() ?? "";
const idle: State = { hover: false, active: false, keyPress: false, disabled: false };

/**
 * The kit's pressed selector for a glass button: the held form of the ghost, outline and glass
 * group.
 */
const pressedSelector = held(
  '.nui-button:is([data-variant="ghost"], [data-variant="outline"], [data-variant="glass"])',
);

Deno.test("the glass hover rule matches a hovered glass button only", () => {
  assert(hoverSelector !== "", "the rule has a selector");
  assert(matches(hoverSelector, { ...idle, hover: true }), "hovered");
  assert(!matches(hoverSelector, idle), "at rest");
  assert(!matches(hoverSelector, { ...idle, hover: true, disabled: true }), "disabled");
});

Deno.test("a pressed glass button takes the kit's pressed fill, not the hover's", () => {
  const pressed = { ...idle, hover: true, active: true };
  const keyHeld = { ...idle, hover: true, keyPress: true };
  for (const state of [pressed, keyHeld]) {
    assert(matches(pressedSelector, state), "the kit's pressed rule matches");
    assert(!matches(hoverSelector, state), "the hover rule leaves a held button alone");
  }
  assert(PRESSED_CSS.includes(pressedSelector.replace(/^:root /, ":root ")), "the sheet holds it");
});

Deno.test("why the exclusion is needed: the hover rule out-ranks the kit's pressed rule", () => {
  assert(specificity(hoverSelector) > specificity(pressedSelector));
  // Without the exclusion it would match a held button and win; with it the matcher says it does not.
  const withoutExclusion = hoverSelector.replace(/, :active, \[data-key-press="true"\]/, "");
  assertEquals(withoutExclusion === hoverSelector, false, "the exclusion is in the rule");
  assert(matches(withoutExclusion, { ...idle, hover: true, active: true }));
});
