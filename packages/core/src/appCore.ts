/**
 * @module
 *
 * The core: the app's one owner of vaults, windows, boards and agents, which the shell and the page reach over the Core API (ADR-0040).
 */
import { lastSessionCrash } from "./lastSession.ts";
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { InvalidOperationError, NotSupportedError } from "@notorious/validation/errors";
import {
  type AuthorFilter,
  type BoardAuthorUndoView,
  type BoardRestoreView,
  type CommandCall,
  MAX_THREAD_PAGE,
  MAX_THREAD_SUMMARY_BOARDS,
  type Playhead,
  type ThreadDiscardedView,
  type ThreadPageView,
  type ThreadStateView,
  type ThreadSummaryView,
  type WriterKind,
} from "@notorious/protocol";
import { type UnsavedChanges } from "@notorious/vault";
import { ExchangeRatesKeeper, ratesMayFetch } from "./exchangeRates.ts";
import { NO_EXCHANGE_RATES_SOURCE } from "./exchangeRatesPort.ts";
import { NO_RELEASE_SOURCE } from "./releasePort.ts";
import { UpdateCheck } from "./updateCheck.ts";
import { BoardPool, startBoardWorker } from "./boardPool.ts";
import { Supervisor } from "./supervisor.ts";
import { AttachedVault } from "./attachedVault.ts";
import { shippedNotes } from "./whatsNew.ts";
import { startSolvePool } from "./solveStart.ts";
import { writeResult } from "./writeResults.ts";
import { isNothing, restoreView } from "./boardRestore.ts";
import { planRuns } from "./planRuns.ts";
import { authorUndoSteps } from "./boardAuthorUndo.ts";
import {
  discardedBoard,
  type ReplayComparisonView,
  type ReplaySessionView,
  type ReplayTimelineView,
} from "./replayService.ts";
import { VaultThread } from "./vaultThread.ts";
import { VAULT_WORKER_GONE } from "./vaultRefusals.ts";
import type { McpGateway, ThreadDecision, ThreadMove } from "@notorious/mcp-gateway";
import { readPreferences } from "./preferences.ts";
import { lostVault } from "./lostVault.ts";
import { agentRunners, createAgentGateway } from "./agents.ts";
import { type ActivityFilter } from "./activityLog.ts";
import {
  type ActivityListing,
  APP_VERSION,
  boardMissing,
  DECIDED,
  FIRST_VAULT_NAME,
  IN_RECENTLY_DELETED,
  KEPT_CHANGING,
  KEPT_CHANGING_RESTORE,
  KEPT_CHANGING_UNDO,
  type PlannedChange,
  REPLICA_SETTING,
  SESSION_SETTING,
  stateOf,
  THREADS_NEWER,
  WHATS_NEW_SETTING,
} from "./appCoreTypes.ts";
import type { AppCoreOptions } from "./appCoreOptions.ts";
import { AppCoreBoards } from "./appCoreBoards.ts";

/**
 * The app's core.
 */
export class AppCore extends AppCoreBoards {
  /**
   * The built-in agent's gateway, made on first use with the runners an outside agent's gateway
   * has, so its sessions reach the same vaults, boards, threads and pictures.
   */
  protected override builtIn(): McpGateway {
    this.builtInGateway ??= createAgentGateway({
      // No thread tools: the run keeps its own thread, and a chat never posts to or reads another.
      ...agentRunners(this, false),
      builtIn: true,
      registry: this.registry,
    });
    return this.builtInGateway;
  }

