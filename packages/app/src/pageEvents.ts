/**
 * @module
 * What the page does with the events of the app's topic and the open vault's topic. Each
 * event's data is read through its shared model in `@notorious/protocol` (the same schema the
 * Core API's event table names) before it reaches the store, so an event whose data does not
 * fit is dropped rather than shown. Events of any other name are ignored.
 */
import {
  AGENT_APPROVALS,
  APP_SNAPSHOT,
  BOARDS_WORKING,
  EXPORT_PROGRESS_COUNTS,
  FOLDER_WAITING,
  VAULT_HEALTH_CHANGED,
  VAULT_PREVIEW,
  VAULT_REMOVED,
  VAULT_SNAPSHOT,
  VAULT_SUMMARY,
  VAULT_TREE,
} from "@notorious/protocol";
import { FormatError } from "@notorious/validation/errors";
import { type PageEvent, readEventData } from "./bridge.ts";
import { previewChanged } from "./previewEvents.ts";
import { sayRefusal } from "./navigation.ts";
import { translate } from "./language.ts";
import { type AppState, readExportProgress, useAppStore } from "./store/appStore.ts";

/**
 * The part of the app's store the app's topic changes.
 */
export type AppEventStore = Pick<
  AppState,
  "app" | "failure" | "setApp" | "setApprovals" | "setExportProgress" | "setFolderWaiting" | "fail"
>;

/**
 * The part of the app's store the vault's topic changes.
 */
export type VaultEventStore = Pick<
  AppState,
  "setVault" | "setEntries" | "setRemoved" | "setWorking" | "setHealth" | "setSummary"
>;

/**
 * Asks the core for a topic's snapshot again; the bridge does this.
 */
export interface TopicRefresher {
  refresh(topic: string): Promise<void>;
}

/**
 * An event on the app's topic: the app's state, a change to it as a whole (read again through
 * `refresher`), the agents waiting to be let in, how far an export has got and whether the core
 * has its folder window open. A refused read
 * goes to `refuse`, the window's notice, and never takes the screen (#1191). A snapshot that does
 * not fit its model is never left unsaid: see `refuseSnapshot`.
 */
export function onAppEvent(
  refresher: TopicRefresher,
  event: PageEvent,
  store: AppEventStore = useAppStore.getState(),
  refuse: (error: unknown) => void = sayRefusal,
  report: (error: unknown) => void = reportError,
): void {
  switch (event.name) {
    case "app.snapshot": {
      const snapshot = readEventData(APP_SNAPSHOT, event);
      if (snapshot === null) return refuseSnapshot(store, refuse, report);
      return store.setApp(snapshot);
    }
    case "app.changed":
      // The app's state changed as a whole (the last vault reopened): read it again. A refusal
      // leaves the state shown and says why; it does not take the window.
      void refresher.refresh("app").catch(refuse);
      return;
    case "agent.approvals":
      return apply(readEventData(AGENT_APPROVALS, event)?.approvals, store.setApprovals);
    case "export.progress": {
      const counts = readEventData(EXPORT_PROGRESS_COUNTS, event);
      // Two counts that fit their schema still describe no export when more were written
      // than there are.
      const progress = counts === null ? null : readExportProgress(counts.written, counts.total);
      return apply(progress, store.setExportProgress);
    }
    case "folder.waiting":
      // Whether the core has the folder window open; an event that does not fit is dropped, so
      // the words are never shown on a guess.
      return apply(readEventData(FOLDER_WAITING, event)?.waiting, store.setFolderWaiting);
  }
}

/**
 * Whether this window has already told of an app snapshot it could not read. Once per window and
 * never reset: a core that alternates readable and unreadable snapshots then cannot reach the
 * watchdog's five reports in ten seconds, which would reload the page in a loop.
 */
let unreadableReported = false;

/**
 * Forgets that an unreadable snapshot was told, as a new window starts out. For tests; a window
 * never calls it.
 */
export function forgetReportedSnapshot(): void {
  unreadableReported = false;
}

/**
 * What the page does with an app snapshot that does not fit its model, which is a core and a page
 * of different builds (a development server that kept running while the page was built again), or
 * a broken core (ADR-0319). Dropped quietly, it left the launch screen up for good, with nothing
 * said and nothing logged. The first one is handed to the page's watchdog as a typed error, which
 * writes the crash log (the host receives it as `page.unhandled`: the code
 * `page.snapshot-unreadable` names the cause for the page and the log message), and the ones after
 * it are not, so a mismatch that persists cannot fill the log. While the window has no state to
 * draw, and no other failure is on screen, it takes the window: the crash screen, which stays
 * until Reload, whose own words say the work is safe and offer Reload, with the plain technical
 * fact in its details naming the page. A window that already shows the app keeps it and says so
 * in one notice, which stays until it is dismissed or the window reloads.
 */
function refuseSnapshot(
  store: AppEventStore,
  refuse: (error: unknown) => void,
  report: (error: unknown) => void,
): void {
  const problem = new FormatError({
    code: "page.snapshot-unreadable",
    message: "The core's state does not fit what this page reads",
  });
  // A core that cannot be reached already has the screen, with its own reason.
  if (store.app === null && store.failure === null) store.fail(problem.message, "page");
  if (unreadableReported) return;
  unreadableReported = true;
  report(problem);
  if (store.app !== null) {
    refuse(
      new FormatError({
        code: "page.snapshot-unreadable",
        message: translate("app.snapshotStale"),
      }),
    );
  }
}

/**
 * An event on the open vault's topic: its tree, summaries, recently deleted, health and the
 * boards agents work on, at first all at once and then each as it changes.
 */
export function onVaultEvent(
  event: PageEvent,
  store: VaultEventStore = useAppStore.getState(),
): void {
  switch (event.name) {
    case "vault.snapshot":
      return apply(readEventData(VAULT_SNAPSHOT, event), store.setVault);
    case "vault.tree":
      return apply(readEventData(VAULT_TREE, event)?.entries, store.setEntries);
    case "vault.removed":
      return apply(readEventData(VAULT_REMOVED, event)?.removed, store.setRemoved);
    case "boards.working":
      return apply(readEventData(BOARDS_WORKING, event)?.boards, store.setWorking);
    case "vault.health":
      return apply(readEventData(VAULT_HEALTH_CHANGED, event)?.health, store.setHealth);
    case "vault.summary": {
      const changed = readEventData(VAULT_SUMMARY, event);
      if (changed !== null) store.setSummary(changed.board, changed.summary);
      return;
    }
    case "vault.preview": {
      // A preview was painted in the background: the cards that show the board read it again.
      const painted = readEventData(VAULT_PREVIEW, event);
      if (painted !== null) previewChanged(painted.board);
    }
  }
}

/**
 * Hands `value` to `use` when it was read, and does nothing when it was not.
 */
function apply<Value>(value: Value | null | undefined, use: (value: Value) => void): void {
  if (value !== null && value !== undefined) use(value);
}
