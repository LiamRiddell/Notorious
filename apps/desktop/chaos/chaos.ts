/**
 * @module
 * The chaos suite (docs/architecture/core.md, "Proven by breaking it", issue #271): fifteen
 * writers (the person and fourteen agents) add notes to a few boards while board workers and
 * the vault worker are killed at random. Afterwards every replica must agree with the core, and
 * a fresh start must find on disk every note any writer was told was added. A small run is in
 * the tests `deno task verify` runs; `deno task chaos` runs it for longer.
 *
 * ```mermaid
 * flowchart LR
 *   WRITERS["15 writers<br/>add notes, keep each one told done"] --> CORE["Core"]
 *   KILLER["Killer<br/>board or vault worker, at random"] --> CORE
 *   CORE --> CHECK["Replicas agree with the core;<br/>a fresh start has every note told done"]
 * ```
 */
import { delay } from "@notorious/common";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { seededRandom } from "@notorious/model";
import { ownField } from "@notorious/validation";
import { type AppState, MemoryAppState, newId } from "@notorious/vault";
import { AppCore, VaultRestarted } from "@notorious/core";
import {
  ArgumentOutOfRangeError,
  FormatError,
  NotoriousError,
  TimeoutError,
} from "@notorious/validation/errors";
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import { type BoardFiles, describeSome, type NoteFacts, readBoardFiles } from "./whereabouts.ts";

/**
 * How a run goes.
 */
export interface ChaosOptions {
  readonly seconds: number;
  readonly seed: number;
  readonly boards: number;
  readonly writers: number;
  /**
   * Between kills, at least this long, and up to twice it.
   */
  readonly killEveryMs: number;
  /**
   * Kills the run must make. A kill waits for a worker to stop and start again, which takes
   * seconds on a busy machine, so the run goes on past `seconds` until it has made this many.
   */
  readonly minimumKills: number;
  /**
   * Notes the writers must be told were added. A busy machine answers fewer in the planned
   * time, so the run goes on until they have, rather than judging a short run (#1223).
   */
  readonly minimumAcknowledged: number;
  /**
   * The longest the run goes on, in seconds, whatever the kills and notes so far.
   */
  readonly capSeconds: number;
  /**
   * Restarts of the vault worker on a clock of their own, between this long and twice it apart,
   * as the supervisor makes them when it finds the worker silent on a loaded machine: they land
   * in the middle of the killer's board worker crashes and of boards opening again (#1237).
   * None when absent or not above zero.
   */
  readonly vaultRestartEveryMs?: number;
  /**
   * Restarts of the vault worker the run must make. A restart waits for the worker and every
   * board it serves to come back, which takes longer while a spare board worker is being made
   * (#1445), so the clock above can make only a few in the planned time; the run goes on past
   * `seconds`, inside its cap, until it has made this many. None when absent.
   */
  readonly minimumVaultRestarts?: number;
}

/**
 * The small run the tests make.
 */
export const SMALL_RUN: ChaosOptions = Object.freeze({
  seconds: 4,
  seed: 271,
  boards: 3,
  writers: 15,
  killEveryMs: 250,
  minimumKills: 3,
  minimumAcknowledged: 100,
  capSeconds: 60,
});

/**
 * The small run with the vault worker also restarted at random, as the supervisor would, on
 * its own clock beside the killer's (#1237).
 */
export const SUPERVISED_RUN: ChaosOptions = Object.freeze({
  ...SMALL_RUN,
  seed: 1237,
  vaultRestartEveryMs: 300,
  minimumVaultRestarts: 3,
});

/**
 * What a run found.
 */
export interface ChaosReport {
  readonly acknowledged: number;
  readonly kills: { readonly board: number; readonly vault: number };
  /**
   * Notes a writer was told were added that a fresh start does not have.
   */
  readonly missing: readonly string[];
  /**
   * Boards where a writer's replica and the core's disagree.
   */
  readonly disagreements: readonly string[];
  /**
   * One line for each note a problem above is about, saying who wrote it, whether they were told
   * done, and where it is: the core's board, a chunk or the crash journal before the core closed,
   * the chunks after it closed, a fresh start's board, and the writers' replicas that hold it
   * (#4096). Empty when the run found nothing wrong.
   */
  readonly details: readonly string[];
}