  /**
   * Starts the board worker and reads this device's replica id, making one on first run.
   */
  static async start(options: AppCoreOptions, newId: () => string): Promise<AppCore> {
    const kept = await options.appState.getSetting(REPLICA_SETTING);
    const firstRun = typeof kept !== "string";
    const replica = typeof kept === "string" ? kept : newId();
    if (firstRun) await options.appState.setSetting(REPLICA_SETTING, replica);
    // A marker left by the last session means it ended without a clean exit (section 1).
    const marker = await options.appState.getSetting(SESSION_SETTING);
    const now = new Date().toISOString();
    // A core the host started again in the same run (#1273) reports nothing: the failure it
    // follows is in the host's crash log already, whatever its marker or `--restarted` say.
    const crash = options.restartedByHost === true ? null : lastSessionCrash({
      marker,
      closedByWindows: options.lastClosedByWindows === true,
      restarted: options.restartedByWindows === true,
      now,
    });
    const running = options.development === true ? null : now;
    await options.appState.setSetting(SESSION_SETTING, running);
    const boardWorker = options.boardWorker;
    const boards = await BoardPool.start(undefined, () => startBoardWorker(boardWorker));
    // The supervisor pings each board worker, restarts one that fails and stops one that
    // keeps failing (ADR-0032).
    const supervisor = new Supervisor();
    boards.supervise(supervisor);
    // Every restart and stop is a crash the log keeps, with what was done (#1272).
    supervisor.onCrash((error, did) => void options.crashLog?.record(error, did));
    // A session that ended without a clean exit had nothing left to log it: it is logged now.
    if (crash !== null) {
      await options.crashLog?.recordEnded(crash.startedAt, crash.restarted === true);
    }
    const core = new AppCore(options, boards, replica, startSolvePool());
    core.supervisor = supervisor;
    core.crash = crash;
    core.keepSecrets(options, newId);
    core.notes = options.notes === undefined ? await shippedNotes() : options.notes;
    // A first run has nothing new to tell: these notes count as seen.
    if (firstRun && core.notes !== null) {
      await options.appState.setSetting(WHATS_NEW_SETTING, core.notes.version);
    }
    if (firstRun) core.lostVault = await lostVault(options.defaultLocation, FIRST_VAULT_NAME);
    await core.plugins.load(options.appState, options.plugins);
    core.plugins.follow(boards, () => core.emit({ type: "app.changed" }));
    core.solve.follow(core.plugins.host, () => core.views.values());
    // The encryption plugin is on while an encrypted vault is open (ADR-0362).
    core.plugins.watchEncryption(() => core.anyEncrypted());
    const preferences = await readPreferences(options.appState);
    core.rates = await ExchangeRatesKeeper.open({
      file: options.exchangeRates?.file ?? null,
      source: options.exchangeRates?.source ?? NO_EXCHANGE_RATES_SOURCE,
      changed: (state) => core.ratesChanged(state),
    }, ratesMayFetch(core.plugins.host, preferences.exchangeRates === "on"));
    core.updateCheck = await UpdateCheck.open({
      source: options.releases ?? NO_RELEASE_SOURCE,
      settings: options.appState,
      current: APP_VERSION,
      open: async (page) => (await core.openLink(page)).shown,
      changed: () => core.emit({ type: "app.changed" }),
    }, preferences.updates === "on");
    return core;
  }

