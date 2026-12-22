/**
 * @module
 *
 * The core host's start, windows, closing, requests and messages to and from the core.
 */
import { coreErrorReply } from "@notorious/protocol";
import { check } from "@notorious/validation";
import {
  ATTACH_ANSWER,
  CLOSE_CHECK,
  FENCE,
  HOST_EVENT,
  LIFETIME_SNAPSHOT,
  PAGE_ID,
} from "./coreHostMessages.ts";
import {
  type CoreFence,
  type CoreStart,
  DIALOG_TIMEOUT_MS,
  type HostMessage,
  isWindowName,
  readWorkerMessage,
  SessionRefusal,
  type WorkerMessage,
} from "@notorious/core";
import { NotoriousError } from "@notorious/validation/errors";
import { logError, loggedFallback } from "@notorious/validation/errorReports";
import type { CoreRecoveryState } from "@notorious/protocol";
import { FIRST_WINDOW, heldEventsAnswer, withRecovery } from "./coreWatchdog.ts";
import {
  CORE_CLOSE_MS,
  CORE_REPLY_MS,
  CORE_START_MS,
  CoreFailed,
  type CoreWorkerLike,
  PAGE_WAIT_MS,
} from "./coreHostTypes.ts";
import { CoreHostState } from "./coreHostState.ts";
import { wireError } from "./coreHostTypes.ts";

/**
 * The core host's start, windows, closing, requests and messages to and from the core.
 */
export abstract class CoreHostSession extends CoreHostState {
  protected abstract answered(id: number, ok: boolean, value: unknown, why: string): void;
  protected abstract dialogFor(
    message: Extract<
      WorkerMessage,
      { type: "dialog.choose" | "dialog.show" | "dialog.save" | "dialog.open" }
    >,
  ): Promise<void>;
  protected abstract fail(why: string, error?: NotoriousError | null, logged?: boolean): void;
  protected abstract internalFailure(why: string): CoreFailed;
  protected abstract lost(why: string, error: NotoriousError | null): void;
  protected abstract previewFor(
    message: Extract<WorkerMessage, { type: "embed.preview" | "link.preview" }>,
  ): Promise<void>;
  protected abstract ratesFor(id: number): Promise<void>;
  protected abstract readCrashLog(message: unknown): Promise<unknown>;
  protected abstract releaseFor(id: number): Promise<void>;
  protected abstract renderFor(
    message: Extract<WorkerMessage, { type: "render.open" | "render.close" }>,
  ): Promise<void>;
  protected abstract restartForPerson(): Promise<void>;
  protected abstract secretFor(
    message: Extract<WorkerMessage, { type: "secret.put" | "secret.get" | "secret.remove" }>,
  ): Promise<void>;
  protected abstract spaceFor(id: number, folder: string): Promise<void>;
  protected abstract storageProbeFor(
    message: Extract<WorkerMessage, { type: "storage.probe" }>,
  ): Promise<void>;
  protected abstract storageSyncFor(
    message: Extract<WorkerMessage, { type: "storage.sync.start" | "storage.sync.stop" }>,
    ports: readonly MessagePort[],
  ): Promise<void>;
  protected abstract windowFor(
    message: Extract<WorkerMessage, { type: "window.open_vault" }>,
  ): Promise<void>;

  /**
   * Listens to one core worker. A worker the host has since replaced is no longer heard.
   */
  protected override wire(worker: CoreWorkerLike): void {
    const current = () => this.worker === worker;
    worker.onmessage = (event) => {
      if (!current()) return;
      this.lastHeard = performance.now();
      this.internalReceive(event.data, event.ports);
    };
    worker.onmessageerror = () => {
      if (current()) this.lost("a message from the core could not be read", null);
    };
    worker.onerror = (event) => {
      // Handled here, so the error does not end the whole app: the watchdog acts instead.
      event.preventDefault();
      if (current()) this.lost(`the core stopped: ${event.message}`, null);
    };
  }