/**
 * The pause between one writer's notes: short, so a kill often lands right after a write was
 * told done, which is when a change is most easily lost.
 */
const WRITE_PAUSE_MS = 4;

/**
 * How long a writer waits for an answer before it takes its connection as lost.
 */
const ANSWER_MS = 2_000;

/**
 * Resolves with `promise`, or rejects once `ms` pass.
 */
function within<Value>(promise: Promise<Value>, ms: number): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError({ message: "no answer" })), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * One writer: its name, its board, its connection while it has one, and the notes it was told
 * were added.
 */
export interface ChaosWriter {
  readonly name: string;
  readonly board: string;
  readonly agent: boolean;
  client: CollaborationClient | null;
  readonly acknowledged: string[];
}

/**
 * Adds a note as one writer; answers whether it was told the note was added.
 */
async function writeOnce(core: AppCore, writer: ChaosWriter, id: string): Promise<boolean> {
  const block = { id, kind: "note", x: 0, y: 0, w: 200, h: 100 };
  const call = { command: "board.block.add", input: { block } };
  if (!writer.agent) return (await within(core.run(writer.board, [call], null), ANSWER_MS)).ok;
  if (writer.client === null) {
    // A board stopped after its worker failed too often is opened again, as the window would.
    if (core.isBoardUnavailable(writer.board)) await core.reopenBoard(writer.board);
    const client = new CollaborationClient(await core.connectAgent(writer.board));
    await within(client.hello({ kind: "agent", name: writer.name }), ANSWER_MS);
    await within(client.subscribe(writer.board), ANSWER_MS);
    writer.client = client;
  }
  return (await within(writer.client.run(writer.board, [call]), ANSWER_MS)).type === "done";
}

/**
 * Whether the killer makes another kill: while the planned time lasts, and after it only while
 * the run is short of its minimum kills or of its minimum notes told done, and inside its cap.
 * Times are `performance.now()` marks.
 */
export function killerContinues(
  now: number,
  until: number,
  cap: number,
  made: number,
  minimum: number,
  acknowledged: number = 0,
  minimumAcknowledged: number = 0,
): boolean {
  if (!(now < cap)) return false;
  return now < until || made < minimum || !(acknowledged >= minimumAcknowledged);
}

/**
 * Whether the vault worker is restarted again: while the killer runs, and after it only while the
 * run is short of its minimum restarts and inside its cap. Times are `performance.now()` marks.
 */
export function restartsContinue(
  killing: boolean,
  now: number,
  cap: number,
  made: number,
  minimum: number = 0,
): boolean {
  if (!(now < cap)) return false;
  return killing || made < minimum;
}

/**
 * How long, at most, the check waits for a live replica to hear the last changes before it
 * calls the replica and the core in disagreement.
 */
const AGREE_MS = 30_000;

/**
 * How long the check pauses between two readings of the core's board while it waits.
 */
const AGREE_PAUSE_MS = 50;

/**
 * A writer's loop while `running()` holds: each note it is told was added is kept; a lost answer drops
 * the connection, which the next note makes again.
 */
async function write(
  core: AppCore,
  writer: ChaosWriter,
  running: () => boolean,
): Promise<void> {
  let count = 0;
  while (running()) {
    const id = `${writer.name}-${count++}`;
    try {
      if (await writeOnce(core, writer, id)) writer.acknowledged.push(id);
    } catch (error) {
      // Any failed write is the chaos this run makes on purpose: a write is only counted once it
      // is acknowledged, so the writer drops its connection and connects again. The core and
      // its workers fail with typed errors; anything else is a fault, and it is logged.
      if (!(error instanceof NotoriousError)) logFailure(error, "process");
      writer.client?.close();
      writer.client = null;
    }
    await delay(WRITE_PAUSE_MS);
  }
}