  /**
   * A page of a thread's messages, oldest first: the latest, or those just before the message
   * `before`, at most `limit` (and MAX_THREAD_PAGE).
   */
  async threadRead(
    thread: string,
    before: string | null,
    limit: number,
    vault: string | null,
  ): Promise<ThreadPageView> {
    const count = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, MAX_THREAD_PAGE)) : 1;
    return await (await this.agentVault(vault)).thread.readMessages(thread, before, count);
  }

  /**
   * The activity log as an agent reads it, in the vault on screen or the one its scope names:
   * the entries the filter matches, newest first, and the threads that changed the board.
   */
  async agentActivity(filter: ActivityFilter, vault: string | null): Promise<ActivityListing> {
    const attached = await this.agentVault(vault);
    return (await this.activityList(attached.id, filter)) ??
      { entries: [], threads: [], states: [] };
  }

  /**
   * Takes back everything thread `thread` changed, on every board of the vault it changed
   * (ADR-0055): the history worker plans each board from its history, and the plan runs as
   * the person's change, so it is checked, broadcast and undone like any other. A board whose
   * plan the board refuses, because it changed between the plan and the run, is planned and
   * run once more; a second refusal is reported for that board. Runs in the vault on screen,
   * or in `vault` when an agent's scope names one.
   */
  override discardThread(thread: string, vault: string | null): Promise<ThreadDiscardedView> {
    const attached = this.vaultIn(vault);
    return this.decideOne(attached, thread, async () => {
      await this.assertThreadsWritable(attached);
      // A thread already decided is refused by name before anything is planned (ADR-0058).
      const before = await attached.thread.getThread(thread);
      if (before !== null && before.state !== "open") {
        throw new InvalidOperationError({ message: DECIDED[before.state] });
      }
      // Agents still at work in the thread move to a new one before anything is planned, and
      // what they changed in it while moving is planned with the rest (ADR-0173).
      const landed = await this.moveAgentsOut(thread, "discarded");
      const boards: ThreadDiscardedView["boards"][number][] = [];
      const { present, removed } = await this.boardsOfThread(attached, thread, before, landed);
      for (const board of present) boards.push(await this.discardOn(attached, board, thread));
      // A board in Recently deleted cannot be planned; it holds the thread open (#826).
      for (const board of removed) {
        boards.push({ board, changes: 0, restored: 0, kept: 0, refused: IN_RECENTLY_DELETED });
      }
      // Only a discard every board took marks the thread; one a board refused can be tried again.
      if (boards.length > 0 && boards.every((board) => board.refused === null)) {
        await attached.thread.decideThread(thread, "discarded", Date.now());
      }
      const restored = boards.reduce((total, board) => total + board.restored, 0);
      const kept = boards.reduce((total, board) => total + board.kept, 0);
      return { thread, boards, restored, kept };
    });
  }

  /**
   * Accepts thread `thread`'s work (ADR-0058): its changes stay as they are and are no longer
   * offered to be discarded. Nothing on the boards changes. A thread already accepted is
   * answered as it stands; one whose work was discarded, or that changed nothing in the vault,
   * is refused by name. Runs in the vault on screen, or in `vault` when an agent's scope names
   * one.
   */
  override acceptThread(thread: string, vault: string | null): Promise<ThreadStateView> {
    const attached = this.vaultIn(vault);
    return this.decideOne(attached, thread, async () => {
      await this.assertThreadsWritable(attached);
      const before = await attached.thread.getThread(thread);
      if (before?.state === "discarded") {
        throw new InvalidOperationError({ message: DECIDED.discarded });
      }
      // Agents still at work in the thread move to a new one before the decision is kept, so
      // what they do next is not accepted with it unseen (ADR-0173).
      const landed = await this.moveAgentsOut(thread, "accepted");
      if (before?.state === "accepted") return stateOf(before);
      const { present, removed } = await this.boardsOfThread(attached, thread, before, landed);
      if (present.length + removed.length === 0) {
        throw new InvalidOperationError({ message: "that thread changed nothing in this vault" });
      }
      return stateOf(await attached.thread.decideThread(thread, "accepted", Date.now()));
    });
  }

  /**
   * Refuses a decision on a thread, by name and before anything is planned, while another device
   * has updated the vault's thread index past what this build reads (ADR-0308): a discard changes
   * the boards first and keeps the decision last, so a decision the index would refuse must not
   * get that far. The vault is asked now, not at its last health check.
   */
  protected async assertThreadsWritable(attached: AttachedVault): Promise<void> {
    const health = await attached.thread.health()
      .catch((error) => loggedFallback(error, attached.health, "core", ...VAULT_WORKER_GONE));
    attached.setHealth(health);
    if (attached.health.newerThreadIndex === true) {
      throw new NotSupportedError({ message: THREADS_NEWER });
    }
  }

  /**
   * Moves the agent sessions working in `thread` to a new thread before `decision` is planned
   * or kept (ADR-0173), so no change made after this lands in `thread`. Answers the boards those
   * sessions changed in `thread`, which the decision covers even when the activity stream has
   * not heard of the change yet; for a discard, the core's copy of each such board holds the
   * change first, since the plan is made from it. A move that fails is passed over, and the
   * decision runs as it would without agents.
   */
  protected async moveAgentsOut(thread: string, decision: ThreadDecision): Promise<string[]> {
    // Outside agents and the built-in one's runs move alike (#1441).
    const move = (sessions: Pick<McpGateway, "moveThread"> | null | undefined) =>
      sessions?.moveThread(thread, decision)
        .catch((error): ThreadMove | null => loggedFallback(error, null, "core"));
    const moved = await Promise.all([move(this.agentSessions), move(this.builtInGateway)]);
    const landed = moved.flatMap((each) => each?.landed ?? []);
    if (decision === "discarded") {
      await Promise.all(landed.map(async ({ board, seq }) => {
        // A board of no vault on screen has no view; the plan cannot read it either.
        const view = await this.view(board).catch((error) => loggedFallback(error, null, "core"));
        await view?.caughtUp(seq);
      }));
    }
    return landed.map((change) => change.board);
  }

  /**
   * Runs `decide` once every decision already asked for on `thread` in `attached` has
   * settled, so each one reads the state the one before it left (#824).
   */
  protected decideOne<T>(
    attached: AttachedVault,
    thread: string,
    decide: () => Promise<T>,
  ): Promise<T> {
    const key = `${attached.id}/${thread}`;
    // Each turn only ever settles well: it waits for its decision to settle, and the caller of
    // the decision hears it fail.
    const before = this.deciding.get(key) ?? Promise.resolve();
    const decision = before.then(decide);
    const settled = Promise.allSettled([decision]).then(() => {});
    this.deciding.set(key, settled);
    // The last decision on a thread forgets its turn once it settles, so the map stays small.
    void settled.then(() => {
      if (this.deciding.get(key) === settled) this.deciding.delete(key);
    });
    return decision;
  }

  /**
   * The boards of `attached` that thread `thread` changed: those its activity stream lists,
   * then those its own entry in the thread index keeps from before (#825). Boards still in the
   * vault's tree are `present`; those in this device's Recently deleted are `removed` (#826);
   * boards gone from both are left out. `landed` adds the boards agents changed in the thread
   * just before they moved out of it (ADR-0173).
   */
  protected async boardsOfThread(
    attached: AttachedVault,
    thread: string,
    entry: ThreadSummaryView | null,
    landed: readonly string[] = [],
  ): Promise<{ present: string[]; removed: string[] }> {
    const live = this.activity.get(attached.id)?.boardsOf(thread) ?? [];
    const boards = [...new Set([...live, ...(entry?.boards ?? []), ...landed])];
    const deleted = new Set(
      (await this.removals(attached)).flatMap((removal) =>
        removal.entries.flatMap((each) => each.documentId === null ? [] : [each.documentId])
      ),
    );
    const present = boards.filter((board) => attached.has(board));
    const removed = boards.filter((board) => !attached.has(board) && deleted.has(board));
    return {
      present: present.slice(0, MAX_THREAD_SUMMARY_BOARDS),
      removed: removed.slice(0, MAX_THREAD_SUMMARY_BOARDS),
    };
  }

  /**
   * Plans and runs taking `thread`'s work back off one board, planning once more when the
   * board changed between the plan and the run. The plan's further run (the tags of the blocks
   * it adds back, then their locks) runs once the first took, planned at the same change, so
   * the board lets it pass as the plan's own (#834). The answer names the tags and layers the
   * blocks added back come back without.
   */
  protected async discardOn(
    attached: AttachedVault,
    board: string,
    thread: string,
  ): Promise<ThreadDiscardedView["boards"][number]> {
    // The board's own history as the core's view of it holds it, which has every change the
    // board has sent; the vault's copy can be a batch behind. The change it reaches is read in
    // the same step, so the board can tell whether anything changed since (ADR-0172).
    let plannedAt = 0;
    const read = async () => {
      const view = await this.view(board);
      plannedAt = view.client.seq(board);
      return view.history();
    };
    let refused: string | null = null;
    let changes = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      const plan = await this.replay.discardPlan(board, attached.id, read, thread, {
        kind: "person",
        name: this.options.person,
      });
      const ran = await this.runPlan(board, plan.calls, plannedAt);
      refused = ran.refused;
      changes = plan.changes;
      if (refused === null) {
        // The first run took, so a refused further run is answered as it is: planning again
        // would find the blocks back and not put their tags on.
        const after = await this.runPlan(board, plan.afterwards, plannedAt);
        return { ...discardedBoard(board, plan), refused: after.refused };
      }
      // A stale plan is made again once the core holds the change that made it stale.
      if (ran.stale !== null) {
        refused = KEPT_CHANGING;
        await (await this.view(board)).caughtUp(ran.stale);
      }
    }
    return { board, changes, restored: 0, kept: 0, refused };
  }

  /**
   * Runs a plan's commands as the person, cut into runs the board takes, with the core vouching
   * for the pictures and files they put back (`planRuns.ts`, ADR-0404 §2); a registry that cannot
   * answer rejects before any of `calls` is sent. Each run is refused as
   * stale when a block it changes was changed after `plannedAt` (ADR-0172); answers why the
   * board refused one, or null when it took them all, and for a stale plan the change to wait
   * for. Agents' locks in the way are broken once, as a person may (the agent whose work goes
   * back is usually still holding the blocks it just changed); a person's lock is never
   * broken, and refuses the discard.
   */
  protected async runPlan(
    board: string,
    calls: readonly CommandCall[],
    plannedAt: number,
    note: string = DISCARD_NOTE,
    breakAgentLocks = true,
  ): Promise<{ refused: string | null; stale: number | null }> {
    const runs = await planRuns(this.vaultOfBoard(board)?.thread ?? null, calls);
    for (const run of runs) {
      const view = await this.view(board);
      let reply = await view.client.run(board, run.calls, note, null, plannedAt, run.grants);
      view.wrote(reply);
      if (breakAgentLocks && reply.type === "refused" && reply.code === "locked") {
        const agents = reply.locks.filter((lock) => lock.holder.kind === "agent");
        if (agents.length === reply.locks.length && agents.length > 0) {
          await view.client.breakLocks(board, agents.map((lock) => lock.block));
          reply = await view.client.run(board, run.calls, note, null, plannedAt, run.grants);
          view.wrote(reply);
        }
      }
      const result = writeResult(reply);
      if (!result.ok) {
        const stale = reply.type === "refused" && reply.code === "stale" ? reply.seq ?? 0 : null;
        return { refused: result.message, stale };
      }
      // The board answers before it sends the change; the next chunk, and the page reading
      // the board after the discard, see the change once it arrives.
      if (reply.type === "done" && reply.seq !== null) await view.caughtUp(reply.seq);
    }
    return { refused: null, stale: null };
  }

  /**
   * Plans, and when `run` is set also runs, putting `board` back as it was at `at` (#454,
   * ADR-0244): the history worker works out from the board's history, as the core's copy of the
   * board holds it, the commands that turn the board as it is into the board as it was, and they
   * run as the person's one change (or two, when tags, a link card's size or a changed block's
   * lock go back) with a note naming the point, so it is checked, broadcast and undone like any
   * edit. Nothing is run when the board already is as it was. A lock another writer holds on a block the restore
   * would change refuses it, with nothing changed; a plan the board finds stale, because it
   * changed between the plan and the run, is made again once, and a second time is refused.
   * Runs in the vault on screen, or in `vault` when an agent's scope names one.
   */
  override async restoreBoard(
    board: string,
    at: Playhead,
    vault: string | null,
    run: boolean,
  ): Promise<BoardRestoreView> {
    const person = { kind: "person" as const, name: this.options.person };
    return await this.planAndRun(board, vault, run, KEPT_CHANGING_RESTORE, {
      plan: (id, read) => this.replay.restorePlan(board, id, read, at, person),
      nothing: isNothing,
      view: (plan, restored, refused) => restoreView(board, plan, { restored, refused }),
    });
  }

  /**
   * Plans, and when `run` is set also runs, taking one author's changes on `board` since `since`
   * back off it (#456, ADR-0245), as `restoreBoard` does for a point: the history worker plans
   * it part by part, keeping every part another writer changed since, and the commands run as the
   * person's one change (or two, when tags, a link card's size or a changed block's lock go
   * back) with a note naming the author and the time, so it is checked, broadcast and undone like
   * any edit. Nothing is run when the author made no change in the span or all of it is already
   * changed by others. A lock another writer holds on
   * a block the undo would change refuses it, with nothing changed.
   */
  override async undoAuthor(
    board: string,
    author: { readonly kind: WriterKind; readonly name: string },
    since: number,
    vault: string | null,
    run: boolean,
    thread: string | null = null,
  ): Promise<BoardAuthorUndoView> {
    const how = authorUndoSteps(this.replay, this.contentGroups, this.options.person, thread);
    return await this.planAndRun(board, vault, run, KEPT_CHANGING_UNDO, how(board, author, since));
  }

  /**
   * Plans `board`'s change in the vault, and runs the plan when `run` is set: the commands as one
   * change by the person with the plan's note, then any further run. A plan the board finds stale
   * is made again once, and a second time is refused with `kept`. A lock another writer holds
   * refuses it (agents' locks are not broken), with nothing changed.
   */
  protected async planAndRun<Plan extends PlannedChange, View>(
    board: string,
    vault: string | null,
    run: boolean,
    kept: string,
    how: {
      readonly plan: (vault: string, read: () => Promise<Uint8Array>) => Promise<Plan>;
      readonly nothing: (plan: Plan) => boolean;
      readonly afterRun?: (plan: Plan) => Promise<unknown>;
      readonly view: (plan: Plan, done: boolean, refused: string | null) => View;
    },
  ): Promise<View> {
    const attached = this.vaultIn(vault);
    if (!attached.has(board)) throw boardMissing("no such board");
    let plannedAt = 0;
    const read = async () => {
      const view = await this.view(board);
      plannedAt = view.client.seq(board);
      return view.history();
    };
    let plan = await how.plan(attached.id, read);
    for (let attempt = 0;; attempt++) {
      if (!run || how.nothing(plan)) return how.view(plan, false, null);
      const ran = await this.runPlan(board, plan.calls, plannedAt, plan.note, false);
      if (ran.refused === null) {
        await how.afterRun?.(plan);
        // The main change took, so a refused further run is answered as it is.
        const after = await this.runPlan(board, plan.afterwards, plannedAt, plan.note, false);
        return how.view(plan, true, after.refused);
      }
      if (ran.stale === null) return how.view(plan, false, ran.refused);
      // A stale plan is made again once the core holds the change that made it stale.
      await (await this.view(board)).caughtUp(ran.stale);
      if (attempt === 1) return how.view(plan, false, kept);
      plan = await how.plan(attached.id, read);
    }
  }

  /**
   * Moves a replay's playhead; the frame goes to its `replay/<session>` topic.
   */
  replaySeek(session: string, at: Playhead, full: boolean): Promise<void> {
    return this.replay.seek(session, at, full);
  }

  /**
   * A page of a replay's timeline, optionally only one writer's changes, one thread's, or both.
   */
  replayTimeline(
    session: string,
    from: number,
    limit: number,
    author: AuthorFilter | null,
    thread: string | null = null,
  ): Promise<ReplayTimelineView> {
    return this.replay.timeline(session, from, limit, author, thread);
  }

  /**
   * How a replay's board differs between two playheads.
   */
  replayCompare(session: string, from: Playhead, to: Playhead): Promise<ReplayComparisonView> {
    return this.replay.compare(session, from, to);
  }

  /**
   * Closes a replay; closing one that is not open does nothing.
   */
  replayClose(session: string): Promise<void> {
    return this.replay.close(session);
  }

  /**
   * An open replay, for its topic's snapshot; null for one not open.
   */
  replaySnapshot(session: string): ReplaySessionView | null {
    return this.replay.snapshot(session);
  }

  /**
   * Starts a fresh worker for an attached vault and attaches its open boards to it, each board
   * worker sending every batch the old one had not saved (ADR-0032). One restart runs at a
   * time: a second asked for meanwhile waits for the first.
   */
  protected override restartVault(vault: AttachedVault): Promise<void> {
    vault.restart ??= this.replaceVaultWorker(vault).finally(() => (vault.restart = null));
    return vault.restart;
  }

  protected async replaceVaultWorker(vault: AttachedVault): Promise<void> {
    if (this.attached.get(vault.id) !== vault) return;
    // A conversion under way ends with the old worker and is carried on with the new one.
    this.encryptions?.cancel(vault.id);
    vault.thread.kill();
    vault.thread = await this.startVault(vault.record.path, false);
    void this.resumeEncryption(vault);
    // Each board is attached on its own: one whose board worker failed meanwhile opens again
    // from the fresh worker, and never keeps the boards after it on the old one (ADR-0317).
    for (const board of vault.boards) {
      if (!this.internalBoards.isOpen(board)) continue;
      await this.attachToVault(vault, board)
        .catch((error) => loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE));
    }
    vault.watchHealth();
    // A failure of the new worker counts against the same watch, so a crash never loops.
    vault.watchFailures();
  }

  /**
   * Tells each board's vault worker that the board worker which sent on its ports failed, so a
   * batch it had already sent is not taken in after the reload reads the vault (#3900). The
   * request is posted before this returns, so it comes before any load asked for afterwards.
   */
  protected override retireWriters(boards: readonly string[]): void {
    for (const board of boards) {
      const vault = this.vaultOfBoard(board);
      if (vault === null) continue;
      void vault.thread.retireBoard(board)
        .catch((error) => loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE));
    }
  }

  /**
   * Stops the board worker hosting `board` at once, as a crash would, and starts it again;
   * its boards reload from the vault worker. The tests use it.
   */
  crashBoardWorkerOf(board: string): Promise<readonly string[]> {
    return this.internalBoards.crashWorkerOf(board);
  }

  /**
   * Ends the board worker hosting `board` as its own failure would, without waiting: the
   * supervisor starts it again after its backoff and its boards reload from the vault worker,
   * each window told with `board.reloaded`. The benchmark that times a board's recovery (#1445)
   * and the tests use it.
   */
  failBoardWorkerOf(board: string): void {
    this.internalBoards.failWorkerOf(board);
  }

  /**
   * Connects an open board to its vault's worker running now: it loads the board, and the
   * board worker sends it every change past the state it loaded (ADR-0317).
   */
  protected override async attachToVault(vault: AttachedVault, board: string): Promise<void> {
    const changes = new MessageChannel();
    const state = await vault.thread.loadBoard(board, changes.port1);
    await this.internalBoards.reattach(board, changes.port2, state);
  }

  /**
   * Restarts the worker of the vault on screen as its failure would, losing nothing a board
   * worker still holds. The tests use it.
   */
  async restartVaultWorker(): Promise<void> {
    await this.restartVault(this.vaultIn(null));
  }

  /**
   * Saves the edits a vault could not save at its old place, now that it is open again (from
   * Locate, or its drive coming back). Edits that still don't save are kept for the next try.
   */
  protected override async carryOver(thread: VaultThread): Promise<void> {
    const changes = this.stranded.get(thread.manifestId);
    if (changes === undefined) return;
    this.stranded.delete(thread.manifestId);
    const left: UnsavedChanges[] = [];
    for (const change of changes) {
      await thread.merge(change)
        .catch((error) => left.push(loggedFallback(error, change, "core", ...VAULT_WORKER_GONE)));
    }
    if (left.length > 0) this.stranded.set(thread.manifestId, left);
  }

  /**
   * Lets an attached vault go: the person's views and the boards opened from it close, their
   * last changes saved by its worker before it stops. A vault that can't be reached or saved
   * never stops this: its unsaved edits are kept in memory until the same vault opens again.
   */
  protected override async detach(vault: AttachedVault): Promise<void> {
    // Taken out first, so nothing new reaches it while it closes, and its syncs stop.
    this.attached.delete(vault.id);
    this.leaving.set(vault.id, vault);
    void this.refreshSyncs();
    const closing = this.closeDetached(vault);
    // The await below hears the close fail; the set only waits for it to settle.
    const settled = Promise.allSettled([closing]).then(() => {});
    this.detaching.add(settled);
    try {
      await closing;
    } finally {
      this.leaving.delete(vault.id);
      this.detaching.delete(settled);
    }
  }

  /**
   * Waits until every vault being let go has saved its boards and stopped its worker. Opening a
   * vault waits for this first, and a test reading a vault from disk does too.
   */
  override async vaultsLetGo(): Promise<void> {
    // A detach that starts while these finish is waited for as well.
    while (this.detaching.size > 0) await Promise.all([...this.detaching]);
  }

  /**
   * Saves the last changes of a vault already taken out of the attached list, and stops its
   * worker.
   */
  protected async closeDetached(vault: AttachedVault): Promise<void> {
    this.encryptions?.cancel(vault.id);
    this.search.forgetVault(vault.id);
    await this.replay.closeVault(vault.id);
    clearTimeout(this.lingering.get(vault.id));
    this.lingering.delete(vault.id);
    vault.stop(this.supervisor);
    // A vault worker being replaced finishes first, so its boards close into the new one.
    await Promise.allSettled([vault.restart]);
    // The marks name the version on disk, so they are kept while the boards are still loaded.
    await this.lastLooked.settle(vault.id);
    const failing = vault.health.saveProblem !== null || vault.health.reach !== "ok";
    const boards = [...vault.boards];
    vault.boards.clear();
    for (const board of boards) {
      this.internalResidency.forget(board);
      this.summaryPorts.get(board)?.close();
      this.summaryPorts.delete(board);
      this.connections.forget(board);
      await this.closeView(board);
    }
    // Each board's last changes go to the vault worker, which saves them before it stops.
    let failed = false;
    for (const board of boards) {
      if (!this.internalBoards.isOpen(board)) continue;
      await this.internalBoards.closeBoard(board);
      await vault.thread.unloadBoard(board)
        .catch((error) => (failed = loggedFallback(error, true, "core", ...VAULT_WORKER_GONE)));
    }
    if (failed || failing) await this.strand(vault);
    await vault.thread.close().catch((error) =>
      loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE)
    );
  }

  /**
   * Keeps a vault's unsaved edits in memory, for the next time it opens in this session.
   */
  protected async strand(vault: AttachedVault): Promise<void> {
    const changes = await vault.thread.unsaved()
      .catch((error) => loggedFallback<UnsavedChanges[]>(error, [], "core", ...VAULT_WORKER_GONE));
    if (changes.length === 0) return;
    const earlier = this.stranded.get(vault.id) ?? [];
    this.stranded.set(vault.id, [...earlier, ...changes]);
  }

  /**
   * Saves every attached vault and stops the workers.
   */
  async close(): Promise<void> {
    this.painter?.stop();
    this.supervisor?.close();
    // The built-in agent's runs stop, and their sessions let go of their locks.
    this.agentRuns.stopAll();
    await this.builtInGateway?.closeAll();
    // Agents waiting to be let in are refused; nothing will be open for them.
    this.approvals.refuseAll();
    await this.render?.closeAll();
    this.images.refuseAll("the app is closing");
    for (const session of this.sessions.values()) session.shown = null;
    this.internalResidency.close();
    await this.replay.closeAll();
    this.contentViews.dispose();
    this.contentResidency.close();
    await this.contentPool.close();
    await this.search.close();
    await this.syncing?.close();
    for (const vault of [...this.attached.values()]) await this.detach(vault);
    await this.internalBoards.close();
    await this.rates?.close();
    await this.updateCheck?.close();
    await this.pool.close();
    // A clean exit clears the session marker, so the next start shows no crash toast.
    await this.options.appState.setSetting(SESSION_SETTING, null)
      .catch((error) => logFailure(error));
    this.codeMode.stop();
    // The crash log's last writes finish before the core is gone.
    await this.options.crashLog?.settled();
  }
}

/**
 * The note on the change that takes a thread's work back, as the timeline shows it.
 */
const DISCARD_NOTE = "Discarded a thread's work";