  protected internalStart(start: CoreStart): Promise<void> {
    this.startMessage = start;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(`the core did not start within ${CORE_START_MS / 1_000} seconds`);
      }, CORE_START_MS);
      this.ready = (endpoint) => {
        clearTimeout(timer);
        this.internalAgentEndpoint = endpoint;
        resolve();
      };
      this.failureListeners.add((why) => {
        clearTimeout(timer);
        reject(this.internalFailure(why));
      });
      this.worker.postMessage(start);
    });
  }

  /**
   * Where agents connect, or null when the core serves no agent endpoint.
   */
  get agentEndpoint(): string | null {
    return this.internalAgentEndpoint;
  }

  /**
   * Why the core stopped answering, or null while it runs.
   */
  get failed(): string | null {
    return this.internalFailed;
  }

  /**
   * The typed error the core failed with, as the watchdog and the crash screen read it, or null
   * while it runs (ADR-0321).
   */
  get failure(): CoreFailed | null {
    return this.internalFailed === null ? null : this.internalFailure(this.internalFailed);
  }

  /**
   * Calls `listener` once with the reason when the core fails.
   */
  onFailure(listener: (why: string) => void): () => void {
    if (this.internalFailed !== null) {
      listener(this.internalFailed);
      return () => {};
    }
    this.failureListeners.add(listener);
    return () => this.failureListeners.delete(listener);
  }

  /**
   * Forwards one Core API message from the page and answers the core's reply. When the core
   * has failed, the reply says so with `unavailable`, at once.
   */
  async receive(message: unknown, window?: string): Promise<unknown> {
    // The crash screen reads the crash log from the host while the core cannot answer.
    const fromLog = this.internalFailed === null ? null : await this.readCrashLog(message);
    if (fromLog !== null) return fromLog;
    try {
      // A name the core would not read is refused here, not waited on.
      if (window !== undefined && !isWindowName(window)) throw new SessionRefusal("window_gone");
      // A folder dialog may stay open for DIALOG_TIMEOUT_MS while the person chooses.
      return await this.request(
        {
          type: "page.request",
          id: this.nextId++,
          message,
          ...(window === undefined ? {} : { window }),
        },
        DIALOG_TIMEOUT_MS + CORE_REPLY_MS,
      );
    } catch (error) {
      const read = check(PAGE_ID, message);
      const why = error instanceof Error ? error.message : "the core is not answering";
      return coreErrorReply(read.ok ? read.value.id : 0, "unavailable", why);
    }
  }

  /**
   * Waits for the page's next events from the core; rejects at once when the core has failed.
   * While the core restarts it waits for the new one; once it is back, each window's next wait
   * is answered as a page that must follow its topics again, with the word `recovered`, and once
   * the watchdog left it stopped, with `stopped` (#1273). A page starting out (`-1`) on a core
   * the watchdog stopped is the person's Reload, which starts the core once more.
   */
  async next(cursor: unknown, window?: string): Promise<unknown> {
    if (window !== undefined && !isWindowName(window)) throw new SessionRefusal("window_gone");
    const name = window ?? FIRST_WINDOW;
    // A page starting out follows everything anyway: it has nothing to be told of the past, only
    // what its own Reload brings about.
    if (cursor === -1) {
      this.recoveries.seen(name);
      await this.restartForPerson();
    }
    while (this.back !== null) await this.back.promise;
    const word = this.recoveries.take(name);
    if (word === "stopped") return heldEventsAnswer(cursor, "stopped");
    const answer = await this.request({
      type: "page.next",
      id: this.nextId++,
      // A cursor the new core cannot read tells it the page starts over, so it follows again.
      cursor: word === "recovered" ? null : cursor,
      ...(window === undefined ? {} : { window }),
    }, PAGE_WAIT_MS);
    return word === "recovered" ? withRecovery(answer, "recovered") : answer;
  }

  /**
   * Calls `listener` each time the watchdog starts the core again, has it back, or leaves it
   * stopped; answers the function that stops listening.
   */
  onRecovery(listener: (state: CoreRecoveryState) => void): () => void {
    this.recoveryListeners.add(listener);
    return () => this.recoveryListeners.delete(listener);
  }

  /**
   * Asks the core to give a window beyond the first its session on a vault (#246, ADR-0271).
   * Answers the core's word: attached, or one fixed reason it was not. A core that has failed, or
   * answers something unreadable, is a failed open.
   */
  async attachWindow(
    window: string,
    vault: string,
    path: string,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
    try {
      // What the core would not read is refused here, not waited on for a minute.
      if (!isWindowName(window) || vault.length < 1 || vault.length > 26 || path.length < 1) {
        return { ok: false, reason: "open_failed" };
      }
      if (path.length > 4_096) return { ok: false, reason: "open_failed" };
      const answer = await this.request(
        { type: "window.attach", id: this.nextId++, window, vault, path },
        CORE_START_MS,
      );
      const read = check(ATTACH_ANSWER, answer);
      if (!read.ok) return { ok: false, reason: "open_failed" };
      if (read.value.ok !== true) return { ok: false, reason: read.value.reason ?? "" };
      // A restarted core attaches it again; its page has nothing to be told of the past.
      this.attached.set(window, { vault, path });
      this.recoveries.seen(window);
      return { ok: true };
    } catch (error) {
      // The window is told the open failed; why is logged.
      if (!(error instanceof CoreFailed)) {
        logError(new CoreFailed("attaching a window failed", { cause: error }));
      }
      return { ok: false, reason: "open_failed" };
    }
  }

  /**
   * Ends a window's session in the core, once its saves settle; rejects when the save failed or
   * the core could not be reached.
   */
  async detachWindow(window: string): Promise<void> {
    if (!isWindowName(window)) throw new SessionRefusal("window_gone");
    this.attached.delete(window);
    this.recoveries.forget(window);
    await this.request({ type: "window.detach", id: this.nextId++, window }, CORE_CLOSE_MS);
  }

  /**
   * Tells the core which build of the page the host now serves (ADR-0047); a restarted core
   * starts with it.
   */
  announceBuild(build: string): void {
    const kept = build.slice(0, 256);
    if (this.startMessage !== null) this.startMessage = { ...this.startMessage, build: kept };
    this.send({ type: "page.build", build: kept });
  }

  listen(listener: (event: { readonly type: string; readonly id?: string }) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async snapshot(): Promise<{
    readonly working?: readonly string[];
    readonly approvals?: readonly unknown[];
    readonly preferences?: { readonly close?: string };
    readonly vault?: { readonly id: string } | null;
    readonly recent?: readonly { readonly id: string; readonly path: string }[];
  }> {
    const snapshot = await this.request(
      { type: "core.snapshot", id: this.nextId++ },
      CORE_REPLY_MS,
    );
    const read = check(LIFETIME_SNAPSHOT, snapshot);
    if (!read.ok) throw new CoreFailed("the core answered an app state that could not be read");
    return read.value;
  }

  async closeCheck(): Promise<{ readonly unsaved: boolean; readonly agents: readonly string[] }> {
    const answer = await this.request(
      { type: "core.closeCheck", id: this.nextId++ },
      CORE_REPLY_MS,
    );
    const read = check(CLOSE_CHECK, answer);
    if (!read.ok) throw new CoreFailed("the core answered a close check that could not be read");
    return read.value;
  }

  askToClose(): void {
    this.send({ type: "core.askToClose" });
  }

  /**
   * What the core worker holds, for the fence test.
   */
  async fence(): Promise<CoreFence> {
    const answer = await this.request({ type: "core.fence", id: this.nextId++ }, CORE_REPLY_MS);
    const read = check(FENCE, answer);
    if (!read.ok) throw new CoreFailed("the core answered a fence that could not be read");
    const state = (value: string): Deno.PermissionState =>
      value === "granted" || value === "prompt" ? value : "denied";
    return {
      ffi: state(read.value.ffi),
      run: state(read.value.run),
      sys: state(read.value.sys),
      netElsewhere: state(read.value.netElsewhere),
      netLocal: state(read.value.netLocal),
      envOther: state(read.value.envOther),
    };
  }

  /**
   * Saves every board, ends each agent session and stops the core, then ends the worker. A core
   * that has failed, or does not finish within CORE_CLOSE_MS, is ended anyway.
   */
  async close(): Promise<void> {
    this.closed = true;
    this.supervisor?.close();
    this.forgetRunaways();
    // A core being started again has taken nothing yet to save.
    if (this.internalFailed === null && this.back === null) {
      // A core that failed or did not answer in time is ended anyway; any other failure to
      // close it, a save the core could not finish among them, is logged.
      await this.request({ type: "core.close", id: this.nextId++ }, CORE_CLOSE_MS).catch((
        error,
      ) => loggedFallback(error, null, "core", CoreFailed));
    }
    this.fail("the core has closed");
    this.worker.terminate();
    // A core that failed could not stop its syncs; the host stops what is left.
    await this.storageSyncs.closeAll();
    await this.crashLog?.settled();
  }

  /**
   * Sends a request and waits up to `timeoutMs` for its reply. A request from outside waits
   * while the core restarts; the watchdog's own (`inside`) goes to the new core at once.
   */
  protected async request(
    message: HostMessage & { readonly id: number },
    timeoutMs: number,
    inside = false,
  ): Promise<unknown> {
    while (!inside && this.back !== null) await this.back.promise;
    if (this.internalFailed !== null) throw this.internalFailure(this.internalFailed);
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(message.id);
        reject(new CoreFailed("the core did not answer in time"));
      }, timeoutMs);
      const cursor = message.type === "page.next" ? { cursor: message.cursor } : {};
      this.waiting.set(message.id, { resolve, reject, timer, ...cursor });
      this.send(message, true);
    });
  }

  /**
   * Posts one message to the core. What the host would send a core being started again is
   * dropped: the new core is told the host's state again once it is ready.
   */
  protected override send(message: HostMessage, inside = false): void {
    if (this.internalFailed !== null || (!inside && this.back !== null)) return;
    try {
      this.worker.postMessage(message);
    } catch (error) {
      this.lost(error instanceof Error ? error.message : "the core could not be reached", null);
    }
  }

  /**
   * Reads one message from the core, with the ports it carries, and acts on it.
   */
  protected internalReceive(data: unknown, ports: readonly MessagePort[] = []): void {
    const read = readWorkerMessage(data);
    if (!read.ok) return;
    const message = read.value;
    // Each kind of request from the core goes to the part of the host that serves it.
    switch (message.type) {
      case "ready":
        this.ready(message.agentEndpoint);
        return;
      case "failed":
        return this.lost(message.message, wireError(message.error));
      case "reply":
        this.answered(message.id, message.ok, message.value, message.message);
        return;
      case "event":
        this.heard(message.event);
        return;
      case "rates.fetch":
        void this.ratesFor(message.id);
        return;
      case "dialog.space":
        void this.spaceFor(message.id, message.folder);
        return;
      case "release.fetch":
        void this.releaseFor(message.id);
        return;
      case "model.complete":
      case "model.discover":
      case "turn.start":
      case "turn.tool":
      case "turn.stop":
        this.relay.handle(message);
        return;
      case "secret.put":
      case "secret.get":
      case "secret.remove":
        void this.secretFor(message);
        return;
      case "storage.probe":
        void this.storageProbeFor(message);
        return;
      case "storage.sync.start":
      case "storage.sync.stop":
        void this.storageSyncFor(message, ports);
        return;
      case "embed.preview":
      case "link.preview":
        void this.previewFor(message);
        return;
      case "window.open_vault":
        void this.windowFor(message);
        return;
      case "render.open":
      case "render.close":
        void this.renderFor(message);
        return;
      default:
        void this.dialogFor(message);
    }
  }

  /**
   * Tells each listener about an event the core forwarded.
   */
  protected heard(event: unknown): void {
    const read = check(HOST_EVENT, event);
    if (!read.ok) return;
    for (const listener of this.listeners) listener(read.value);
  }
}