/**
 * Kills a board worker or the vault worker at random until `until`, and on past it until the
 * run's minimum kills are made or its cap is reached. The writers keep writing for as long as
 * this runs, so every kill lands under load.
 */
async function kill(
  core: AppCore,
  boards: readonly string[],
  options: ChaosOptions,
  times: { readonly until: number; readonly cap: number },
  acknowledged: () => number,
): Promise<{ board: number; vault: number }> {
  const random = seededRandom(options.seed);
  const kills = { board: 0, vault: 0 };
  // Asked before and after each pause: the time, the kills and the notes told done so far.
  const more = () =>
    killerContinues(
      performance.now(),
      times.until,
      times.cap,
      kills.board + kills.vault,
      options.minimumKills,
      acknowledged(),
      options.minimumAcknowledged,
    );
  while (more()) {
    await delay(options.killEveryMs * (1 + random()));
    if (!more()) break;
    // Six kills in ten are of a board worker, the rest of the vault worker.
    if (random() < 0.6) {
      await core.crashBoardWorkerOf(boardAt(boards, Math.floor(random() * boards.length)));
      kills.board += 1;
    } else {
      await core.restartVaultWorker();
      kills.vault += 1;
    }
  }
  return kills;
}

/**
 * Restarts the vault worker at random while `running()` holds, and on until the run's minimum
 * restarts are made or `cap` is reached, as the supervisor does when it finds the worker silent,
 * without waiting for the killer: answers how many it made.
 */
async function restartAtRandom(
  core: AppCore,
  options: ChaosOptions,
  running: () => boolean,
  cap: number,
): Promise<number> {
  const every = options.vaultRestartEveryMs ?? 0;
  if (!(every > 0)) return 0;
  const random = seededRandom(options.seed + 1);
  let made = 0;
  // Asked before and after each pause, so the restarts the run owes are made even once the
  // killer has stopped.
  const more = () =>
    restartsContinue(running(), performance.now(), cap, made, options.minimumVaultRestarts);
  while (more()) {
    await delay(every * (1 + random()));
    if (!more()) break;
    await core.restartVaultWorker();
    made += 1;
  }
  return made;
}

/**
 * The board at `index` of the run's boards, which the run always has.
 */
export function boardAt(boards: readonly string[], index: number): string {
  const board = boards[index];
  if (board === undefined) {
    throw new ArgumentOutOfRangeError({
      message: `the run has no board ${index}`,
      context: { argument: "index", limit: boards.length },
    });
  }
  return board;
}

/**
 * The note ids on a board as the core has it, or as a writer's replica has it.
 */
async function coreNotes(core: AppCore, board: string): Promise<string[]> {
  // A board stopped after its worker failed too often is opened again, as the window would.
  if (core.isBoardUnavailable(board)) await core.reopenBoard(board);
  return (await core.openBoard(board)).blocks.map((block) => block.id).sort();
}

/**
 * The notes the core's board holds, once it holds every note a writer of `board` was told was
 * added and every live replica of the board agrees with it, or once `waitMs` has passed; with the
 * writers whose live replica differs from the core's then. A board answers a write before it
 * sends the change the write made (`changeArrived` in `@notorious/core`), so the core's board
 * hears the last notes a moment after their writers were told done, and a replica fed by the same
 * stream lags the same way and agrees with it. Reading the core in that moment named a note the
 * disk had and the core did not yet (#3969), so the check waits for every note told done to
 * arrive: a note that never does is still named, by the disk and the core disagreeing on it, and
 * replicas that never agree are named too (#1223). `notesOf` reads the core's board.
 */
