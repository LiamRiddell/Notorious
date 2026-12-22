/**
 * @module
 * Reads and checks `benchmarks/budgets.json`, the performance budgets every benchmark is held
 * to (AGENTS.md, priority 1). Each budget names the plan page it comes from, so a budget
 * cannot drift away from the plan without this check noticing.
 */
import { join } from "@std/path";
import {
  check,
  dictionary,
  type Infer,
  is,
  list,
  literal,
  number,
  object,
  oneOf,
  text,
  unknownValue,
} from "@notorious/validation";
import { printError, printLine } from "./terminal.ts";

/**
 * The units a budget may be measured in.
 */
export const BUDGET_UNITS = ["ms", "fps", "MB", "agents", "count", "percent"] as const;

/**
 * An id is an area and a name, such as `canvas.keystroke`: lower-case words joined by dots, at
 * least one dot.
 */
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$/;

/**
 * Each field of a budget: its schema, and what to say when a value does not match it.
 */
const BUDGET_FIELDS = {
  id: text({ max: 128, pattern: ID }),
  description: text({ max: 500, pattern: /\S/ }),
  unit: oneOf(BUDGET_UNITS),
  /**
   * "max": a measurement must not exceed the limit. "min": it must not fall below it.
   */
  kind: oneOf(["max", "min"]),
  limit: number({ min: Number.MIN_VALUE, max: Number.MAX_VALUE }),
  /**
   * The plan page the budget comes from, relative to the repository root.
   */
  source: text({ max: 256, pattern: /^docs\/[a-z0-9/_-]+\.md$/ }),
};

/**
 * What each field must be, in the words a problem uses.
 */
const FIELD_RULES: Readonly<Record<keyof typeof BUDGET_FIELDS, string>> = {
  id: "id must be an area and a name, such as canvas.keystroke",
  description: "description must be text",
  unit: `unit must be one of ${BUDGET_UNITS.join(", ")}`,
  kind: "kind must be max or min",
  limit: "limit must be a positive finite number",
  source: "source must be a docs/ page",
};

/**
 * One performance budget, as the schema reads it.
 */
const BUDGET = object(BUDGET_FIELDS);

/**
 * One performance budget.
 */
export type Budget = Infer<typeof BUDGET>;

/**
 * The file as a whole: a version and a list, each checked on its own so both are reported.
 */
const BUDGET_FILE = dictionary(unknownValue(), { max: 16 });
const ENTRY = dictionary(unknownValue(), { max: 16 });
const ENTRIES = list(unknownValue(), { max: 10_000 });

/**
 * Every problem with one entry of the list: unknown fields and each field that does not match
 * its schema, so one run names them all. `at` names the entry until its id is known.
 */
function entryProblems(entry: Readonly<Record<string, unknown>>, at: string): string[] {
  const problems: string[] = [];
  const extra = Object.keys(entry).filter((name) => !Object.hasOwn(BUDGET_FIELDS, name));
  if (extra.length > 0) problems.push(`${at} has unknown fields: ${extra.join(", ")}`);
  const id = check(BUDGET_FIELDS.id, entry["id"]);
  const name = id.ok ? id.value : at;
  for (const field of Object.keys(FIELD_RULES)) {
    if (!isBudgetField(field)) continue;
    if (!check(BUDGET_FIELDS[field], entry[field]).ok) {
      problems.push(`${field === "id" ? at : name}: ${FIELD_RULES[field]}`);
    }
  }
  return problems;
}

/**
 * True for the name of a budget field.
 */
function isBudgetField(name: string): name is keyof typeof BUDGET_FIELDS {
  return Object.hasOwn(BUDGET_FIELDS, name);
}

/**
 * Checks the parsed contents of a budgets file. Returns the budgets and every problem found.
 */
export function parseBudgets(value: unknown): { budgets: Budget[]; problems: string[] } {
  const problems: string[] = [];
  const budgets: Budget[] = [];
  const file = check(BUDGET_FILE, value);
  if (!file.ok) return { budgets, problems: ["the file must hold an object"] };
  if (!is(literal(1), file.value["version"])) problems.push("version must be 1");
  const entries = check(ENTRIES, file.value["budgets"]);
  if (!entries.ok) return { budgets, problems: [...problems, "budgets must be a list"] };
  const seen = new Set<string>();
  for (const [index, value] of entries.value.entries()) {
    const at = `budget ${index + 1}`;
    const entry = check(ENTRY, value);
    if (!entry.ok) {
      problems.push(`${at} must be an object`);
      continue;
    }
    problems.push(...entryProblems(entry.value, at));
    // A budget is kept only when it is whole and its id is new.
    const budget = check(BUDGET, entry.value);
    if (!budget.ok) continue;
    if (seen.has(budget.value.id)) problems.push(`${budget.value.id}: id is used twice`);
    else budgets.push(budget.value);
    seen.add(budget.value.id);
  }
  return { budgets, problems };
}

/**
 * True when `value` meets `budget`.
 */
export function meetsBudget(budget: Budget, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  return budget.kind === "max" ? value <= budget.limit : value >= budget.limit;
}

/**
 * Loads the budgets file from a repository root, checking that each source page exists.
 */
export async function loadBudgets(
  root: string,
): Promise<{ budgets: Budget[]; problems: string[] }> {
  let raw: unknown;
  try {
    raw = JSON.parse(await Deno.readTextFile(join(root, "benchmarks", "budgets.json")));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { budgets: [], problems: [`benchmarks/budgets.json could not be read: ${reason}`] };
  }
  const result = parseBudgets(raw);
  for (const budget of result.budgets) {
    try {
      await Deno.stat(join(root, budget.source));
    } catch (error) {
      // A source that is not there is the problem this check reports; any other failure is not.
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      result.problems.push(`${budget.id}: source ${budget.source} does not exist`);
    }
  }
  return result;
}

if (import.meta.main) {
  const { budgets, problems } = await loadBudgets(Deno.args[0] ?? Deno.cwd());
  if (problems.length > 0) {
    printError(`Budgets: ${problems.length} problem(s)\n${problems.join("\n")}`);
    Deno.exit(1);
  }
  printLine(`Budgets: ${budgets.length} budgets, all well formed.`);
}
