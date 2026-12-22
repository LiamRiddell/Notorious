/**
 * @module
 * The record of what each thread's agent runs changed (ADR-0619), kept in the feedback store's
 * folder so the feedback server, which is another process than the agent loop, can commit or revert
 * a thread. Two kinds of file, each with one writer:
 *
 * - `changes/<id>.json`, replaced whole by the agent loop after each run that moved files: the
 *   tree written before the thread's first uncommitted run (the pre-run snapshot), the tree after
 *   each run, the files the agent's own edits touched and the checks' result;
 * - `outcomes/<id>/<time>-<kind>-<random>.json`, one file for each Done or Revert, written once by
 *   the server and never changed.
 *
 * A thread's state is folded from both: `ready` while its latest record has no outcome, then
 * `committed` or `reverted`. A new run after an outcome starts a new record, so a thread can be
 * done, asked for more and done again. Every file read back goes through its schema.
 *
 * ```mermaid
 * flowchart LR
 *   Loop[Agent loop] -->|record run| Record[changes/id.json]
 *   Server[Feedback server] -->|Done or Revert| Outcome[outcomes/id/*.json]
 *   Record --> State{Outcome for this record?}
 *   Outcome --> State
 *   State -->|no| Ready[ready]
 *   State -->|yes| Over[committed or reverted]
 * ```
 */
import { join } from "@std/path";
import {
  boolean,
  checkJson,
  type Infer,
  list,
  number,
  object,
  oneOf,
  optional,
  text,
} from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError } from "@notorious/validation/errors";
import { isSafePath } from "../devLoop/snapshot.ts";
import { jsonNames, publishFile, publishNew } from "./files.ts";
import { feedbackId } from "./schema.ts";

/**
 * Matches one control character (the C0 range and delete), built from code points so no comment
 * has to switch a lint rule off.
 */
export const CONTROL_CHARACTER = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  "g",
);

/**
 * True for a path the thread may stage or restore: a plain repository path with no control
 * characters that is not inside the repository's own folders (`.git`) or the feedback store.
 */
export function isChangePath(path: string): boolean {
  if (!isSafePath(path) || path.startsWith("-") || path.search(CONTROL_CHARACTER) !== -1) {
    return false;
  }
  // Windows reads some names as others: a backslash is a separator, a colon starts a stream, a
  // trailing dot or space is dropped and an 8.3 short name stands for a long one. All are refused.
  if (path.includes("\\") || path.includes(":")) return false;
  return !path.split("/").some((part) => {
    const lower = part.toLowerCase();
    return part === "." || /[. ]$/.test(part) || lower === ".git" || lower === ".feedback" ||
      /^(?:git|feedb)[a-z0-9_]*~\d/.test(lower);
  });
}

/**
 * How long a "running" marker counts. A loop that died mid-run leaves one behind; the loop clears
 * every marker when it starts, and this keeps a thread from waiting on a dead run for long.
 */
export const RUNNING_MARKER_MS = 30 * 60 * 1_000;

/**
 * The most files one thread's change may name.
 */
export const MAX_CHANGE_FILES = 200;

/**
 * The most runs one record keeps. A thread with more keeps the newest, and Revert's check for an
 * edit between two runs then covers only those.
 */
export const MAX_CHANGE_RUNS = 40;

const instant = text({ min: 20, max: 30, pattern: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/ });
const treeName = text({ min: 40, max: 64, pattern: /^[0-9a-f]+$/ });

/**
 * A repository path as a record keeps it: relative, forward slashes, at most 400 characters.
 */
const pathText = text({ min: 1, max: 400 });

/**
 * One run's two trees: the working tree before it and after it.
 */
const runSchema = object({ before: treeName, after: treeName });

/**
 * The record of a thread's uncommitted change.
 */
export const changeRecordSchema = object({
  id: feedbackId,
  /**
   * Counts the runs recorded for the thread over its life; an outcome names the one it acted on.
   */
  sequence: number({ min: 1, max: 1_000_000, whole: true }),
  /**
   * The tree before the first run of this record, which Revert restores.
   */
  baseline: treeName,
  runs: list(runSchema, { max: MAX_CHANGE_RUNS }),
  /**
   * The files the agent's own edits touched, in every run of this record.
   */
  files: list(pathText, { max: MAX_CHANGE_FILES }),
  /**
   * The checks' last line, such as "Checks: format passed, lint passed".
   */
  checks: text({ max: 400 }),
  checksPassed: boolean(),
  updatedAt: instant,
});