export async function agreement(
  notesOf: () => Promise<string[]>,
  board: string,
  writers: readonly ChaosWriter[],
  waitMs: number = AGREE_MS,
  pauseMs: number = AGREE_PAUSE_MS,
): Promise<{ notes: string[]; apart: string[] }> {
  const end = performance.now() + waitMs;
  const told = writers.filter((writer) => writer.board === board)
    .flatMap((writer) => writer.acknowledged);
  while (true) {
    const notes = await notesOf();
    const held = new Set(notes);
    const apart = writers.flatMap((writer) => {
      const replica = writer.board === board ? writer.client?.replica(board) : undefined;
      if (replica === undefined) return [];
      return [...replica.blocks().keys()].sort().join() === notes.join() ? [] : [writer.name];
    });
    const arrived = told.every((id) => held.has(id));
    if ((apart.length === 0 && arrived) || !(performance.now() < end)) return { notes, apart };
    await delay(pauseMs);
  }
}

/**
 * How many times a step of the run's setup is made again when the vault worker restarted
 * before it answered.
 */
const SETUP_ATTEMPTS = 5;

/**
 * Runs one command of the run's setup. Under load the supervisor may find the vault worker
 * silent and restart it while the command runs; the command is then refused by name, as for
 * anyone, and made again on the fresh worker (#1234).
 */
export async function setupStep(
  run: () => Promise<unknown>,
  attempts: number = SETUP_ATTEMPTS,
): Promise<unknown> {
  for (let attempt = 1;; attempt++) {
    try {
      return await run();
    } catch (error) {
      // Written so a count that is no number still makes the step only once.
      if (!(error instanceof VaultRestarted) || !(attempt < attempts)) throw error;
    }
  }
}

/**
 * Creates the run's vault in `root` with `count` boards, each in a project of its own, and answers
 * the boards' ids.
 */
async function createBoards(core: AppCore, root: string, count: number): Promise<string[]> {
  await core.runCommand("app.vault.create", { name: "Chaos", location: root });
  const boards: string[] = [];
  for (let index = 0; index < count; index++) {
    const project = await setupStep(() =>
      core.runCommand("vault.project.create", { name: `Project ${index + 1}` })
    );
    const made = await setupStep(() =>
      core.runCommand("vault.board.create", {
        name: `Board ${index + 1}`,
        parent: ownField(project, "created"),
      })
    );
    const board = ownField(made, "board");
    if (typeof board !== "string") {
      throw new FormatError({ message: "vault.board.create answered no board" });
    }
    boards.push(board);
  }
  return boards;
}

/**
 * Runs the suite in `root` and answers what it found.
 */
export async function runChaos(
  root: string,
  options: ChaosOptions = SMALL_RUN,
): Promise<ChaosReport> {
  // One app state and journal for the run and for the fresh start that checks it.
  const appState: AppState = new MemoryAppState();
  const start = () =>
    AppCore.start({
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      journalFolder: join(root, "app data", "journal"),
    }, () => newId());
  const core = await start();
  const boards = await createBoards(core, root, options.boards);
  const writers: ChaosWriter[] = Array.from({ length: options.writers }, (_, index) => ({
    name: index === 0 ? "person" : `agent${index}`,
    board: boardAt(boards, index % boards.length),
    agent: index > 0,
    client: null,
    acknowledged: [],
  }));
  // The writers and the killer run side by side until the time is up.
  const begun = performance.now();
  const until = begun + options.seconds * 1_000;
  let killing = true;
  let working = true;
  const times = { until, cap: begun + options.capSeconds * 1_000 };
  const acknowledged = () =>
    writers.reduce((total, writer) => total + writer.acknowledged.length, 0);
  // The writers go on until the killer and the restarts, which may outlast it, are both done.
  const [[killed, restarted]] = await Promise.all([
    Promise.all([
      kill(core, boards, options, times, acknowledged).finally(() => {
        killing = false;
      }),
      restartAtRandom(core, options, () => killing, times.cap),
    ]).finally(() => {
      working = false;
    }),
    ...writers.map((writer) => write(core, writer, () => working)),
  ]);
  const kills = { board: killed.board, vault: killed.vault + restarted };
  return await check(core, start, boards, writers, kills, {
    root,
    journalFolder: join(root, "app data", "journal"),
  });
}

