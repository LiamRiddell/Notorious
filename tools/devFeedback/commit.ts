/**
 * @module
 * Done and Revert for a feedback thread (ADR-0619). Done makes one commit from the thread's own
 * files and its title; Revert puts those files back as they were before the thread's first run.
 * Both work from the record the agent loop kept (`changeStore.ts`), never from the working tree at
 * large, so the owner's other work is never swept in.
 *
 * - **Done** stages only the thread's files by name (`git add -- <files>`, never `git add -A`),
 *   runs format, lint and type check on them and refuses with a plain reason when one fails,
 *   refuses on a detached HEAD or when there is nothing to commit, and commits with
 *   `git commit --only -- <files>`, so anything else the owner staged stays staged and is not in
 *   the commit. A hook that refuses leaves nothing staged by this thread. The message is the
 *   thread's title, a blank line and trailers: `Feedback-Thread`, one `Feedback-File` for each file
 *   and `Feedback-Checks`.
 * - **Revert** refuses, naming the files, when the owner edited any of them after the agent's last
 *   run (or between two of its runs), and then changes nothing; otherwise it restores the thread's
 *   files from the pre-run snapshot and removes the ones the agent added.
 *
 * ```mermaid
 * flowchart TB
 *   Press[Done pressed] --> Record{Record is ready?}
 *   Record -->|no| Refuse[Plain refusal]
 *   Record -->|yes| Head{On a branch, files differ?}
 *   Head -->|no| Refuse
 *   Head -->|yes| Checks{Format, lint, type check pass?}
 *   Checks -->|no| Refuse
 *   Checks -->|yes| Stage[git add the files, git commit --only the files]
 *   Stage -->|hook refuses| Unstage[Unstage what this thread staged] --> Refuse
 *   Stage -->|ok| Outcome[Write the outcome, note the thread]
 * ```
 */
import { endedWithin } from "./processEnd.ts";
import { join, relative, resolve } from "@std/path";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  ArgumentError,
  ConflictError,
  fallbackWhenExpected,
  InvalidOperationError,
  IOError,
  NotFoundError,
  TimeoutError,
} from "@notorious/validation/errors";
import {
  type ChangeRecord,
  type ChangeStore,
  CONTROL_CHARACTER,
  isChangePath,
} from "./changeStore.ts";
import { threadTitle } from "./overlay/threadModel.ts";
import { type ChangeSummary } from "./schema.ts";
import { type FeedbackStore } from "./store.ts";
import { type GateResult } from "../devLoop/gates.ts";
import { readLeaseFile } from "../devLoop/leaseTable.ts";
import { git, snapshotTree, touchedBetween, type TouchedFile } from "../devLoop/snapshot.ts";

/**
 * Runs the checks on files; the real format, lint and type check unless a test gives another.
 */
export type CheckRunner = (
  root: string,
  files: readonly TouchedFile[],
) => Promise<readonly GateResult[]>;

/**
 * What Done answers.
 */
export interface DoneResult {
  readonly commit: string;
  readonly title: string;
  readonly files: readonly string[];
}

/**
 * What Revert answers.
 */
export interface RevertResult {
  readonly restored: readonly string[];
}

/**
 * What the actions need.
 */
export interface ChangeActionsOptions {
  /**
   * The repository's root, where git runs.
   */
  readonly repositoryRoot: string;
  readonly changes: ChangeStore;
  readonly threads: Pick<FeedbackStore, "get" | "addToThread">;
  readonly checks: CheckRunner;
  /**
   * The lease file the dev loop writes (ADR-0640). A file another thread holds a lease on is being
   * changed right now, so Done and Revert refuse it. Without one, there are no leases to respect.
   */
  readonly leaseFile?: string | undefined;
  /**
   * Called at the gaps where an edit of the owner could land between a read of the files and the
   * write that relies on it: after Done's checks (`checked`) and after Revert's comparison of trees
   * (`compared`) and right after Done's commit is made (`committed`). Nothing sets it in the product; a test uses it to make the edit.
   */
  readonly pause?: ((point: "checked" | "compared" | "committed") => Promise<void>) | undefined;
}

/**
 * What a file that does not exist counts as in a comparison of contents.
 */
const ABSENT = "absent";

/**
 * The content of each of `names` as git would store it (its blob id), or `absent` for a file that
 * is not there. One git run reads every file that exists.
 */
