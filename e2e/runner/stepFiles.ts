/**
 * @module
 * Finds the files of steps (#4372, ADR-0718), so a new one is used without a list being edited. The
 * rule is the file's name: `<feature>.ts` brings the function `<feature>Steps`, which adds its
 * sentences to the table it is given. Whatever breaks the rule fails every run and is named, since a
 * file passed over would show only as steps nobody wrote.
 */
import { ScenarioError } from "./gherkin.ts";
import { type StepRun, StepTable } from "./steps.ts";
import type { StepBlock } from "./claims.ts";

/**
 * The file that asks for the others, which brings no steps itself.
 */
const ASKS = "all.ts";

/**
 * The name of a file of steps: a camelCase name with no second part, so no test and no declaration.
 */
const STEP_FILE = /^([a-z][A-Za-z0-9]*)\.ts$/;

/**
 * One file of steps, loaded: how it is told, and the function that adds its steps.
 */
export interface StepFile {
  readonly path: string;
  readonly adds: (steps: unknown) => unknown;
}

/**
 * The refusal of the file told as `path`, for `why`.
 */
function refused(path: string, why: string, cause?: unknown): ScenarioError {
  return new ScenarioError("scenario.invalid", `${path} ${why}`, cause);
}

/**
 * Loads the file of steps `name` in `folder`. Throws `scenario.invalid` when it does not load, or
 * does not bring the function its name asks for.
 */
async function stepFileOf(folder: URL, name: string, feature: string): Promise<StepFile> {
  const path = `e2e/steps/${name}`;
  // An address in a variable is followed when the scenarios run. `deno check .` reads each file.
  const address = new URL(name, folder).href;
  let module: unknown;
  try {
    module = await import(address);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw refused(path, `did not load: ${why}`, error);
  }
  const wanted = `${feature}Steps`;
  const adds: unknown = typeof module === "object" && module !== null
    ? Reflect.get(module, wanted)
    : undefined;
  if (typeof adds !== "function") {
    throw refused(path, `brings no steps: it has to export the function ${wanted}`);
  }
  return { path, adds: (steps) => adds(steps) };
}

/**
 * Every file of steps in `folder`, loaded, in the order of their names. Throws `scenario.invalid`
 * for one that breaks the rule, and for anything else there, hidden files aside.
 */
export async function stepFilesIn(folder: URL): Promise<StepFile[]> {
  const entries = await Array.fromAsync(Deno.readDir(folder));
  const files: StepFile[] = [];
  for (const { name, isFile } of entries.sort((one, other) => one.name < other.name ? -1 : 1)) {
    if (name === ASKS || name.startsWith(".")) continue;
    const feature = isFile ? STEP_FILE.exec(name)?.[1] : undefined;
    if (feature === undefined) {
      throw refused(
        `e2e/steps/${name}`,
        "would never be used: everything there is a file of steps named <feature>.ts, and a " +
          "feature's hands are in e2e/hands",
      );
    }
    files.push(await stepFileOf(folder, name, feature));
  }
  return files;
}

/**
 * A table that knows which file told each sentence.
 */
class ToldSteps<W> extends StepTable<W> {
  readonly #toldBy = new Map<string, string>();
  #file = "";

  /**
   * Adds the steps of `file`. Throws `scenario.invalid` when it adds none, or answers something, as
   * an async function does, whose steps would come after the scenarios were read.
   */
  takesFrom(file: StepFile): void {
    const before = this.#toldBy.size;
    this.#file = file.path;
    if (file.adds(this) !== undefined) {
      throw refused(file.path, "has to define its steps at once and answer nothing");
    }
    if (this.#toldBy.size === before) throw refused(file.path, "brings no steps: it defines none");
  }

  /**
   * Defines the sentence as the table does, and names both files when it was told before.
   */
  override defineStep(pattern: string, run: StepRun<W>, takes: StepBlock | null = null): void {
    const first = this.#toldBy.get(pattern);
    if (first !== undefined) {
      throw new ScenarioError(
        "scenario.step.duplicate",
        `"${pattern}" is told by ${first} and by ${this.#file}`,
      );
    }
    super.defineStep(pattern, run, takes);
    this.#toldBy.set(pattern, this.#file);
  }
}

/**
 * The table of every step of `files`. Throws `scenario.invalid` for a file that defines no step and
 * `scenario.step.duplicate`, naming both files, for a sentence that is told twice.
 */
export function stepTableOf<W>(files: readonly StepFile[]): StepTable<W> {
  const steps = new ToldSteps<W>();
  for (const file of files) steps.takesFrom(file);
  return steps;
}