/**
 * What the run found on one board when it ended, before the core closed.
 */
interface BoardLook {
  /**
   * The notes the core's board held once it held every note told done, or when the wait ended.
   */
  readonly core: readonly string[];
  /**
   * Each live writer's replica of the board, as its notes.
   */
  readonly replicas: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * The writers whose replica differed from the core's when the wait ended.
   */
  readonly apart: readonly string[];
  /**
   * What the board's chunks and crash journal held before the core closed.
   */
  readonly files: BoardFiles;
}

/**
 * The notes each live writer's replica of `board` holds, by writer's name.
 */
function replicaNotes(
  writers: readonly ChaosWriter[],
  board: string,
): Map<string, ReadonlySet<string>> {
  const replicas = new Map<string, ReadonlySet<string>>();
  for (const writer of writers) {
    const replica = writer.board === board ? writer.client?.replica(board) : undefined;
    if (replica !== undefined) replicas.set(writer.name, new Set(replica.blocks().keys()));
  }
  return replicas;
}

/**
 * Ends the connections that died after their writer's last note was told done: a connection to a
 * worker killed then is left behind, and only live ones have replicas that must agree.
 */
async function dropDeadConnections(writers: readonly ChaosWriter[]): Promise<void> {
  await Promise.all(writers.map(async (writer) => {
    if (writer.client === null) return;
    // A connection that fails with a typed error is dead; anything else is logged as well.
    const alive = await within(writer.client.renew(), ANSWER_MS).then(
      () => true,
      (error) => loggedFallback(error, false, "process", NotoriousError),
    );
    if (!alive) {
      writer.client.close();
      writer.client = null;
    }
  }));
}

/**
 * Where a run's files are, so the end of it can be read from them.
 */
interface RunFiles {
  readonly root: string;
  readonly journalFolder: string;
}

/**
 * A board as the run left it: the core's notes, every live replica, and the files.
 */
async function lookAt(
  core: AppCore,
  board: string,
  writers: readonly ChaosWriter[],
  where: RunFiles,
): Promise<BoardLook> {
  const agreed = await agreement(() => coreNotes(core, board), board, writers);
  return {
    core: agreed.notes,
    replicas: replicaNotes(writers, board),
    apart: agreed.apart,
    files: await readBoardFiles(where.root, where.journalFolder, board),
  };
}

/**
 * What is known of one note of `board`: who wrote it and whether they were told done, and where it
 * is. `fresh` is the notes a fresh start's board holds, and `after` the files once the core closed.
 */
function factsOf(
  note: string,
  look: BoardLook,
  writers: readonly ChaosWriter[],
  held: { readonly fresh: ReadonlySet<string> | null; readonly after: BoardFiles | null },
): NoteFacts {
  const told = writers.find((writer) => writer.acknowledged.includes(note));
  const named = /^(.*)-\d+$/.exec(note)?.[1] ?? null;
  return {
    note,
    writer: told?.name ?? named,
    toldDone: told !== undefined,
    inCore: look.core.includes(note),
    inFreshStart: held.fresh === null ? null : held.fresh.has(note),
    before: look.files,
    after: held.after,
    clients: [...look.replicas].filter(([, notes]) => notes.has(note)).map(([name]) => name),
  };
}

/**
 * The lines that say what each writer whose replica differed from the core's lacks and holds
 * extra, and where those notes are.
 */
function replicaDetails(
  board: string,
  look: BoardLook,
  describe: (note: string) => NoteFacts,
): string[] {
  const core = new Set(look.core);
  return look.apart.flatMap((name) => {
    const replica = look.replicas.get(name) ?? new Set<string>();
    const lacks = look.core.filter((note) => !replica.has(note));
    const extra = [...replica].filter((note) => !core.has(note)).sort();
    return [
      `${name}'s replica of ${board} lacks ${lacks.length} notes the core holds and holds ${extra.length} the core lacks`,
      ...describeSome(lacks, describe).map((line) => `  lacks ${line}`),
      ...describeSome(extra, describe).map((line) => `  holds ${line}`),
    ];
  });
}

