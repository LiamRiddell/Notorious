/**
 * @module
 * The update check (#1203, ADR-0313): the core's `UpdateSource`. While the person has Check for
 * updates on, at most once a day the core asks the shell host for the latest published release,
 * which an update worker fenced to `api.github.com` learns. A release newer than this version
 * makes the update ready, with the page it is downloaded from; Install opens that page in the
 * person's browser, since the app does not patch itself yet. Offline, or with any answer that is
 * not a release, nothing changes and nothing is said. Off, nothing is asked, ever.
 *
 * When the last check ran and what it found are kept in the app state, so a restart neither
 * asks again within the day nor forgets an update it found; an update found earlier is let go
 * once this version has reached it.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> None
 *   None --> Checking: on, and a day since the last check
 *   Checking --> Ready: a newer release
 *   Checking --> None: the same or an older one, offline, or an answer refused
 *   Ready --> Ready: Install opens the release page
 *   Ready --> None: this version reaches it
 * ```
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { InvalidOperationError, IOError } from "@notorious/validation/errors";
import {
  compareVersions,
  isVersion,
  type PublishedRelease,
  releasePage,
} from "@notorious/protocol/releases";
import { check, fieldsOf, text } from "@notorious/validation";
import type { AppState } from "@notorious/vault";
import type { ReleaseSource } from "./releasePort.ts";
import type { UpdateSource, UpdateStatus } from "./whatsNew.ts";

/**
 * The least time between two checks.
 */
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * How often the core looks at the time since the last check while checks are on.
 */
export const LOOK_EVERY_MS = 60 * 60 * 1000;

/**
 * The app state key that holds when the last check began, in milliseconds since 1970.
 */
export const CHECKED_SETTING = "update.checked";

/**
 * The app state key that holds the version of the newer release the last check found.
 */
export const FOUND_SETTING = "update.found";

/**
 * The fields of the host's answer the core reads: the version only. The page is built from it.
 */
const ANSWER = fieldsOf({ version: text({ min: 1, max: 64 }) });

/**
 * What the check needs.
 */
export interface UpdateCheckOptions {
  readonly source: ReleaseSource;
  readonly settings: Pick<AppState, "getSetting" | "setSetting">;
  /**
   * The version running.
   */
  readonly current: string;
  /**
   * Opens a release's page in the person's browser; true when it was shown.
   */
  readonly open: (page: string) => Promise<boolean>;
  /**
   * Called each time the status changes.
   */
  readonly changed: () => void;
  readonly now?: () => number;
}

/**
 * The release `answer` names when it is newer than `current`, or null: an answer that is not a
 * version, the same version, an older one (a downgrade), or a `current` that is not a version.
 */
export function newerRelease(answer: unknown, current: string): PublishedRelease | null {
  const read = check(ANSWER, answer);
  if (!read.ok || !isVersion(read.value.version) || !isVersion(current)) return null;
  const version = read.value.version;
  return compareVersions(version, current) > 0 ? { version, page: releasePage(version) } : null;
}

/**
 * The update check and the setting that lets it run.
 */
export class UpdateCheck implements UpdateSource {
  readonly #options: UpdateCheckOptions;
  readonly #now: () => number;
  #found: PublishedRelease | null = null;
  #allowed = false;
  #checking: Promise<boolean> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;

  private constructor(options: UpdateCheckOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /**
   * The check, with the update the last check found when this version has not reached it. With
   * checks on, it checks at once when a day has passed since the last, and looks every hour.
   */
  static async open(options: UpdateCheckOptions, allowed: boolean): Promise<UpdateCheck> {
    const update = new UpdateCheck(options);
    const kept = await options.settings.getSetting(FOUND_SETTING)
      .catch((error) => loggedFallback(error, null, "core"));
    update.#found = newerRelease({ version: kept }, options.current);
    // A kept version this one has reached, or one that is not a version, is let go.
    if (kept !== null && kept !== undefined && update.#found === null) {
      await options.settings.setSetting(FOUND_SETTING, null).catch((error) => logFailure(error));
    }
    update.#allowed = allowed;
    if (allowed) update.#look();
    return update;
  }

  /**
   * Ready with the release's page when a newer release was found; none otherwise.
   */
  status(): UpdateStatus {
    const found = this.#found;
    return found === null
      ? { state: "none" }
      : { state: "ready", version: found.version, page: found.page };
  }

  /**
   * Opens the newer release's page in the person's browser, where it is downloaded.
   */
  async install(): Promise<void> {
    const found = this.#found;
    if (found === null) {
      throw new InvalidOperationError({ message: "There is no update to install" });
    }
    const shown = await this.#options.open(found.page);
    if (!shown) {
      throw new IOError({ message: "The release page could not be opened", part: "core" });
    }
  }

  /**
   * Checks again now, within the day too, while checks are on.
   */
  async retry(): Promise<void> {
    await this.check();
  }

  /**
   * Turns checks on or off. On, a check runs at once when a day has passed since the last; off,
   * nothing is asked again, and an update already found still shows.
   */
  allow(allowed: boolean): void {
    if (this.#closed || allowed === this.#allowed) return;
    this.#allowed = allowed;
    this.#stopLooking();
    if (allowed) this.#look();
  }

  /**
   * Asks for the latest release when checks are on and the host can ask. Answers true when the
   * status changed. A check already running is shared; one that fails leaves everything as it
   * was and says nothing.
   */
  check(): Promise<boolean> {
    if (this.#closed || !this.#allowed || !this.#options.source.available) {
      return Promise.resolve(false);
    }
    this.#checking ??= this.#ask().finally(() => this.#checking = null);
    return this.#checking;
  }

  /**
   * One check: the time kept first, so a check that never ends still counts for the day.
   */
  async #ask(): Promise<boolean> {
    try {
      await this.#options.settings.setSetting(CHECKED_SETTING, this.#now());
      const answer = await this.#options.source.latest();
      // Turned off or closed while the check ran: what came back is not used.
      if (this.#closed || !this.#allowed) return false;
      return await this.#keep(newerRelease(answer, this.#options.current));
    } catch (error) {
      // Offline, refused or unreadable: the person is not told, and the log is.
      logFailure(error);
      return false;
    }
  }

  /**
   * Keeps what a check found and says so when it changed the status.
   */
  async #keep(found: PublishedRelease | null): Promise<boolean> {
    // An answer no newer than this version (a downgrade included) hides no update found earlier.
    if (found === null || found.version === this.#found?.version) return false;
    await this.#options.settings.setSetting(FOUND_SETTING, found.version);
    this.#found = found;
    this.#options.changed();
    return true;
  }

  /**
   * Checks when a day has passed since the last check (or the clock went back past it), then
   * looks again in an hour, while on.
   */
  #look(): void {
    if (this.#closed || !this.#allowed || !this.#options.source.available) return;
    void this.#due().then((due) => {
      if (due) void this.check();
    });
    this.#timer = setTimeout(() => this.#look(), LOOK_EVERY_MS);
  }

  async #due(): Promise<boolean> {
    const checked = await this.#options.settings.getSetting(CHECKED_SETTING)
      .catch((error) => loggedFallback(error, null, "core"));
    if (typeof checked !== "number" || !Number.isFinite(checked)) return true;
    const now = this.#now();
    return now - checked >= CHECK_EVERY_MS || now < checked;
  }

  #stopLooking(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /**
   * Stops looking; a check still running is let finish but what it finds is not used.
   */
  async close(): Promise<void> {
    this.#closed = true;
    this.#stopLooking();
    await this.#checking?.catch((error) => loggedFallback(error, false, "core"));
  }
}
