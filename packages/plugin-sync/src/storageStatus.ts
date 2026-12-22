/**
 * @module
 * How a storage backend's status reads (#1424, ADR-0333): a word for where syncing stands
 * (synced, syncing, offline, refused, paused, reached, not synced yet), a tone for its badge or
 * line, and one sentence: the backend's own reason where it gave one, otherwise a line of ours.
 * Settings, Storage shows it for each backend, and the vault's sidebar shows the one that matters
 * most across them all (`storageSummary`), so a refusing backend is never hidden behind a synced
 * one. The words are the vault slice's, which the app asks for as it begins, so both places can
 * say them.
 *
 * ```mermaid
 * flowchart LR
 *   SNAPSHOT["storage in app.snapshot"] --> EACH["statusWords: word, tone, sentence"]
 *   EACH --> SETTINGS["Settings, Storage: a row's status line"]
 *   SNAPSHOT --> SUMMARY["storageSummary: the most pressing state"]
 *   SUMMARY --> SIDEBAR["Vault sidebar: Storage, with a badge"]
 * ```
 */
import type { StorageState, StorageStatus, StorageView } from "@notorious/protocol";
import { type SyncTranslate, type SyncWordId, translate } from "./syncWords.ts";

/**
 * The tone a state is drawn in: a kit Badge's and a ListRow status's tone.
 */
export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

/**
 * How a status reads: its word, its tone and its one sentence.
 */
export interface StatusWords {
  readonly word: string;
  readonly tone: StatusTone;
  readonly sentence: string;
}

/**
 * The tone of each state.
 */
const TONES: Readonly<Record<StorageState, StatusTone>> = {
  waiting: "neutral",
  reached: "success",
  syncing: "info",
  synced: "success",
  offline: "warning",
  refused: "danger",
  paused: "neutral",
};

/**
 * Our own line for each state, said when the backend gave no reason.
 */
const LINES: Readonly<Record<StorageState, SyncWordId>> = {
  waiting: "storageStatus.waitingLine",
  reached: "storageStatus.reachedLine",
  syncing: "storageStatus.syncingLine",
  synced: "storageStatus.syncedLine",
  offline: "storageStatus.offlineLine",
  refused: "storageStatus.refusedLine",
  paused: "storageStatus.pausedLine",
};

/**
 * The states from the one that most needs the person to the one that least does: a refusal, then
 * being offline, then work under way, then waiting, then done, then paused on purpose.
 */
export const STATE_ORDER: readonly StorageState[] = [
  "refused",
  "offline",
  "syncing",
  "waiting",
  "reached",
  "synced",
  "paused",
];

/**
 * How a status reads. The backend's reason, when it gave one, is its sentence; it arrives as text
 * and is drawn as text, never as markup.
 */
export function statusWords(status: StorageStatus, say: SyncTranslate = translate): StatusWords {
  const reason = status.reason?.trim() ?? "";
  return {
    word: say("storageStatus.state", { state: status.state }),
    tone: TONES[status.state],
    sentence: reason === "" ? say(LINES[status.state]) : reason,
  };
}

/**
 * The status that matters most across a vault's backends, for the vault's sidebar, or null when
 * the vault has none (or the core sent no storage).
 */
export function storageSummary(storage: StorageView | null | undefined): StorageStatus | null {
  const statuses = storage?.backends.map((backend) => backend.status) ?? [];
  let shown: StorageStatus | null = null;
  for (const status of statuses) {
    if (shown === null || STATE_ORDER.indexOf(status.state) < STATE_ORDER.indexOf(shown.state)) {
      shown = status;
    }
  }
  return shown;
}