/**
 * After the run: every live replica agrees with the core, and a fresh start has every note a
 * writer was told was added. When one does not, `details` says where each note in question is:
 * a chunk, the crash journal, the core's board or a writer's replica.
 */
async function check(
  core: AppCore,
  start: () => Promise<AppCore>,
  boards: readonly string[],
  writers: readonly ChaosWriter[],
  kills: { board: number; vault: number },
  where: RunFiles,
): Promise<ChaosReport> {
  await dropDeadConnections(writers);
  const looks = new Map<string, BoardLook>();
  for (const board of boards) looks.set(board, await lookAt(core, board, writers, where));
  for (const writer of writers) writer.client?.close();
  await core.close();
  const closedFiles = new Map<string, BoardFiles>();
  for (const board of boards) {
    closedFiles.set(board, await readBoardFiles(where.root, where.journalFolder, board));
  }
  const missing: string[] = [];
  const disagreements: string[] = [];
  const details: string[] = [];
  for (const [board, look] of looks) {
    disagreements.push(...look.apart.map((name) => `${name} on ${board}`));
    details.push(
      ...replicaDetails(
        board,
        look,
        (note) =>
          factsOf(note, look, writers, { fresh: null, after: closedFiles.get(board) ?? null }),
      ),
    );
  }
  const fresh = await start();
  try {
    await fresh.reopenLast();
    for (const [board, look] of looks) {
      const onDisk = new Set(await coreNotes(fresh, board));
      const describe = (note: string) =>
        factsOf(note, look, writers, { fresh: onDisk, after: closedFiles.get(board) ?? null });
      const lost = writers.filter((each) => each.board === board)
        .flatMap((writer) => writer.acknowledged.filter((id) => !onDisk.has(id)));
      missing.push(...lost);
      details.push(...describeSome(lost, describe).map((line) => `missing ${line}`));
      const live = new Set(look.core);
      const onlyOnDisk = [...onDisk].filter((id) => !live.has(id));
      const onlyInCore = look.core.filter((id) => !onDisk.has(id));
      if (onlyOnDisk.length + onlyInCore.length > 0) {
        // The notes that differ are named, so a failing run says which writer's note it was.
        disagreements.push(
          `the disk and the core on ${board}: only on disk [${onlyOnDisk}], only in core [${onlyInCore}]`,
        );
        details.push(
          ...describeSome(onlyOnDisk, describe).map((line) => `only on disk ${line}`),
          ...describeSome(onlyInCore, describe).map((line) => `only in core ${line}`),
        );
      }
    }
  } finally {
    await fresh.close();
  }
  const acknowledged = writers.reduce((total, writer) => total + writer.acknowledged.length, 0);
  return { acknowledged, kills, missing, disagreements, details };
}

/**
 * The number after `flag` in `args`, or `fallback` when the flag is absent or no positive whole
 * number follows it.
 */
export function numberAfter(args: readonly string[], flag: string, fallback: number): number {
  const at = args.indexOf(flag);
  const value = at < 0 ? Number.NaN : Number(args[at + 1]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

if (import.meta.main) {
  // `--seconds` is how long the killer runs, `--seed` fixes which workers it kills and when, and
  // `--runs` repeats the run (each on the next seed) until one finds something wrong.
  const seconds = numberAfter(Deno.args, "--seconds", 60);
  const first = numberAfter(Deno.args, "--seed", Date.now() % 100_000);
  const runs = numberAfter(Deno.args, "--runs", 1);
  for (let run = 0; run < runs; run++) {
    const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-chaos-" }));
    try {
      const seed = first + run;
      const report = await runChaos(root, { ...SMALL_RUN, seconds, seed });
      Deno.stdout.writeSync(new TextEncoder().encode(`${JSON.stringify({ seed, ...report })}\n`));
      const sound = report.missing.length === 0 && report.disagreements.length === 0;
      Deno.exitCode = sound ? 0 : 1;
      if (!sound) break;
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  }
}