/**
 * One thread's record.
 */
export type ChangeRecord = Infer<typeof changeRecordSchema>;

/**
 * What an outcome is.
 */
export const OUTCOME_KINDS = ["committed", "reverted"] as const;

/**
 * One outcome kind.
 */
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];

/**
 * One Done or Revert, written once.
 */
export const outcomeSchema = object({
  id: feedbackId,
  kind: oneOf(OUTCOME_KINDS),
  /**
   * The record's sequence this outcome closed.
   */
  sequence: number({ min: 1, max: 1_000_000, whole: true }),
  at: instant,
  /**
   * The commit's name for a Done.
   */
  commit: optional(text({ min: 7, max: 64, pattern: /^[0-9a-f]+$/ })),
  files: list(pathText, { max: MAX_CHANGE_FILES }),
});

/**
 * One outcome.
 */
export type ChangeOutcome = Infer<typeof outcomeSchema>;

const runningSchema = object({ id: feedbackId, at: instant });

/**
 * One run the agent loop reports.
 */
export interface RunReport {
  readonly before: string;
  readonly after: string;
  /**
   * The files this run's own edits touched (already checked as safe repository paths).
   */
  readonly files: readonly string[];
  readonly checks: string;
  readonly checksPassed: boolean;
}

/**
 * A thread's change as a reader sees it: the record, and what has happened to it.
 */
export interface ChangeView {
  readonly state: "none" | "ready" | "committed" | "reverted";
  readonly record: ChangeRecord | null;
  readonly outcome: ChangeOutcome | null;
}

/**
 * The store of change records and outcomes in the feedback folder `root`.
 */
export class ChangeStore {
  readonly #root: string;
  readonly #now: () => Date;

  constructor(root: string, now: () => Date = () => new Date()) {
    this.#root = root;
    this.#now = now;
  }

