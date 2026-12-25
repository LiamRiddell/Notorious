/**
 * @module
 *
 * The walk behind the `control-states` rule (#4181, ADR-0692): reads a sheet and answers every kit
 * class a person can act on, with the states the sheet draws for it, then the states each one
 * lacks. A class is interactive when a rule draws it hovered or held, or gives it the pointing hand,
 * so a part with no state rule at all is found too. Focus is not read here: the kit's ring comes
 * from markup, so the `Kit/States` stories judge it where it is drawn.
 */
import { ValidationError } from "@notorious/validation";
import type { OwedStates } from "./kitStatesOwed.ts";

/**
 * Whether the sheet draws a class hovered, and whether it draws it held.
 */
export interface DrawnStates {
  readonly hover: boolean;
  readonly pressed: boolean;
}

/**
 * One state a class lacks, or `stale` for a reason the sheet no longer needs.
 */
export interface MissingState {
  readonly className: string;
  readonly state: "hover" | "pressed" | "stale";
}

/**
 * What a rule says about one class it names.
 */
interface Finding extends DrawnStates {
  readonly className: string;
}

const HOVER = /:hover|\[data-hovered|\[data-highlighted/;
const HELD = /:active|\[data-key-press/;

/**
 * A kit class in a selector. A name ends where CSS ends it, so `.nui-tab` is not read in `.nui-tabs`.
 */
const KIT_CLASS = /\.(nui-[\w-]+)/;

/**
 * The parts of a sheet the walk stops at. A lone `/*` or quote is one that never closes, since a
 * whole comment or string is matched before it.
 */
const SHEET_MARKS = /\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\/\*|["'{};]/g;

/**
 * Refuses a sheet that cannot be read, naming where.
 */
function unreadable(offset: number, message: string): ValidationError {
  return new ValidationError({ path: "sheet", message: `${message} at offset ${offset}` });
}

/**
 * Splits `text` at every character of `marks` that stands outside brackets.
 */
function splitOutside(text: string, marks: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < text.length; at++) {
    const mark = text.charAt(at);
    if (mark === "(" || mark === "[") depth++;
    else if (mark === ")" || mark === "]") depth--;
    else if (depth === 0 && marks.includes(mark)) {
      parts.push(text.slice(start, at));
      start = at + 1;
    }
  }
  if (depth !== 0) {
    throw new ValidationError({ path: "selector", message: `an unclosed bracket in "${text}"` });
  }
  return [...parts, text.slice(start)].map((part) => part.trim()).filter((part) => part !== "");
}

/**
 * Takes every `:name(...)` of `names` out of one compound: what is left, and what each held.
 */
function takeOut(compound: string, names: RegExp): { rest: string; held: string[] } {
  const held: string[] = [];
  let rest = "";
  let at = 0;
  while (at < compound.length) {
    const opening = names.exec(compound.slice(at))?.[0];
    if (opening === undefined) {
      rest += compound.charAt(at++);
      continue;
    }
    // The bracket that closes it is the one that brings the depth back to nothing.
    const from = at + opening.length;
    let depth = 1;
    for (at = from; depth > 0; at++) {
      if (compound.charAt(at) === "(") depth++;
      if (compound.charAt(at) === ")") depth--;
    }
    held.push(compound.slice(from, at - 1));
  }
  return { rest, held };
}

/**
 * The kit classes one compound names, with the states it asks of them. What `:not` and `:has` hold
 * says nothing about the control itself. A class inside `:is` or `:where` is read on its own.
 */
function readCompound(compound: string): Finding[] {
  const plain = takeOut(compound, /^:(?:not|has)\(/).rest;
  const { rest, held } = takeOut(plain, /^:(?:is|where)\(/);
  const choices = held.flatMap((list) => splitOutside(list, ","));
  const className = KIT_CLASS.exec(rest)?.[1];
  if (className !== undefined) {
    return [{ className, hover: HOVER.test(plain), pressed: HELD.test(plain) }];
  }
  // The classes are the choices themselves: a state outside the brackets is asked of each.
  return choices.flatMap(readSubject).map((choice) => ({
    className: choice.className,
    hover: choice.hover || HOVER.test(rest),
    pressed: choice.pressed || HELD.test(rest),
  }));
}

/**
 * The classes a selector is about: those of the last compound that asks for a state, and otherwise
 * those of the last compound, which the rule draws.
 */
function readSubject(selector: string): Finding[] {
  const compounds = splitOutside(selector, " \n\r\t\f>+~").map(readCompound);
  const asked = compounds.filter((found) => found.some((one) => one.hover || one.pressed));
  return asked.at(-1) ?? compounds.at(-1) ?? [];
}

/**
 * Hands `rule` every rule of the sheet, those inside an at-rule too: its selector list and its own
 * declarations.
 */
function eachRule(css: string, rule: (head: string, declarations: readonly string[]) => void) {
  const open: { readonly head: string; readonly at: number; readonly own: string[] }[] = [];
  let text = "";
  let from = 0;
  for (const match of css.matchAll(SHEET_MARKS)) {
    const mark = match[0];
    if (mark === "/*") throw unreadable(match.index, "a comment that never closes");
    if (mark === '"' || mark === "'") throw unreadable(match.index, "a string that never closes");
    text += css.slice(from, match.index);
    from = match.index + mark.length;
    if (mark.length > 1) {
      // What a string says is never a selector, so only its place is kept.
      if (!mark.startsWith("/*")) text += '""';
      continue;
    }
    // A brace or a semicolon ends what was being read: a selector list, or one declaration.
    if (mark === "{") open.push({ head: text.trim(), at: match.index, own: [] });
    else open.at(-1)?.own.push(text.trim());
    text = "";
    if (mark === "}") {
      const closed = open.pop();
      if (closed === undefined) throw unreadable(match.index, "a brace that closes nothing");
      if (!closed.head.startsWith("@")) rule(closed.head, closed.own);
    }
  }
  const left = open.at(-1);
  if (left !== undefined) throw unreadable(left.at, "a brace that never closes");
}

/**
 * Every kit class of `css` a person can act on, by name, with the states the sheet draws for it.
 * Throws a `ValidationError` that names the place when the sheet cannot be read.
 */
export function interactiveClasses(css: string): ReadonlyMap<string, DrawnStates> {
  const found = new Map<string, DrawnStates>();
  eachRule(css, (head, declarations) => {
    const pointing = declarations.some((line) => /^cursor\s*:\s*pointer\b/.test(line));
    for (const one of splitOutside(head, ",").flatMap(readSubject)) {
      if (!pointing && !one.hover && !one.pressed) continue;
      const before = found.get(one.className);
      found.set(one.className, {
        hover: one.hover || before?.hover === true,
        pressed: one.pressed || before?.pressed === true,
      });
    }
  });
  return found;
}

/**
 * The states every interactive class of `css` lacks, less those `owed` gives a reason for, and the
 * reasons that no longer hold. A class answered by another is excused a state only while the other
 * draws that state, or is on the list for it with a reason of its own.
 */
export function missingStates(css: string, owed: OwedStates): MissingState[] {
  const found = interactiveClasses(css);
  const excused = (className: string, state: "hover" | "pressed"): boolean => {
    const reason = owed.get(className)?.press;
    if (reason?.kind !== "answered-by") return reason !== undefined;
    const other = found.get(reason.by);
    if (other === undefined) return false;
    const own = owed.get(reason.by)?.press;
    return other[state] || (own !== undefined && own.kind !== "answered-by");
  };
  // What the sheet lacks and nobody has explained.
  const missing: MissingState[] = [];
  for (const [className, drawn] of found) {
    for (const state of ["hover", "pressed"] as const) {
      if (!drawn[state] && !excused(className, state)) missing.push({ className, state });
    }
  }
  // What was explained once and no longer needs it, so the list can only shrink.
  for (const [className, { press }] of owed) {
    const drawn = found.get(className);
    if (press !== undefined && (drawn === undefined || (drawn.hover && drawn.pressed))) {
      missing.push({ className, state: "stale" });
    }
  }
  return missing.sort((first, second) =>
    first.className < second.className ? -1 : first.className > second.className ? 1 : 0
  );
}
