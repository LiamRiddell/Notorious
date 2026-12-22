/**
 * @module
 *
 * The core host: the desktop's side of the core worker, with its answers to the core's requests, its crash handling, restarts and failures.
 */
import { assertMayStart, onRunaways } from "@notorious/protocol";
import { endCoreWorker, restartTheApp } from "./coreRunaways.ts";
import { check } from "@notorious/validation";
import { ATTACH_ANSWER, CRASH_READ_REQUEST, LIFETIME_SNAPSHOT } from "./coreHostMessages.ts";
import type { LifetimeCore } from "./appLifetime.ts";
import { developerStart } from "./unreleasedSwitch.ts";
import {
  type CoreStart,
  replyFailed,
  replyWith,
  SECRETS_FAILED,
  type Supervised,
  Supervisor,
  type WorkerMessage,
} from "@notorious/core";
import {
  InvalidOperationError,
  IOError,
  NotoriousError,
  NotSupportedError,
  TimeoutError,
  toNotoriousError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { logError, loggedFallback } from "@notorious/validation/errorReports";
import type { CoreRecoveryState } from "@notorious/protocol";
import {
  heldEventsAnswer,
  hold,
  REOPEN_POLL_MS,
  REOPEN_WAIT_MS,
  watchdogAction,
} from "./coreWatchdog.ts";
import { FolderDialog } from "./dialogThread.ts";
import { RatesFetcher } from "./ratesThread.ts";
import { ModelFetcher } from "./modelThread.ts";
import { CredentialStore } from "./credentialThread.ts";
import { StorageProbeFetcher } from "./storageProbeThread.ts";
import { syncStatusMessage, VaultSyncs, wardenOf } from "./vaultSyncs.ts";
import { EmbedPreviewFetcher } from "./embedPreviewThread.ts";
import { ReleaseFetcher } from "./updateThread.ts";
import {
  type AttachedVault,
  CORE_REPLY_MS,
  CORE_START_MS,
  CoreFailed,
  type CoreHostOptions,
  type CoreWorkerLike,
  NO_RENDER_REQUESTS,
  NO_WINDOW_REQUESTS,
  startCoreWorker,
} from "./coreHostTypes.ts";
import { CoreHostSession } from "./coreHostSession.ts";

/**
 * The running core worker, as the main thread talks to it.
 */
export class CoreHost extends CoreHostSession implements LifetimeCore {
  /**
   * Starts the core worker and waits until it is ready; throws CoreFailed when it fails to
   * start or takes longer than CORE_START_MS.
   */
  static async start(options: CoreHostOptions): Promise<CoreHost> {
    const dialog = options.dialog ?? new FolderDialog();
    const rates = options.rates ?? new RatesFetcher();
    const models = options.models ?? new ModelFetcher();
    // Each source is the app's own fenced worker unless a test gives one.
    const embeds = options.embedPreviews ?? new EmbedPreviewFetcher();
    const releases = options.releases ?? new ReleaseFetcher();
    const credentials = options.credentials ?? new CredentialStore();
    // On Linux a keyring may not be running: found out once, before the core is told whether it has
    // a credential store (#1462).
    if (credentials instanceof CredentialStore) await credentials.probe();
    const storageProbes = options.storageProbes ?? new StorageProbeFetcher();
    const storageSyncs = options.storageSyncs ?? new VaultSyncs();
    const host = new CoreHost(
      options.worker ?? startCoreWorker,
      dialog,
      rates,
      models,
      embeds,
      releases,
      credentials,
      storageProbes,
      storageSyncs,
      options.windows ?? NO_WINDOW_REQUESTS,
      options.renders ?? NO_RENDER_REQUESTS,
    );
    host.crashLog = options.crashLog ?? null;
    if (options.restartApp !== undefined) host.restartApp = options.restartApp;
    host.forgetRunaways = onRunaways((error) => host.escalate(error));
    host.appFolder = options.appFolder;
    await host.internalStart({
      type: "start",
      appFolder: options.appFolder,
      person: options.person,
      home: options.home,
      folderDialog: dialog.available,
      links: dialog.linksAvailable === true,
      exchangeRates: rates.available,
      models: models.available,
      embedPreviews: embeds.available,
      releases: releases.available,
      credentials: credentials.available,
      storageProbes: storageProbes.available,
      storageSyncs: storageSyncs.available,
      windows: host.windows.available,
      renders: host.renders.available,
      build: options.build,
      agentPort: options.agentPort,
      ...developerStart(options),
      ...(options.closedByWindows === true ? { closedByWindows: true } : {}),
      ...(options.restartedByWindows === true ? { restartedByWindows: true } : {}),
      ...(options.platform === undefined ? {} : { platform: options.platform }),
    });
    // The watchdog starts once the core has: a core that cannot start at all is the app's to say.
    const watchdog = options.watchdog ?? (options.worker === undefined ? {} : false);
    if (watchdog !== false) host.supervise(new Supervisor(watchdog.clock));
    return host;
  }

  /**
   * Runs the folder dialog, the save dialog or File Explorer for the core and answers it.
   */
  protected override async dialogFor(
    message: Extract<
      WorkerMessage,
      { type: "dialog.choose" | "dialog.show" | "dialog.save" | "dialog.open" }
    >,
  ): Promise<void> {
    try {
      // A link goes to the host's link opener; a system without one refuses it by name.
      if (message.type === "dialog.open") {
        const open = this.dialog.open;
        if (open === undefined || this.dialog.linksAvailable === false) {
          throw new NotSupportedError({ message: "links can't be opened from here" });
        }
        this.send(replyWith(message.id, await open.call(this.dialog, message.url)));
        return;
      }
      // The three dialogs share one answer: the folder, the file or whether it was shown.
      const value = message.type === "dialog.choose"
        ? await this.dialog.choose({ title: message.title, startIn: message.startIn })
        : message.type === "dialog.save"
        ? await this.dialog.save({
          title: message.title,
          startIn: message.startIn,
          fileName: message.fileName,
          extension: message.extension,
          typeName: message.typeName,
        })
        : await this.dialog.show(message.path);
      this.send(replyWith(message.id, value));
    } catch (error) {
      this.send(replyFailed(message.id, error));
    }
  }

  /**
   * Asks the free space of an export folder's drive for the core and answers it, null where the
   * dialog cannot ask it (#1381).
   */
  protected override async spaceFor(id: number, folder: string): Promise<void> {
    try {
      this.send(replyWith(id, await this.dialog.freeSpace?.(folder) ?? null));
    } catch (error) {
      this.send(replyFailed(id, error));
    }
  }

  /**
   * Fetches the day's exchange rates for the core and answers it; the core reads them.
   */
  protected override async ratesFor(id: number): Promise<void> {
    try {
      this.send(replyWith(id, await this.rates.latest()));
    } catch (error) {
      this.send(replyFailed(id, error));
    }
  }

  /**
   * Learns the latest release for the core's update check and answers it; the core reads it
   * (#1203, ADR-0313).
   */
  protected override async releaseFor(id: number): Promise<void> {
    try {
      this.send(replyWith(id, await this.releases.latest()));
    } catch (error) {
      this.send(replyFailed(id, error));
    }
  }

  /**
   * Fetches the title and thumbnail of a video link for the core and answers it; the core reads
   * them (#182, ADR-0268).
   */
  protected async embedPreviewFor(
    message: Extract<WorkerMessage, { type: "embed.preview" }>,
  ): Promise<void> {
    try {
      this.send(replyWith(message.id, await this.embeds.fetch(message.provider, message.video)));
    } catch (error) {
      this.send(replyFailed(message.id, error));
    }
  }

  /**
   * Fetches a web page's preview for the core and answers it; the core reads it again (ADR-0433).
   */
  protected override async previewFor(
    message: Extract<WorkerMessage, { type: "embed.preview" | "link.preview" }>,
  ): Promise<void> {
    if (message.type === "embed.preview") return await this.embedPreviewFor(message);
    try {
      this.send(replyWith(message.id, await this.links.fetch(message.href)));
    } catch (error) {
      this.send(replyFailed(message.id, error));
    }
  }

  /**
   * Opens a vault in a window of its own, or brings forward the window that holds it, and answers
   * the core with what was done or the fixed reason it was not (#246, ADR-0269).
   */
  protected override async windowFor(
    message: Extract<WorkerMessage, { type: "window.open_vault" }>,
  ): Promise<void> {
    try {
      const outcome = await this.windows.open({ vault: message.vault, path: message.path });
      this.send(replyWith(message.id, outcome));
    } catch (error) {
      this.send(replyFailed(message.id, error));
    }
  }

  /**
   * Opens or closes a hidden render window for the core and answers it with what was done or the
   * fixed reason it was not (#564, ADR-0273).
   */
  protected override async renderFor(
    message: Extract<WorkerMessage, { type: "render.open" | "render.close" }>,
  ): Promise<void> {
    try {
      if (message.type === "render.close") {
        await this.renders.close(message.window);
        this.send(replyWith(message.id, null));
      } else {
        this.send(replyWith(message.id, await this.renders.open(message.window)));
      }
    } catch (error) {
      this.send(replyFailed(message.id, error));
    }
  }

  /**
   * Tells the core the shell closed a render window on its own (a crash, the system), so the
   * pictures waiting on it are refused at once.
   */
  renderClosed(window: string): void {
    if (/^render-[0-9]{1,9}$/.test(window)) this.send({ type: "render.closed", window });
  }

  /**
   * Tells the core whether the system is saving power, so it paints no previews in the
   * background while it is (#160, ADR-0280).
   */
  announcePower(saving: boolean): void {
    this.power = saving;
    this.send({ type: "power.saving", saving });
  }

  /**
   * Tells the core which vaults other windows hold and whether one more window can open.
   */
  announceWindows(
    state: { readonly canOpen: boolean; readonly elsewhere: readonly string[] },
  ): void {
    this.windowState = { canOpen: state.canOpen, elsewhere: [...state.elsewhere] };
    this.send({ type: "windows.changed", ...this.windowState });
  }

  /**
   * Keeps, reads or deletes a secret for the core and answers it: null once kept or deleted, the
   * secret or null for a read. A failure is answered with the one fixed sentence and logged here
   * by its kind; the worker's words, which could hold what it was handed, never reach the core.
   */
  protected override async secretFor(
    message: Extract<WorkerMessage, { type: "secret.put" | "secret.get" | "secret.remove" }>,
  ): Promise<void> {
    try {
      const value = message.type === "secret.get"
        ? await this.credentials.get(message.target)
        : message.type === "secret.put"
        ? await this.credentials.put(message.target, message.secret)
        : await this.credentials.remove(message.target);
      this.send(replyWith(message.id, value ?? null));
    } catch (error) {
      // The credential store fails with errors of ours, whose words are fixed; anything else is
      // logged by its kind alone, since its words could hold the secret it was handed.
      logError(
        error instanceof NotoriousError ? error : new UnexpectedError({
          message: "the credential store failed in a way it never should",
          part: "shell",
          context: { kind: (error instanceof Error ? error.name : typeof error).slice(0, 40) },
        }),
      );
      this.send(replyFailed(message.id, new IOError({ message: SECRETS_FAILED, part: "shell" })));
    }
  }

  /**
   * Tests a storage backend for the core and answers with its outcome, which holds no credential
   * (#1424). The prober never rejects.
   */
  protected override async storageProbeFor(
    message: Extract<WorkerMessage, { type: "storage.probe" }>,
  ): Promise<void> {
    const outcome = await this.storageProbes.probe(message.backend);
    this.send(replyWith(message.id, outcome));
  }

  /**
   * Starts or stops a vault's sync to a backend for the core (#1424) and answers when it has.
   * Each status the sync worker tells goes to the core; a worker that refuses to start is answered
   * with its typed error, whose words hold no credential and no key.
   */
  protected override async storageSyncFor(
    message: Extract<WorkerMessage, { type: "storage.sync.start" | "storage.sync.stop" }>,
    ports: readonly MessagePort[],
  ): Promise<void> {
    try {
      if (message.type === "storage.sync.stop") {
        await this.storageSyncs.stop(message.backend);
      } else {
        const { vault, folder, backend, settings, key } = message;
        await this.storageSyncs.start(
          { vault, folder, backend, settings, key, ...wardenOf(ports) },
          this.appFolder,
          (from, status) => this.send(syncStatusMessage(from, status)),
        );
      }
      this.send(replyWith(message.id, null));
    } catch (error) {
      this.send(replyFailed(message.id, toNotoriousError(error, "shell")));
    }
  }

  protected override answered(id: number, ok: boolean, value: unknown, why: string): void {
    const waiting = this.waiting.get(id);
    if (waiting === undefined) return;
    this.waiting.delete(id);
    clearTimeout(waiting.timer);
    if (ok) waiting.resolve(value);
    else {waiting.reject(
        new InvalidOperationError({
          code: "core.refused",
          message: why === "" ? "the core could not do it" : why,
        }),
      );}
  }

  /**
   * The answer to the page's `app.crash.read` from the host's own crash log, or null for any
   * other message or when the host keeps no log.
   */
  protected override async readCrashLog(message: unknown): Promise<unknown> {
    const read = check(CRASH_READ_REQUEST, message);
    if (this.crashLog === null || !read.ok) return null;
    const { id, method, params } = read.value;
    if (method !== "command.run" || params.command !== "app.crash.read") return null;
    return { type: "reply", id, ok: true, value: await this.crashLog.readSinceSeen() };
  }

  /**
   * The error a request is refused with once the core has failed: `why`, caused by the core's
   * own typed error when it said one.
   */
  protected override internalFailure(why: string): CoreFailed {
    return new CoreFailed(why, this.failedWith === null ? {} : { cause: this.failedWith });
  }

  /**
   * The core worker failed: before the watchdog watches (a core still starting, or a host with
   * none) it stays failed; once it watches, the failure goes to the watchdog, and a failure of a
   * core being started again ends that attempt.
   */
  protected override lost(why: string, error: NotoriousError | null): void {
    if (this.internalFailed !== null) return;
    if (this.attempt !== null) {
      this.attempt(why, error);
      return;
    }
    // Between two attempts no core runs, so nothing more can fail.
    if (this.back !== null) return;
    if (this.reportFailure === null) {
      this.fail(why, error);
      return;
    }
    this.crashed(why, error);
  }

  /**
   * A running core failed: it is ended and every waiting request answered, then the watchdog
   * starts it again, or, for a fatal error whose recovery is not a restart, it is left stopped.
   */
  protected crashed(why: string, error: NotoriousError | null): void {
    const failure = new UnexpectedError({
      code: "core.crashed",
      message: why,
      ...(error === null ? {} : { cause: error }),
    });
    this.beginRestart(failure);
    const action = watchdogAction(error);
    if (action === "restart") {
      // The watchdog logs it, records it and starts the core again, or stops it for good.
      this.reportFailure?.(failure);
      return;
    }
    logError(failure);
    if (action === "restart-app" && error !== null) {
      this.escalate(error);
      return;
    }
    void this.crashLog?.record(failure, "stopped");
    this.stopForGood(why, failure);
  }

  /**
   * The app holds work it cannot stop (ADR-0451): once, the app is started again or the core is
   * left stopped (coreRunaways.ts).
   */
  protected escalate(error: NotoriousError): void {
    if (this.escalated) return;
    this.escalated = true;
    void restartTheApp(
      error,
      this.crashLog,
      this.restartApp,
      (why, cause) => this.stopForGood(why, cause),
    );
  }

  /**
   * Starts supervising the core once it has started (#1273): pings each second, a restart after
   * a failure or three silent seconds, and a stop after three failures in a minute. Each restart
   * and the stop are written to the crash log.
   */
  protected supervise(supervisor: Supervisor): void {
    this.supervisor = supervisor;
    supervisor.onCrash((error, did) => {
      if (did === "stopped") this.failedWith = error;
      void this.crashLog?.record(error, did === "stopped" ? "stopped" : "restart-core");
    });
    this.watch(supervisor);
  }

  /**
   * Has the supervisor watch the core as one unit, afresh: a core started again by the person
   * starts with no failures counted.
   */
  protected watch(supervisor: Supervisor): void {
    const unit: Supervised = {
      name: "the core",
      stoppedCode: "core.stopped",
      ping: (timeoutMs) => this.internalPing(timeoutMs),
      restart: () => this.restartWorker(),
      stop: () => this.stopForGood("the core failed too often and was stopped", null),
    };
    this.unit = unit;
    this.reportFailure = supervisor.watch(unit);
  }

  /**
   * Asks the core whether it still answers. A core that stays silent for `timeoutMs` is ended
   * here, and the watchdog is told it was silent. A core heard from while the ping waited is
   * working through one long task, such as a run of 10,000 calls, and is left to finish (#1436).
   */
  protected async internalPing(timeoutMs: number): Promise<void> {
    const asked = performance.now();
    try {
      await this.request({ type: "core.ping", id: this.nextId++ }, timeoutMs, true);
    } catch (error) {
      // A core that failed meanwhile is already being handled.
      if (this.back !== null || this.internalFailed !== null) throw error;
      if (this.lastHeard >= asked) return;
      const silent = new TimeoutError({
        code: "core.silent",
        message: `the core did not answer for ${timeoutMs / 1_000} seconds`,
        context: { waitedMs: timeoutMs },
      });
      this.beginRestart(silent);
      throw silent;
    }
  }

  /**
   * The core is gone until the watchdog has a new one: the worker is ended, every waiting request
   * answered, every request from outside held, and the listeners told it restarts.
   */
  protected beginRestart(cause: NotoriousError): void {
    if (this.back !== null) return;
    this.back = hold();
    this.endWorker();
    this.settleWaiting(cause);
    this.tell("restarting");
  }

  /**
   * Ends the current worker; one that will not end is logged, and replaced all the same.
   */
  protected endWorker(): void {
    this.relay.stopAll();
    endCoreWorker(this.worker);
  }

  /**
   * Answers every request waiting on a core that is gone: a wait for events with the watchdog's
   * word that the core restarts, so the page shows it calmly, and anything else refused with
   * why, so it can be asked again.
   */
  protected settleWaiting(cause: NotoriousError): void {
    for (const [id, waiting] of this.waiting) {
      clearTimeout(waiting.timer);
      this.waiting.delete(id);
      if ("cursor" in waiting) waiting.resolve(heldEventsAnswer(waiting.cursor, "restarting"));
      else waiting.reject(new CoreFailed("the core restarted before it answered", { cause }));
    }
  }

  /**
   * One attempt to start the core again: a new worker, started as the first was, then told the
   * host's state, every window attached again and the first window's vault reopened. Rejects with
   * why when the new core fails meanwhile, which the watchdog counts as another failure.
   */
  protected async restartWorker(): Promise<void> {
    const start = this.startMessage;
    if (this.internalFailed !== null || start === null) return;
    // The turns of the core that stopped end here, so the new core's turn ids never meet them.
    this.relay.stopAll();
    const failed = new Promise<never>((_resolve, reject) => {
      this.attempt = (why, error) => {
        this.attempt = null;
        this.endWorker();
        const failure = new UnexpectedError({
          code: "core.crashed",
          message: why,
          ...(error === null ? {} : { cause: error }),
        });
        this.settleWaiting(failure);
        reject(failure);
      };
    });
    // Each step below races it, so a rejection nobody waits on is not left unhandled. It rejects
    // only with the crash made above; anything else would be a fault, and is logged.
    failed.catch((error) => loggedFallback(error, undefined, "core", UnexpectedError));
    try {
      // While more cores that would not stop run on than the host tolerates, it starts no other,
      // and the error's recovery is to restart the app (ADR-0451).
      assertMayStart("core");
      const worker = this.startWorker();
      this.worker = worker;
      this.wire(worker);
      await Promise.race([this.begin(worker, { ...start, restarted: true }, failed), failed]);
      await Promise.race([this.catchUp(), failed]);
    } finally {
      this.attempt = null;
    }
    this.back?.release();
    this.back = null;
    this.recoveries.recovered();
    this.tell("recovered");
  }

  /**
   * Sends a new worker its start and waits for it to be ready, at most CORE_START_MS.
   */
  protected begin(worker: CoreWorkerLike, start: CoreStart, failed: Promise<never>): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.lost(`the core did not start again within ${CORE_START_MS / 1_000} seconds`, null);
      }, CORE_START_MS);
      // The attempt failing ends the wait; the failure itself is the attempt's to report.
      failed.catch((error) => {
        clearTimeout(timer);
        return loggedFallback(error, undefined, "core", UnexpectedError);
      });
      this.ready = (endpoint) => {
        clearTimeout(timer);
        this.internalAgentEndpoint = endpoint;
        resolve();
      };
      try {
        worker.postMessage(start);
      } catch (error) {
        this.lost(error instanceof Error ? error.message : "the core could not be reached", null);
      }
    });
  }

  /**
   * Tells a new core what the old one knew from the host: whether the system saves power, the
   * windows' state, and every window beyond the first; then waits for the vault the first window
   * showed to open again.
   */
  protected async catchUp(): Promise<void> {
    if (this.power !== null) this.send({ type: "power.saving", saving: this.power }, true);
    if (this.windowState !== null) {
      this.send({ type: "windows.changed", ...this.windowState }, true);
    }
    for (const [window, attached] of [...this.attached]) await this.reattach(window, attached);
    await this.reopened();
  }

  /**
   * Attaches a window beyond the first to the new core. One it refuses (its vault was moved
   * meanwhile) is forgotten and logged: its page's requests are then refused as a window gone.
   */
  protected async reattach(window: string, attached: AttachedVault): Promise<void> {
    const answer = await this.request(
      { type: "window.attach", id: this.nextId++, window, ...attached },
      CORE_START_MS,
      true,
    ).catch((error: unknown) => {
      // The attempt failed: the window is attached on the next one.
      if (this.attempt === null) throw error;
      return error;
    });
    const read = check(ATTACH_ANSWER, answer);
    if (read.ok && read.value.ok) return;
    this.attached.delete(window);
    logError(new CoreFailed(`a window could not be attached again`, { cause: answer }));
  }

  /**
   * Waits, at most REOPEN_WAIT_MS, until the new core has reopened the vault the first window
   * showed, so its page follows the vault, not the launch screen.
   */
  protected async reopened(): Promise<void> {
    const until = performance.now() + REOPEN_WAIT_MS;
    while (performance.now() < until) {
      const answer = await this.request(
        { type: "core.snapshot", id: this.nextId++ },
        CORE_REPLY_MS,
        true,
      );
      const read = check(LIFETIME_SNAPSHOT, answer);
      if (!read.ok || (read.value.opening ?? null) === null) return;
      await new Promise((done) => setTimeout(done, REOPEN_POLL_MS));
    }
  }

  /**
   * Leaves the core stopped: the watchdog stops watching it, every held request is answered, each
   * page is told on its next wait and shows the crash screen, and the listeners are told.
   */
  protected stopForGood(why: string, error: NotoriousError | null): void {
    if (this.internalFailed !== null) return;
    if (this.unit !== null) this.supervisor?.unwatch(this.unit);
    this.reportFailure = null;
    this.stoppedByWatchdog = true;
    this.recoveries.stopped();
    this.fail(why, error, true);
    this.tell("stopped");
  }

  /**
   * The person's Reload on a core the watchdog left stopped: one more start, watched afresh when
   * it comes back, and left stopped again when it does not. Two windows reloading at once share
   * the one start.
   */
  protected override async restartForPerson(): Promise<void> {
    const supervisor = this.supervisor;
    if (!this.stoppedByWatchdog || supervisor === null || this.closed) return;
    this.personRestart ??= this.startAgain(supervisor).finally(() => {
      this.personRestart = null;
    });
    await this.personRestart;
  }

  /**
   * Starts a stopped core once more for the person.
   */
  protected async startAgain(supervisor: Supervisor): Promise<void> {
    this.stoppedByWatchdog = false;
    this.internalFailed = null;
    this.failedWith = null;
    this.back = hold();
    this.tell("restarting");
    try {
      await this.restartWorker();
      this.watch(supervisor);
    } catch (error) {
      const failure = toNotoriousError(error, "core");
      logError(failure);
      void this.crashLog?.record(failure, "stopped");
      this.stopForGood("the core could not start again", failure);
    }
  }

  /**
   * Tells each recovery listener; one that throws is logged, never the end of the recovery.
   */
  protected tell(state: CoreRecoveryState): void {
    for (const listener of [...this.recoveryListeners]) {
      try {
        listener(state);
      } catch (error) {
        logError(toNotoriousError(error, "process"));
      }
    }
  }

  /**
   * The core stopped answering for good: every waiting request is answered with why, once, and
   * every held one released to be refused. Logged and written to the crash log here unless the
   * watchdog already did (`logged`).
   */
  protected override fail(why: string, error: NotoriousError | null = null, logged = false): void {
    if (this.internalFailed !== null) return;
    // A core being started again is ended with the rest.
    this.attempt?.(why, null);
    this.internalFailed = why;
    this.failedWith = error;
    if (!logged && why !== "the core has closed") {
      const failure = this.internalFailure(why);
      logError(failure);
      // A host without a watchdog restarts nothing, so nothing was done.
      void this.crashLog?.record(failure, "none");
    }
    this.back?.release();
    this.back = null;
    for (const [id, waiting] of this.waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(this.internalFailure(why));
      this.waiting.delete(id);
    }
    for (const listener of [...this.failureListeners]) listener(why);
    this.failureListeners.clear();
  }
}