export async function fingerprintsOf(
  root: string,
  names: readonly string[],
): Promise<Map<string, string>> {
  const there: string[] = [];
  for (const name of names) {
    const exists = await Deno.stat(join(root, name)).then(
      () => true,
      (error: unknown) => fallbackWhenExpected(error, false, Deno.errors.NotFound),
    );
    if (exists) there.push(name);
  }
  const answer = new Map<string, string>(names.map((name) => [name, ABSENT]));
  if (there.length === 0) return answer;
  const run = await runGit(root, ["hash-object", "--", ...there]);
  const hashes = run.stdout.split("\n").filter((line) => line !== "");
  if (run.code !== 0 || hashes.length !== there.length) {
    throw new InvalidOperationError({
      message: `Git could not read the thread's files: ${firstLine(run.stderr, 160)}`,
    });
  }
  there.forEach((name, index) => answer.set(name, hashes[index] ?? ABSENT));
  return answer;
}

/**
 * The blob id staged for each of `names`; a path with no entry is absent from the answer.
 */
async function readIndexBlobs(
  root: string,
  names: readonly string[],
): Promise<Map<string, string>> {
  const run = await runGit(root, ["ls-files", "--stage", "-z", "--", ...literal(names)]);
  const blobs = new Map<string, string>();
  for (const line of run.stdout.split("\0")) {
    const tab = line.indexOf("\t");
    if (tab > 0) blobs.set(line.slice(tab + 1), line.slice(0, tab).split(" ")[1] ?? ABSENT);
  }
  return blobs;
}

/**
 * The blob id of each of `names` in the tree or commit `tree`, `absent` for a path it does not hold.
 */
async function blobsOfTree(
  root: string,
  tree: string,
  names: readonly string[],
): Promise<Map<string, string>> {
  const blobs = new Map<string, string>(names.map((name) => [name, ABSENT]));
  if (names.length === 0) return blobs;
  const run = await runGit(root, ["ls-tree", "-z", tree, "--", ...literal(names)]);
  for (const line of run.stdout.split("\0")) {
    const tab = line.indexOf("\t");
    if (tab > 0) blobs.set(line.slice(tab + 1), line.slice(0, tab).split(" ")[2] ?? ABSENT);
  }
  return blobs;
}

/**
 * The refusal for files edited between a read and the write that relied on it.
 */
function editedWhileChecking(files: readonly string[], when: string): ConflictError {
  return new ConflictError({
    message: `Nothing was committed: ${named(files)} changed ${when}, so the files are no longer ` +
      "the ones that were checked. Press Done again.",
  });
}

/**
 * Throws a plain refusal when a file's content is no longer the one in `expected` (read before).
 * `done` is the past tense of the action ("committed", "reverted") and `when` where the edit landed.
 */
async function refuseEdited(
  root: string,
  expected: ReadonlyMap<string, string>,
  done: "committed" | "reverted",
  when: string,
): Promise<void> {
  const now = await fingerprintsOf(root, [...expected.keys()]);
  const moved = [...expected].filter(([name, hash]) => now.get(name) !== hash).map(([name]) =>
    name
  );
  if (moved.length === 0) return;
  throw new ConflictError({
    message: `Nothing more was ${done}: ${named(moved)} was edited ${when}, and going on would ` +
      (done === "committed" ? "commit an edit that was never checked" : "lose that edit") +
      ". Check it and press the button again.",
  });
}

/**
 * The index entries of each of `names` now, every stage line of a path kept as git prints it
 * (`<mode> <blob> <stage>\t<path>`). A file with no entry (not staged, not tracked) is absent from
 * the answer, and a file in the middle of a merge has a line for each of its stages 1, 2 and 3.
 */
export async function readIndexEntries(
  root: string,
  names: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  const listed = await runGit(root, ["ls-files", "--stage", "-z", "--", ...literal(names)]);
  if (listed.code !== 0) {
    throw new InvalidOperationError({
      message: `Git could not read the staging area: ${firstLine(listed.stderr, 160)}`,
    });
  }
  const entries = new Map<string, string[]>();
  for (const line of listed.stdout.split("\0")) {
    const tab = line.indexOf("\t");
    if (tab <= 0) continue;
    const path = line.slice(tab + 1);
    entries.set(path, [...(entries.get(path) ?? []), line]);
  }
  return entries;
}

/**
 * Puts the index entries of `names` back as `saved` holds them. A path that had entries is first
 * removed whole (a line with mode 0 and the zero hash removes every stage of it), then each saved
 * line is written, so no stage of the path is lost and none is left over. A path that had none is
 * taken out of the index.
 */
