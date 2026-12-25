/**
 * @module
 *
 * What the core is given when it is made: its folders, workers, providers and hooks.
 */
import type { CrashLog } from "./crashLog.ts";
import { type AppState } from "@notorious/vault";
import * as links from "./linkPreviews.ts";
import { type WindowPort } from "./windowPort.ts";
import { type RenderPort } from "./renderPort.ts";
import { type RenderLimits } from "./renderHost.ts";
import { type PainterTiming } from "./previewPainter.ts";
import { type EmbedPreviewSource } from "./embedPreviewPort.ts";
import { type ExchangeRatesSource } from "./exchangeRatesPort.ts";
import { type ReleaseSource } from "./releasePort.ts";
import type { CorePluginOptions } from "./corePluginOptions.ts";
import { type ResidencyClock } from "./boardResidency.ts";
import type { LookClock } from "./lastLooked.ts";
import { type ReleaseNotes, type UpdateSource } from "./whatsNew.ts";
import { type FolderDialogPort } from "./folderDialogPort.ts";
import type { ModelSource } from "./modelSourcePort.ts";
import { type KeyStore } from "./keyStore.ts";
import { type SecretPort } from "./secretPort.ts";
import type { StorageProber } from "./storageProbePort.ts";
import { type SyncPort } from "./storageSync.ts";

/**
 * What the core needs from its host.
 */
