/**
 * @module
 *
 * Reading an untrusted value through a schema. `check` answers a result and never throws;
 * `read` throws a `ValidationError` for code that refuses by throwing; `is` answers true or
 * false. Each stops at the first problem, so a value with thousands of mistakes costs no more
 * to refuse than one with a single mistake, and the problem names where it is: `input.block.x`.
 */
import { settle } from "./errors/errorText.ts";
import { ignoreExpected } from "./errors/errorHandling.ts";
import { ArgumentError } from "./errors/notoriousError.ts";
import * as valibot from "valibot";
import type { Infer, Schema } from "./schema.ts";

/**
 * Where a value fails its schema, and how.
 */
export interface ValidationProblem {
  /**
   * The path to the problem from the value's name: `input`, `input.block.x`, `input.items[2]`.
   */
  readonly path: string;
  /**
   * What is wrong, in plain words: `must be a number`.
   */
  readonly message: string;
  /**
   * Present, and true, when the value broke a size limit: text too long, or a list, an object
   * or a run of bytes holding too much. A protocol can answer that with its own code.
   */
  readonly tooLarge?: true;
}

/**
 * The outcome of reading a value: the typed value, or the first problem with it.
 */
export type ValidationResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly problem: ValidationProblem };

/**
 * A value that does not match its schema, thrown by `read`.
 */
export class ValidationError extends ArgumentError {
  /**
   * Where in the value the problem is, such as `input.block.x`.
   */
  readonly path: string;

  constructor(problem: ValidationProblem) {
    super({ message: `${problem.path}: ${problem.message}` });
    this.name = "ValidationError";
    this.path = problem.path;
  }
}

/**
 * Stop at the first problem: refusing costs the same however wrong the value is.
 */
const FIRST_PROBLEM_ONLY = { abortEarly: true, abortPipeEarly: true } as const;

/**
 * A name a path can show after a dot: letters, digits, `_` and `$`, not starting with a digit.
 */
const PLAIN_NAME = /^[A-Za-z_$][\w$]*$/;

/**
 * One step of a path: `.name` for a plain field name, `[2]` for a list index, and the name in
 * quotes for anything else (`["two words"]`), cut short so a hostile key stays small.
 */
function pathStep(key: unknown): string {
  if (typeof key === "number") return `[${key}]`;
  const name = String(key).slice(0, 64);
  return PLAIN_NAME.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
}

/**
 * The path to an issue. A problem with a field's name (missing or not described) belongs to
 * the object holding it, so the field itself is left off the path; the message names it.
 */
function issuePath(name: string, steps: readonly valibot.IssuePathItem[]): string {
  const last = steps.at(-1);
  const named = last !== undefined && "origin" in last && last.origin === "key";
  const kept = named ? steps.slice(0, -1) : steps;
  return name + kept.map((step) => pathStep(step.key)).join("");
}

/**
 * The kinds of issue that mean a value holds too much: text too long, or a list, an object
 * or a run of bytes over its limit.
 */
const SIZE_LIMITS: ReadonlySet<string> = new Set(["max_length", "max_entries"]);

/**
 * How far into a value an issue was found: one per path step, but only half for a last step
 * that names a field (missing or not described), since an option that found the field and
 * refused its value matched the value's shape more closely.
 */
function depthOf(issue: valibot.BaseIssue<unknown>): number {
  const steps = issue.path ?? [];
  const last = steps.at(-1);
  const named = last !== undefined && "origin" in last && last.origin === "key";
  return steps.length - (named ? 0.5 : 0);
}

/**
 * The problem to report for `issue`. When a value fits none of a union's options, the option
 * that read deepest into it says most about what is wrong (`at.index: must be a whole number`
 * rather than "is not in any of the accepted forms"), so its problem is reported, the first
 * such option on a tie. When no option read past the value itself, the union's own message
 * stands.
 */
function problemOf(name: string, issue: valibot.BaseIssue<unknown>): ValidationProblem {
  const outer = issue.path ?? [];
  let chosen: valibot.BaseIssue<unknown> | undefined;
  for (const option of issue.type === "union" ? issue.issues ?? [] : []) {
    if (depthOf(option) > (chosen === undefined ? 0 : depthOf(chosen))) chosen = option;
  }
  if (chosen === undefined) {
    const path = issuePath(name, outer);
    return SIZE_LIMITS.has(issue.type)
      ? { path, message: issue.message, tooLarge: true }
      : { path, message: issue.message };
  }
  const inner = problemOf("", chosen);
  return { ...inner, path: issuePath(name, outer) + inner.path };
}

/**
 * Reads `value` through `schema`, answering the typed value or the first problem. `name` is
 * what the value is called at the start of a problem's path. It never throws: a value built in
 * process whose getter or proxy throws while being read is refused as one that could not be
 * read. JSON never holds such a value.
 */
export function check<const Described extends Schema<unknown>>(
  schema: Described,
  value: unknown,
  name = "value",
): ValidationResult<Infer<Described>> {
  // Valibot refuses by its result, never by throwing, so what a read throws came from the value
  // itself (a getter or a proxy): the value is refused, and what it threw, as untrusted as the
  // value, is handed back by `settle` rather than read.
  const settled = settle(() => valibot.safeParse(schema, value, FIRST_PROBLEM_ONLY));
  if (!settled.ok) return { ok: false, problem: { path: name, message: "could not be read" } };
  const result: valibot.SafeParseResult<Described> = settled.value;
  if (result.success) return { ok: true, value: result.output };
  const [issue] = result.issues;
  return { ok: false, problem: problemOf(name, issue) };
}

/**
 * Reads `value` through `schema`, answering the typed value or throwing a `ValidationError`
 * that names the first problem.
 */
export function read<const Described extends Schema<unknown>>(
  schema: Described,
  value: unknown,
  name = "value",
): Infer<Described> {
  const result = check(schema, value, name);
  if (!result.ok) throw new ValidationError(result.problem);
  return result.value;
}

/**
 * True when `value` matches `schema`. A schema that changes what it reads (minus zero becomes
 * zero) still answers for the value as given, and a value that cannot be read answers false.
 */
export function is<const Described extends Schema<unknown>>(
  schema: Described,
  value: unknown,
): boolean {
  return check(schema, value).ok;
}

/**
 * Reads JSON text and then its value through `schema`. Text that is not JSON is a problem at
 * `name`, like any other.
 */
export function checkJson<const Described extends Schema<unknown>>(
  schema: Described,
  text: string,
  name = "value",
): ValidationResult<Infer<Described>> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    // JSON.parse refuses text that is not JSON with a SyntaxError, which is the answer.
    ignoreExpected(error, SyntaxError);
    return { ok: false, problem: { path: name, message: "is not JSON" } };
  }
  return check(schema, value, name);
}

/**
 * One own field of `value`, read before the whole value is checked: the `type` that says which
 * handler a message is for, or the `id` a refusal answers. Nothing inherited is read, a field
 * behind a getter reads as undefined (the getter is never run), and a value that throws when
 * asked (a hostile proxy) reads as undefined too. Anything that is not an object has no fields.
 */
export function ownField(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  // Only a proxy's trap can throw here, and a hostile value has no fields to read.
  const field = settle(() => Object.getOwnPropertyDescriptor(value, key)?.value);
  return field.ok ? field.value : undefined;
}