export async function writeIndexEntries(
  root: string,
  names: readonly string[],
  saved: ReadonlyMap<string, readonly string[]>,
): Promise<void> {
  // Paths with saved lines are removed whole and rewritten; paths with none are unstaged.
  const gone = names.filter((name) => !saved.has(name));
  const failures: string[] = [];
  if (saved.size > 0) {
    const records: string[] = [];
    for (const [path, lines] of saved) {
      const hash = lines[0]?.split(" ")[1] ?? "";
      records.push(`0 ${"0".repeat(hash.length)}\t${path}`, ...lines);
    }
    const put = await runGit(root, ["update-index", "-z", "--index-info"], {
      input: records.map((record) => `${record}\0`).join(""),
    });
    if (put.code !== 0) failures.push("restore");
  }
  if (gone.length > 0) {
    const reset = await runGit(root, ["reset", "-q", "--", ...literal(gone)]);
    if (reset.code !== 0) failures.push("unstage");
  }
  if (failures.length > 0) {
    loggedFallback(
      new IOError({
        message: "git could not put a thread's staging entries back after a refused commit",
      }),
      undefined,
      "process",
    );
  }
}

/**
 * Who a thread's note about a commit or a revert is from.
 */
export const COMMIT_NOTE_AUTHOR = "dev-loop";

const LONGEST_MESSAGE = 300;

/**
 * How long a commit may take, because the owner's hooks run in it.
 */
const COMMIT_TIMEOUT_MS = 5 * 60_000;

/**
 * The output of one git run.
 */
interface GitRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * How long a git run may take, in milliseconds, unless its caller says more. A commit may run
 * the owner's hooks, so it is given longer.
 */
export const GIT_TIMEOUT_MS = 60_000;

/**
 * Names `paths` as literal pathspecs, so a file named `*.ts` or `[a].ts` is a name and never a
 * pattern. (The setting is made per path and not in git's environment, which a hook would inherit.)
 */
export function literal(paths: readonly string[]): string[] {
  return paths.map((path) => `:(literal)${path}`);
}

/**
 * What a git run may be given beyond its arguments.
 */
export interface GitOptions {
  /**
   * Text for git's standard input.
   */
  readonly input?: string;
  readonly timeoutMs?: number;
}

/**
 * Runs git in `root`. Answers the code and the output; a git that cannot start, or that runs past
 * its time, is a refusal in plain words.
 */