  /**
   * Remembers one run of the thread `id`. It extends the thread's open record, or starts a new one
   * when the last was committed or reverted. Only the agent loop calls it.
   */
  async record(id: string, run: RunReport): Promise<ChangeRecord> {
    const current = await this.view(id);
    const open = current.state === "ready" ? current.record : null;
    const files = new Set(open?.files ?? []);
    for (const file of run.files) files.add(file);
    const next: ChangeRecord = {
      id,
      sequence: open?.sequence ?? (current.record?.sequence ?? 0) + 1,
      baseline: open?.baseline ?? run.before,
      runs: [...(open?.runs ?? []), { before: run.before, after: run.after }].slice(
        -MAX_CHANGE_RUNS,
      ),
      files: [...files].slice(0, MAX_CHANGE_FILES),
      checks: run.checks.slice(0, 400),
      checksPassed: run.checksPassed,
      updatedAt: this.#now().toISOString(),
    };
    const checked = checkJson(changeRecordSchema, JSON.stringify(next), "change record");
    if (!checked.ok) {
      throw new ArgumentError({ message: `${checked.problem.path}: ${checked.problem.message}` });
    }
    await Deno.mkdir(join(this.#root, "changes"), { recursive: true });
    await publishFile(join(this.#root, "changes", `${id}.json`), JSON.stringify(checked.value));
    return checked.value;
  }

  /**
   * Writes the outcome of the record `sequence`: the thread was committed or reverted. Only the
   * server's Done and Revert call it.
   */
  async conclude(
    id: string,
    kind: OutcomeKind,
    sequence: number,
    files: readonly string[],
    commit?: string,
  ): Promise<ChangeOutcome> {
    const at = this.#now().toISOString();
    const outcome: ChangeOutcome = {
      id,
      kind,
      sequence,
      at,
      ...(commit === undefined ? {} : { commit }),
      files: files.slice(0, MAX_CHANGE_FILES),
    };
    const checked = checkJson(outcomeSchema, JSON.stringify(outcome), "change outcome");
    if (!checked.ok) {
      throw new ArgumentError({ message: `${checked.problem.path}: ${checked.problem.message}` });
    }
    const folder = join(this.#root, "outcomes", id);
    await Deno.mkdir(folder, { recursive: true });
    const random = crypto.randomUUID().slice(0, 8);
    const name = `${at.replaceAll(/[-:.]/g, "")}-${kind}-${random}.json`;
    await publishNew(join(folder, name), JSON.stringify(checked.value));
    return checked.value;
  }

  /**
   * Marks the thread as having an agent run in progress, so Done and Revert wait for it. Only the
   * agent loop calls it, and it clears the mark when the run ends, however it ends.
   */
  async markRunning(id: string): Promise<void> {
    await Deno.mkdir(join(this.#root, "running"), { recursive: true });
    const at = this.#now().toISOString();
    await publishFile(join(this.#root, "running", `${id}.json`), JSON.stringify({ id, at }));
  }

  /**
   * Clears the thread's running mark.
   */
  async clearRunning(id: string): Promise<void> {
    await Deno.remove(join(this.#root, "running", `${id}.json`)).catch((error: unknown) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
  }

  /**
   * Clears every running mark, for a loop that has just started and so has no run in progress.
   */
  async clearAllRunning(): Promise<void> {
    await Deno.remove(join(this.#root, "running"), { recursive: true }).catch((error: unknown) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
  }

  /**
   * Whether an agent run is in progress on the thread, by a mark that is not stale.
   */
  async isRunning(id: string): Promise<boolean> {
    try {
      const read = checkJson(
        runningSchema,
        await Deno.readTextFile(join(this.#root, "running", `${id}.json`)),
        "running mark",
      );
      if (!read.ok || read.value.id !== id) return false;
      return this.#now().getTime() - Date.parse(read.value.at) < RUNNING_MARKER_MS;
    } catch (error) {
      return loggedFallback(error, false, "process", Deno.errors.NotFound);
    }
  }

  /**
   * The files of every thread whose change is open, ready to be committed or reverted and neither
   * yet, as the records name them.
   */
  async openFiles(): Promise<Set<string>> {
    const files = new Set<string>();
    for (const { files: named } of await this.openRecords()) {
      for (const file of named) files.add(file);
    }
    return files;
  }

  /**
   * Every thread whose change is open (ready to be committed or reverted), with the files it names.
   */
  async openRecords(): Promise<
    Array<{ readonly id: string; readonly files: readonly string[]; readonly record: ChangeRecord }>
  > {
    const records: Array<{ id: string; files: readonly string[]; record: ChangeRecord }> = [];
    for (const name of await jsonNames(join(this.#root, "changes"))) {
      const id = name.replace(/\.json$/, "");
      const view = await this.view(id);
      if (view.state === "ready" && view.record !== null) {
        records.push({ id, files: [...view.record.files], record: view.record });
      }
    }
    return records;
  }

  /**
   * The thread's change: its record, its latest outcome for that record, and the state they give.
   * A file that cannot be read is logged and treated as absent.
   */
  async view(id: string): Promise<ChangeView> {
    const record = await this.#readRecord(id);
    if (record === null) return { state: "none", record: null, outcome: null };
    const outcome =
      (await this.#readOutcomes(id)).findLast((entry) => entry.sequence === record.sequence) ??
        null;
    return { state: outcome === null ? "ready" : outcome.kind, record, outcome };
  }

  async #readRecord(id: string): Promise<ChangeRecord | null> {
    const path = join(this.#root, "changes", `${id}.json`);
    try {
      const read = checkJson(changeRecordSchema, await Deno.readTextFile(path), "change record");
      if (read.ok && read.value.id === id) return read.value;
      return loggedFallback(
        new ArgumentError({ message: "a change record file is not a change record" }),
        null,
        "process",
      );
    } catch (error) {
      return loggedFallback(error, null, "process", Deno.errors.NotFound);
    }
  }

  async #readOutcomes(id: string): Promise<ChangeOutcome[]> {
    const folder = join(this.#root, "outcomes", id);
    const outcomes: ChangeOutcome[] = [];
    // File names start with the time, so the sorted order is the order they were written in.
    for (const name of await jsonNames(folder)) {
      try {
        const read = checkJson(outcomeSchema, await Deno.readTextFile(join(folder, name)), name);
        if (read.ok && read.value.id === id) outcomes.push(read.value);
        else {loggedFallback(
            new ArgumentError({ message: "an outcome file is not an outcome" }),
            null,
            "process",
          );}
      } catch (error) {
        loggedFallback(error, null, "process", Deno.errors.NotFound);
      }
    }
    return outcomes;
  }
}