export interface AppCoreOptions extends CorePluginOptions {
  readonly appState: AppState;
  /**
   * The person's name, shown beside their cursor and changes.
   */
  readonly person: string;
  /**
   * Where a new vault goes by default: `Documents\Notorious` on Windows.
   */
  readonly defaultLocation: string;
  /**
   * The folder dialog, which the shell host provides; by default none (NO_FOLDER_DIALOG), as
   * in a core with no window.
   */
  readonly folderDialog?: FolderDialogPort;
  /**
   * The app data folder's `journal` folder, which holds each vault's crash journal; without
   * it, nothing is journaled (tests, and tools that run no app).
   */
  readonly journalFolder?: string;
  /**
   * The app data folder's `search` folder, which holds this device's search index, each board's
   * entries saved with the version they were read at (ADR-0154); without it, the index is kept in
   * memory only and built again after every start (tests, and tools that run no app).
   */
  readonly searchFolder?: string;
  /**
   * The app data folder's `previews` folder, which holds the small picture of each board shown
   * as the board opens (ADR-0264); without it, previews are kept in memory only (tests, and
   * tools that run no app).
   */
  readonly previewFolder?: string;
  /**
   * The app data folder's `relationships` folder, which holds each board's relationship index
   * with the version it was read at (#1270); without it, the index is built again after every
   * start (tests, and tools that run no app).
   */
  readonly relationshipFolder?: string;
  /**
   * Where updates come from: the update check over `releases` unless a test gives its own.
   */
  readonly updates?: UpdateSource;
  /**
   * Where the update check learns of the latest release (#1203, ADR-0313); by default none can
   * be learned, as in a core with no window, and no update is ever ready.
   */
  readonly releases?: ReleaseSource;
  /**
   * How long an idle board stays loaded, the memory budget the loaded boards share, and the
   * clock they wait on; the defaults unless a test or a benchmark gives others (#257).
   */
  readonly residency?: {
    readonly idleMs?: number;
    readonly budgetBytes?: number;
    readonly clock?: ResidencyClock;
  };
  /**
   * The release notes What's new shows; the shipped changelog's newest section unless given.
   */
  readonly notes?: ReleaseNotes | null;
  /**
   * Where exchange rates come from and the file they are kept in (ADR-0073); by default none
   * can be fetched and they are kept in memory only, as in a core with no window.
   */
  readonly exchangeRates?: {
    readonly source: ExchangeRatesSource;
    readonly file: string | null;
  };
  /**
   * The folder the last good list of each provider's models is kept in, one file for each, a
   * cache that is never synced (ADR-0539); by default the lists are kept in memory only, as in a
   * core with no app data folder.
   */
  readonly modelListFolder?: string | null;
  /**
   * Where the titles and thumbnails of video links come from and the folder they are kept in
   * (#182, ADR-0268); by default none can be fetched and they are kept in memory only, as in a
   * core with no window.
   */
  readonly embedPreviews?: {
    readonly source: EmbedPreviewSource;
    readonly folder: string | null;
  };
  /**
   * Where any web page's preview is fetched from and kept (ADR-0433); in memory, fetching nothing,
   * when left out.
   */
  readonly linkPreviews?: links.LinkPreviewsPart;
  /**
   * Where a request to show a vault in a window of its own goes (#246, ADR-0269); by default
   * there is no such window, and the page offers none.
   */
  readonly windows?: WindowPort;
  /**
   * Where a request for a hidden render window goes (#564, ADR-0273), so a picture can be painted
   * of a board no window shows; by default there is none, and such a picture is refused `no_board`.
   */
  readonly renders?: RenderPort;
  /**
   * The limits of the render host (#564); RENDER_LIMITS unless a test or a benchmark gives
   * shorter ones.
   */
  readonly renderLimits?: Partial<RenderLimits>;
  /**
   * Shortens the timing of the previews painted in the background (#160, ADR-0280); tests only.
   */
  readonly previewTiming?: Partial<PainterTiming>;
  /**
   * A development run (`deno task dev`, `deno task page:dev`), which hot reloading and Ctrl+C
   * end at any moment. It leaves no session marker, so its abrupt ends never read as a crash;
   * a crash of the last run is still reported.
   */
  readonly development?: boolean;
  /**
   * The last session ended because Windows closed its window (Alt+F4, the taskbar), which
   * ends `deno desktop` before the marker is cleared: its marker is no crash.
   */
  readonly lastClosedByWindows?: boolean;
  /**
   * Windows started this session again after the last one crashed or stopped responding
   * (`--restarted`, #1276, ADR-0325). The last session ended without a clean exit even when its
   * marker says otherwise, and the notice and the crash log say Windows restarted Notorious.
   */
  readonly restartedByWindows?: boolean;
  /**
   * The host started this core again after the last one failed in the same run (#1273): that
   * failure is in the host's crash log already, so the marker it left is no crash to report.
   */
  readonly restartedByHost?: boolean;
  /**
   * The local crash log (#1272, ADR-0322) the supervisor's recoveries and a session that
   * ended without a clean exit are written to, and `app.crash.read` reads; without one,
   * nothing is kept and Details shows what the session marker knows.
   */
  readonly crashLog?: CrashLog;
  /**
   * Where the keys of the models a person added are kept (#926, ADR-0207): Windows Credential
   * Manager or the interim file (#1439); by default in memory, forgotten when the core ends, as in
   * a core with no app data folder.
   */
  readonly keyStore?: KeyStore;
  /**
   * Where a question to one of those models goes (#107, ADR-0213); by default nowhere, so a
   * core with no host to ask refuses every question by name.
   */
  readonly models?: ModelSource;
  /**
   * Where the credentials of the storage backends and the vaults' sync keys are kept (#1424,
   * ADR-0333): Windows Credential Manager, through the host. Without it, no backend is kept.
   */
  readonly secrets?: SecretPort;
  /**
   * Where a test of a storage backend goes (#1424); by default nowhere, so every test reads as
   * the backend being unreachable.
   */
  readonly storageProber?: StorageProber;
  /**
   * Where each open vault's sync to its backends runs (#1424, #1423): a sync worker per vault and
   * backend, started by the host; by default nowhere, so nothing syncs.
   */
  readonly syncs?: SyncPort;
  /**
   * The clocks that say how long a person was away from a board (#4330, ADR-0719): the device's
   * own by default; a test moves its own on by hand.
   */
  readonly lookClock?: LookClock;
}