export async function runGit(
  root: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<GitRun> {
  const { input } = options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const child = new Deno.Command("git", {
      args: [...args],
      cwd: root,
      env: { GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      stdin: input === undefined ? "null" : "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    if (input !== undefined) await feed(child.stdin, input);
    const finished = child.output();
    // Killing git does not close the pipes a hook it started still holds, so the wait is raced
    // against the time and the late result, if any, is logged and dropped.
    const tooLong = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        child.kill();
        finished.catch((error: unknown) => loggedFallback(error, undefined, "process"));
        // The refusal is told once git itself has ended, for a moment at most: until then it still
        // holds the folder it ran in, and on Windows that folder cannot be removed or moved.
        endedWithin(child, GIT_STOP_WAIT_MS).then(() =>
          reject(
            new TimeoutError({
              message: "Git took too long and was stopped. Nothing was committed or changed by it.",
            }),
          )
        );
      }, options.timeoutMs ?? GIT_TIMEOUT_MS);
    });
    const output = await Promise.race([finished, tooLong]);
    const decoder = new TextDecoder();
    return {
      code: output.code,
      stdout: decoder.decode(output.stdout),
      stderr: decoder.decode(output.stderr),
    };
  } catch (error) {
    if (error instanceof Deno.errors.NotCapable) {
      throw new InvalidOperationError({
        message: "This server was started without permission to run git. Start it with " +
          "`deno task page:dev`, which allows it.",
        cause: error,
      });
    }
    if (error instanceof Deno.errors.NotFound) {
      throw new InvalidOperationError({
        message: "Git is not installed, or is not on the path.",
        cause: error,
      });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The longest a stopped git is waited for, in milliseconds, before the refusal is told.
 */
export const GIT_STOP_WAIT_MS = 5_000;

/**
 * Writes `input` to a child's standard input and closes it. A git that exited before reading it
 * (a refused command) shows in its exit code, so a closed pipe is not an error here.
 */
async function feed(stdin: WritableStream<Uint8Array>, input: string): Promise<void> {
  const writer = stdin.getWriter();
  try {
    await writer.write(new TextEncoder().encode(input));
    await writer.close();
  } catch (error) {
    if (!(error instanceof Deno.errors.BrokenPipe)) throw error;
  }
}

/**
 * The first line of `text`, cut to `limit` characters, for a plain sentence.
 */
function firstLine(text: string, limit: number): string {
  const line = text.split(/\r?\n/).find((entry) => entry.trim() !== "") ?? "";
  return line.trim().slice(0, limit);
}

/**
 * A commit's first line: the thread's title with control characters taken out, never empty.
 */
export function commitTitle(title: string, number: number): string {
  const plain = title.replace(CONTROL_CHARACTER, " ").replace(/\s+/g, " ").trim();
  return plain === "" ? `Dev feedback thread ${number}` : plain;
}

/**
 * The whole commit message: the title, a blank line and the trailers.
 */
export function commitMessage(
  title: string,
  id: string,
  files: readonly string[],
  checks: string,
): string {
  const trailers = [
    `Feedback-Thread: ${id}`,
    ...files.map((file) => `Feedback-File: ${file}`),
    `Feedback-Checks: ${checks === "" ? "none run" : checks}`,
  ];
  return `${title}\n\n${trailers.join("\n")}\n`;
}

/**
 * Words that name up to eight files.
 */
function named(files: readonly string[]): string {
  const shown = files.slice(0, 8).join(", ");
  return files.length > 8 ? `${shown} and ${files.length - 8} more` : shown;
}

/**
 * Done and Revert, and the state the panel shows, for the threads of one store.
 */
export class ChangeActions {
  readonly #options: ChangeActionsOptions;
  readonly #busy = new Set<string>();

  constructor(options: ChangeActionsOptions) {
    this.#options = options;
  }

  /**
   * The state of a thread's change, for the panel.
   */
  async summary(id: string): Promise<ChangeSummary> {
    await this.#options.threads.get(id);
    const view = await this.#options.changes.view(id);
    const running = await this.#options.changes.isRunning(id);
    if (view.record === null) return { state: "none", files: [], checks: "", running };
    return {
      running,
      state: view.state,
      files: view.record.files.filter(isChangePath),
      checks: view.record.checks,
      ...(view.outcome?.commit === undefined ? {} : { commit: view.outcome.commit }),
    };
  }

  /**
   * Commits the thread's files as one commit, or refuses in plain words and changes nothing.
   */
  async done(id: string): Promise<DoneResult> {
    return await this.#exclusive(id, () => this.#commit(id));
  }

  /**
   * Restores the thread's files to before its first run, or refuses, naming the files the owner
   * edited since, and changes nothing.
   */
  async revert(id: string): Promise<RevertResult> {
    return await this.#exclusive(id, () => this.#restore(id));
  }

  async #exclusive<Result>(id: string, action: () => Promise<Result>): Promise<Result> {
    if (this.#busy.has(id)) {
      throw new ConflictError({ message: "This thread is being committed or reverted already." });
    }
    this.#busy.add(id);
    try {
      return await action();
    } finally {
      this.#busy.delete(id);
    }
  }

  /**
   * The open record of a thread and its safe files, or a refusal in plain words.
   */
  async #open(id: string, verb: string): Promise<{ record: ChangeRecord; files: string[] }> {
    // The thread must exist (this also checks the id's shape), and its record must be open: not
    // empty, not committed, not reverted, and no agent run in progress.
    await this.#options.threads.get(id);
    const view = await this.#options.changes.view(id);
    if (view.record === null) {
      throw new NotFoundError({ message: `This thread has no change of the agent's to ${verb}.` });
    }
    if (view.state === "committed") {
      throw new InvalidOperationError({
        message: `This thread's change is committed already (${view.outcome?.commit ?? ""}).`,
      });
    }
    if (view.state === "reverted") {
      throw new InvalidOperationError({
        message: "This thread's change was reverted. Ask the agent again to make a new one.",
      });
    }
    if (await this.#options.changes.isRunning(id)) {
      throw new InvalidOperationError({
        message:
          `The agent is still working on this thread, so nothing was ${
            verb === "commit" ? "committed" : "reverted"
          }. ` +
          "Wait for it to finish, then try again.",
      });
    }
    const unsafe = view.record.files.filter((file) => !isChangePath(file));
    if (unsafe.length > 0) {
      throw new ArgumentError({
        message: `The change names a path that is not safe to use, so nothing was ${verb}: ` +
          `${named(unsafe.map((file) => JSON.stringify(file)))}.`,
      });
    }
    await this.#refuseOtherThreads(id, verb, view.record);
    return { record: view.record, files: [...view.record.files] };
  }

  /**
   * Refuses, naming the other thread, when another thread is changing one of these files right now
   * (it holds the file's lease), or, for a revert, when another open change also lists the file:
   * the restore would take the other thread's edit with it. Nothing is changed.
   */
  async #refuseOtherThreads(id: string, verb: string, record: ChangeRecord): Promise<void> {
    const mine = new Set(record.files.map((file) => file.toLowerCase()));
    const past = verb === "commit" ? "committed" : "reverted";
    for (const { key, holder } of await this.#leases()) {
      if (holder === id || !mine.has(key)) continue;
      throw new ConflictError({
        message: `Not ${past}: ${await this.#nameOf(holder)} is changing ${key} right now. ` +
          "Nothing was changed. Press the button again when that thread has finished.",
      });
    }
    if (verb !== "revert") return;
    for (const other of await this.#options.changes.openRecords()) {
      const shared = other.files.filter((file) => other.id !== id && mine.has(file.toLowerCase()));
      if (shared.length === 0) continue;
      // A change that started where the other one ended sits on top of it: putting its files back
      // to its own start keeps the other's edit, so the newer of two picks on one file can be reverted.
      if (await this.#sitsOn(record, other.record, shared)) continue;
      throw new ConflictError({
        message: `Not reverted: ${await this.#nameOf(other.id)} also changed ${named(shared)}, ` +
          "and putting the file back would remove its edit. Nothing was changed. " +
          "Commit or revert that thread first, then try again.",
      });
    }
  }

  /**
   * Whether every one of `shared` held, at the start of `mine`, exactly what it held at the end of
   * `other`: `mine` was made on top of `other`'s edit. A file missing in both counts as the same.
   */
  async #sitsOn(
    mine: ChangeRecord,
    other: ChangeRecord,
    shared: readonly string[],
  ): Promise<boolean> {
    const root = this.#options.repositoryRoot;
    const ended = other.runs.at(-1)?.after ?? other.baseline;
    try {
      for (const file of shared) {
        const was = await git(root, ["ls-tree", mine.baseline, "--", file]);
        const left = await git(root, ["ls-tree", ended, "--", file]);
        if (was !== left) return false;
      }
      return true;
    } catch (error) {
      // A tree git cannot read (it was cleaned away) proves nothing, so the revert stays refused.
      if (!(error instanceof ArgumentError)) throw error;
      return false;
    }
  }

  /**
   * The files threads hold now, from the loop's lease file; none when there is no file, it is
   * missing, or it cannot be read as a lease file.
   */
  async #leases(): Promise<Array<{ readonly key: string; readonly holder: string }>> {
    const path = this.#options.leaseFile;
    if (path === undefined) return [];
    const text = await Deno.readTextFile(path).catch((error: unknown) =>
      fallbackWhenExpected(error, "", Deno.errors.NotFound)
    );
    return readLeaseFile(text)?.leases ?? [];
  }

  /**
   * How a person names a thread: "thread 3".
   */
  async #nameOf(id: string): Promise<string> {
    return await this.#options.threads.get(id).then(
      (view) => `thread ${view.number}`,
      (error: unknown) =>
        fallbackWhenExpected(error, "another thread", NotFoundError, ArgumentError),
    );
  }

  async #commit(id: string): Promise<DoneResult> {
    const root = this.#options.repositoryRoot;
    const { record, files } = await this.#open(id, "commit");
    // In order: a branch is checked out, some file differs from the last commit, the checks pass,
    // and the agent has not touched the thread meanwhile; only then is anything staged.
    const head = await runGit(root, ["symbolic-ref", "-q", "HEAD"]);
    if (head.code !== 0) {
      throw new InvalidOperationError({
        message: "Not committed: git is not on a branch (HEAD is detached). " +
          "Check out a branch, then press Done again.",
      });
    }
    await this.#refuseUnfinishedMerge(root, files);
    const changed = await this.#changedFiles(root, files);
    if (changed.length === 0) {
      throw new InvalidOperationError({
        message: "Nothing to commit: the thread's files already match the last commit.",
      });
    }
    // What the checks are about: each file's content now. An edit made after this is not checked.
    const checked = await fingerprintsOf(root, changed.map((file) => file.path));
    const results = await this.#runChecks(root, changed);
    const failed = results.filter((gate) => !gate.passed);
    if (failed.length > 0) {
      throw new InvalidOperationError({
        message: `Not committed: ${failed.map((gate) => gate.name).join(" and ")} failed on this ` +
          `thread's files. ${
            firstLine(failed[0]?.output ?? "", 160)
          } Fix it, then press Done again.`
            .slice(0, LONGEST_MESSAGE),
      });
    }
    await this.#unchanged(id, record);
    await this.#options.pause?.("checked");
    await refuseEdited(root, checked, "committed", "after the checks");
    const thread = await this.#options.threads.get(id);
    const title = commitTitle(threadTitle(thread), thread.number);
    const checks = results.length === 0
      ? ""
      : results.map((gate) => `${gate.name} passed`).join(", ");
    const names = changed.map((file) => file.path);
    const commit = await this.#stageAndCommit(
      root,
      names,
      commitMessage(title, id, names, checks),
      checked,
    );
    await this.#recordOutcome(id, "committed", record.sequence, names, commit);
    await this.#note(id, `Committed ${commit.slice(0, 9)}: ${title}`);
    return { commit, title, files: names };
  }

  /**
   * Refuses when the agent started or finished a run on the thread since `record` was read, which
   * the checks, taking seconds, leave room for: the files then are not the ones that were checked.
   */
  async #unchanged(id: string, record: ChangeRecord): Promise<void> {
    const now = await this.#options.changes.view(id);
    if (
      now.state !== "ready" || now.record?.updatedAt !== record.updatedAt ||
      await this.#options.changes.isRunning(id)
    ) {
      throw new ConflictError({
        message: "The agent changed this thread while the checks ran, so nothing was committed. " +
          "Press Done again.",
      });
    }
  }

  /**
   * Writes the outcome. The commit or the restore has happened already, so a failure to write
   * it is logged and told in the thread, never turned into a failed action.
   */
  async #recordOutcome(
    id: string,
    kind: "committed" | "reverted",
    sequence: number,
    files: readonly string[],
    commit?: string,
  ): Promise<void> {
    try {
      await this.#options.changes.conclude(id, kind, sequence, files, commit);
    } catch (error) {
      loggedFallback(error, undefined, "process");
      await this.#note(
        id,
        `The ${kind === "committed" ? "commit" : "revert"} is done, but this tool could not save ` +
          "that, so the thread may still offer Done and Revert. Check the repository.",
      );
    }
  }

  /**
   * Runs the checks; a server that may not run programs says so in plain words.
   */
  async #runChecks(
    root: string,
    files: readonly TouchedFile[],
  ): Promise<readonly GateResult[]> {
    try {
      return await this.#options.checks(root, files);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotCapable)) throw error;
      throw new InvalidOperationError({
        message: "Not committed: this server may not run the checks (format, lint and type " +
          "check). Start it with `deno task page:dev`, which allows it.",
        cause: error,
      });
    }
  }

  /**
   * The files among `files` that differ from the last commit, with how.
   */
  async #changedFiles(root: string, files: readonly string[]): Promise<TouchedFile[]> {
    // `status -z` lists each file as two letters, a space and the path; renames are turned off so
    // every entry is one path.
    const status = await runGit(root, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--no-renames",
      "--",
      ...literal(files),
    ]);
    if (status.code !== 0) {
      throw new InvalidOperationError({
        message: `Git could not read the thread's files: ${firstLine(status.stderr, 160)}`,
      });
    }
    const changed: TouchedFile[] = [];
    for (const entry of status.stdout.split("\0")) {
      if (entry.length < 4) continue;
      const path = entry.slice(3);
      const letters = entry.slice(0, 2);
      if (!files.includes(path)) continue;
      changed.push({
        path,
        change: letters.includes("D")
          ? "deleted"
          : letters === "??" || letters.includes("A")
          ? "added"
          : "modified",
      });
    }
    return changed;
  }

  /**
   * Refuses, naming the file, when a thread file is in the middle of a merge (the index holds a
   * stage above 0 for it): Done never commits over a conflict. Nothing is changed.
   */
  async #refuseUnfinishedMerge(root: string, files: readonly string[]): Promise<void> {
    const entries = await readIndexEntries(root, files);
    for (const [path, lines] of entries) {
      if (lines.some((line) => !/^\d+ \w+ 0\t/.test(line))) {
        throw new InvalidOperationError({
          message: `Not committed: ${path} has an unfinished merge. Finish or abort the merge ` +
            "first, then press Done again.",
        });
      }
    }
  }

  async #stageAndCommit(
    root: string,
    names: readonly string[],
    message: string,
    checked: ReadonlyMap<string, string>,
  ): Promise<string> {
    // The index as the owner left it, entry by entry (a file staged in part with `git add -p` has
    // a blob of its own there), so a refused commit can put every entry back exactly.
    const saved = await readIndexEntries(root, names);
    const add = await runGit(root, ["add", "--", ...literal(names)]);
    if (add.code !== 0) {
      await writeIndexEntries(root, names, saved);
      throw new InvalidOperationError({
        message: `Not committed: git could not stage the files: ${firstLine(add.stderr, 160)}`,
      });
    }
    // The blobs just staged are the ones that were checked, or the stage is undone and Done refuses.
    const staged = await readIndexBlobs(root, names);
    const moved = names.filter((name) => (staged.get(name) ?? ABSENT) !== checked.get(name));
    if (moved.length > 0) {
      await writeIndexEntries(root, names, saved);
      throw editedWhileChecking(moved, "while it was staged");
    }
    // `--only` commits just these paths, so files the owner staged for something else stay staged.
    const commit = await runGit(
      root,
      ["commit", "--only", "-F", "-", "--", ...literal(names)],
      { input: message, timeoutMs: COMMIT_TIMEOUT_MS },
    );
    if (commit.code !== 0) {
      await writeIndexEntries(root, names, saved);
      const why = firstLine(commit.stderr, 160) || firstLine(commit.stdout, 160);
      throw new InvalidOperationError({
        message: `Not committed: git refused the commit (a hook or its settings said no). ${why} ` +
          "Nothing was committed and the staging of this thread's files is as it was.",
      });
    }
    // The commit's own hash, taken at once: HEAD may move later, and only this commit is ours.
    const made = (await runGit(root, ["rev-parse", "HEAD"])).stdout.trim();
    // The commit holds what was checked, or it is taken back.
    await this.#options.pause?.("committed");
    // The commit this press made, not HEAD: HEAD may have moved on since.
    const committed = await blobsOfTree(root, made, names);
    const edited = names.filter((name) => (committed.get(name) ?? ABSENT) !== checked.get(name));
    if (edited.length > 0) {
      await this.#takeBack(root, made, names, saved, edited);
    }
    return made;
  }

  /**
   * Takes back the commit `made` when a file in it is not the one that was checked: a soft reset to
   * its parent keeps every file as it is, and the index entries are put back as the owner had them.
   * It does so only while HEAD is still that commit and the commit has a parent. When HEAD moved
   * (the owner committed or switched branch meanwhile) or the commit is a root commit, the commit is
   * kept and the words say so. A reset git refuses is a typed error, never ignored.
   */
  async #takeBack(
    root: string,
    made: string,
    names: readonly string[],
    saved: ReadonlyMap<string, readonly string[]>,
    edited: readonly string[],
  ): Promise<never> {
    const head = (await runGit(root, ["rev-parse", "HEAD"])).stdout.trim();
    const parent = await runGit(root, ["rev-parse", "--verify", "-q", `${made}^`]);
    if (head !== made || parent.code !== 0) {
      throw new ConflictError({
        message: `${named(edited)} changed after the commit; the commit is kept, check it.`,
      });
    }
    const reset = await runGit(root, ["reset", "--soft", `${made}^`]);
    if (reset.code !== 0) {
      throw new InvalidOperationError({
        message: `${named(edited)} changed after the commit, and git could not take the commit ` +
          `back, so it is kept; check it. ${firstLine(reset.stderr, 160)}`,
      });
    }
    await writeIndexEntries(root, names, saved);
    throw editedWhileChecking(edited, "while it was committed");
  }

  async #restore(id: string): Promise<RevertResult> {
    const root = this.#options.repositoryRoot;
    const { record, files } = await this.#open(id, "revert");
    const { moved, edited, now } = await this.#whatChanged(root, record, new Set(files));
    if (edited.length > 0) {
      throw new ConflictError({
        message: `Not reverted: ${named(edited)} changed after the agent's change (you saved it, ` +
          "or another thread did), and a revert would lose that edit. Nothing was changed. " +
          "Undo or commit that edit, then try again.",
      });
    }
    await this.#options.pause?.("compared");
    const restored = await this.#putBack(root, record.baseline, moved, now);
    await this.#recordOutcome(id, "reverted", record.sequence, restored);
    await this.#note(id, `Reverted: restored ${restored.length} file(s) to before the change.`);
    return { restored };
  }

  /**
   * The thread's files that differ from the pre-run snapshot (`moved`, to put back) and, among
   * them, the ones changed since the agent's last run or between two of its runs (`edited`, which
   * are the owner's). A file already equal to the snapshot (a Revert that stopped halfway, an Undo
   * of one message) is neither.
   */
  async #whatChanged(
    root: string,
    record: ChangeRecord,
    wanted: ReadonlySet<string>,
  ): Promise<{ moved: TouchedFile[]; edited: string[]; now: string }> {
    // Three comparisons of trees: now against the agent's last tree (the owner's edits), the gaps
    // between runs, and the baseline against now (what still differs and so needs restoring).
    try {
      const last = record.runs.at(-1)?.after ?? record.baseline;
      const now = await snapshotTree(root);
      const owner = (await touchedBetween(root, last, now)).map((file) => file.path);
      // An edit between two of the agent's runs is the owner's as well.
      for (let index = 1; index < record.runs.length; index++) {
        const gap = await touchedBetween(
          root,
          record.runs[index - 1]?.after ?? record.baseline,
          record.runs[index]?.before ?? record.baseline,
        );
        owner.push(...gap.map((file) => file.path));
      }
      const differing = new Set(
        (await touchedBetween(root, record.baseline, now)).map((file) => file.path),
      );
      const moved = (await touchedBetween(root, record.baseline, last)).filter((file) =>
        wanted.has(file.path) && differing.has(file.path)
      );
      const edited = [...new Set(owner.filter((path) => wanted.has(path) && differing.has(path)))];
      return { moved, edited, now };
    } catch (error) {
      if (!(error instanceof ArgumentError)) throw error;
      throw new InvalidOperationError({
        message: "Not reverted: the saved snapshot of the files before the change cannot be read " +
          "(git may have cleaned it up). Nothing was changed.",
        cause: error,
      });
    }
  }

  async #putBack(
    root: string,
    baseline: string,
    moved: readonly TouchedFile[],
    now: string,
  ): Promise<string[]> {
    const restored: string[] = [];
    // The files are the ones the comparison saw, all of them now and each again as it is written, or
    // the revert stops and says so, never taking an edit made since with it.
    const seen = await blobsOfTree(root, now, moved.map((file) => file.path));
    await refuseEdited(root, seen, "reverted", "after the comparison");
    for (const file of moved) {
      await refuseEdited(
        root,
        new Map([[file.path, seen.get(file.path) ?? ABSENT]]),
        "reverted",
        `after ${restored.length} file(s) were restored`,
      );
      // A path that resolves outside the repository is never touched, whatever the record says.
      if (relative(resolve(root), resolve(root, file.path)).startsWith("..")) continue;
      if (file.change === "added") {
        await Deno.remove(join(root, file.path)).catch((error: unknown) =>
          fallbackWhenExpected(error, undefined, Deno.errors.NotFound)
        );
      } else {
        await this.#restoreOne(root, baseline, file.path, restored.length);
      }
      restored.push(file.path);
    }
    return restored;
  }

  /**
   * Restores one file from the snapshot, or says how many were restored before git failed.
   */
  async #restoreOne(root: string, baseline: string, path: string, done: number): Promise<void> {
    const run = await runGit(root, [
      "restore",
      `--source=${baseline}`,
      "--worktree",
      "--",
      ...literal([path]),
    ]);
    if (run.code !== 0) {
      throw new IOError({
        message: `Reverted ${done} file(s) and then git could not restore one: ` +
          firstLine(run.stderr, 160),
      });
    }
  }

  /**
   * Adds the outcome to the thread. The commit or revert has happened already, so a failure to
   * write the note is logged and never undoes it.
   */
  async #note(id: string, words: string): Promise<void> {
    await this.#options.threads.addToThread(
      id,
      "noted",
      COMMIT_NOTE_AUTHOR,
      words.slice(0, 300),
    ).catch((error: unknown) => loggedFallback(error, undefined, "process"));
  }
}
