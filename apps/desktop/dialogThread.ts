/**
 * @module
 * Choosing a folder with Windows' own dialog (ADR-0010). The shell host starts a dialog worker
 * for each dialog, fenced to the four system libraries it needs, so neither it nor the core
 * worker keeps an FFI grant for them and the dialog's message loop never blocks either.
 * One dialog is open at a time; a second request while one is open is refused. The same worker,
 * started on its own, answers the free space of a folder's drive before an export (#1381).
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   participant Worker as Dialog worker
 *   Page->>Core: app.folder.choose (title, start in)
 *   Core->>Worker: start, fenced to its four libraries
 *   Core->>Worker: dialog.folder
 *   Worker-->>Core: dialog.reply (the folder, or null)
 *   Core->>Worker: close
 *   Core-->>Page: the folder, or null
 * ```
 */
import {
  DIALOG_LIBRARIES,
  DIALOG_WORKER_URL,
  FOLDER_ANSWER,
  linkLibraries,
  linkLibrariesGranted,
  linkPlatform,
  SAVE_ANSWER,
  SHOW_ANSWER,
  SPACE_ANSWER,
} from "@notorious/shell";
import { check } from "@notorious/validation";
import {
  DIALOG_TIMEOUT_MS,
  type FolderChoice,
  type FolderDialogPort,
  type RunningThread,
  type SaveChoice,
  SHOW_TIMEOUT_MS,
  SPACE_TIMEOUT_MS,
  startThread,
  type ThreadSpecification,
} from "@notorious/core";
import {
  InvalidOperationError,
  LimitExceededError,
  NotSupportedError,
} from "@notorious/validation/errors";

/**
 * The most links waiting behind the one being opened. A link opens in a moment, so this is only a
 * bound on what a page that presses without pause can queue.
 */
export const MAX_WAITING_LINKS = 8;

/**
 * The dialog worker, started for one folder dialog or one link and never with the others. On
 * Windows it may load the four system libraries the dialog needs, which also open a link; on macOS
 * and Linux, where there is no folder dialog, it is started only for a link and may load only that
 * system's libraries (`linkLibraries`, ADR-0676). It reads nothing but its own code (ADR-0010). It
 * belongs to the shell host, the one thread that may grant them.
 */
export const DIALOG_THREAD: ThreadSpecification = {
  role: "dialog",
  module: DIALOG_WORKER_URL,
  access: () => ({
    read: [],
    write: [],
    ffi: [...linkLibraries(linkPlatform())],
  }),
};

/**
 * True when this process can show the folder dialog: on Windows, with every one of the dialog's
 * libraries granted.
 */
export function folderDialogAvailable(): boolean {
  if (Deno.build.os !== "windows") return false;
  return Object.values(DIALOG_LIBRARIES).every((path) =>
    Deno.permissions.querySync({ name: "ffi", path }).state === "granted"
  );
}

/**
 * True when this process can open a web page or an email address with the system's own library
 * (ADR-0676): on Windows and macOS every library of `linkLibraries` granted, on Linux GIO on any
 * of its places granted. It does not need the folder dialog.
 */
export function linkOpenerAvailable(): boolean {
  return linkLibrariesGranted();
}

/**
 * Starts the dialog worker; the tests pass their own.
 */
export type DialogStarter = () => Promise<RunningThread>;

/**
 * The folder dialog: shows one at a time, each in its own fenced worker.
 */
export class FolderDialog implements FolderDialogPort {
  readonly available: boolean;
  readonly linksAvailable: boolean;
  readonly #start: DialogStarter;
  #open = false;
  /**
   * Settles when the link opened last is done: each link waits its turn, one at a time.
   */
  #lastLink: Promise<void> = Promise.resolve();
  #waitingLinks = 0;

  /**
   * `available` is whether the folder dialog can be shown, and `linksAvailable` whether a link can
   * be opened; the two differ on macOS and Linux, which open links and have no folder dialog
   * (ADR-0676). Left out, each is asked of this process; given only `available`, links follow it.
   */
  constructor(available?: boolean, start?: DialogStarter, linksAvailable?: boolean) {
    this.available = available ?? folderDialogAvailable();
    this.linksAvailable = linksAvailable ??
      (available === undefined ? linkOpenerAvailable() : available);
    this.#start = start ?? (() => startThread(DIALOG_THREAD, { vault: "", searchIndex: "" }));
  }

  /**
   * Opens File Explorer on the folder holding `path`, with `path` selected, in a dialog
   * worker of its own. Answers false when Windows can't find `path`. The core decides which
   * paths may be shown.
   */
  async show(path: string, timeoutMs: number = SHOW_TIMEOUT_MS): Promise<boolean> {
    if (!this.available) {
      throw new NotSupportedError({ message: "File Explorer can't be opened from here" });
    }
    const thread = await this.#start();
    try {
      const reply = await thread.channel.call({ type: "dialog.show", path }, [], timeoutMs);
      const answer = check(SHOW_ANSWER, reply["value"]);
      return answer.ok && answer.value.shown;
    } finally {
      thread.channel.close();
    }
  }

  /**
   * Opens a web or email address in the person's default browser or mail program (#226,
   * ADR-0676), in a dialog worker of its own fenced to this system's link libraries; the worker
   * refuses anything but `https:`, `http:` and `mailto:`. One link is opened at a time and the
   * rest wait their turn, at most `MAX_WAITING_LINKS` of them. Answers false when the system
   * could not open it, and gives up on a worker that does not answer within `timeoutMs`.
   */
  async open(url: string, timeoutMs: number = SHOW_TIMEOUT_MS): Promise<boolean> {
    if (!this.linksAvailable) {
      throw new NotSupportedError({ message: "links can't be opened from here" });
    }
    if (this.#waitingLinks >= MAX_WAITING_LINKS) {
      throw new LimitExceededError({ message: "Too many links are waiting to be opened" });
    }
    this.#waitingLinks++;
    const before = this.#lastLink;
    let done = () => {};
    this.#lastLink = new Promise<void>((resolve) => done = resolve);
    try {
      // Never rejects: it settles when the link before this one is done.
      await before;
      return await this.#openNow(url, timeoutMs);
    } finally {
      this.#waitingLinks--;
      done();
    }
  }

  /**
   * Starts a worker for one link, asks it, and closes it on every path.
   */
  async #openNow(url: string, timeoutMs: number): Promise<boolean> {
    const thread = await this.#start();
    try {
      const reply = await thread.channel.call({ type: "dialog.open", url }, [], timeoutMs);
      const answer = check(SHOW_ANSWER, reply["value"]);
      return answer.ok && answer.value.shown;
    } finally {
      thread.channel.close();
    }
  }

  /**
   * The bytes this person may still write on the drive that holds `folder`, asked in a dialog
   * worker of its own so a drive slow to answer never blocks the host (#1381). Answers null where
   * the dialog's libraries are not granted or Windows cannot say; the worker refuses a path that
   * is not an absolute folder.
   */
  async freeSpace(folder: string, timeoutMs: number = SPACE_TIMEOUT_MS): Promise<number | null> {
    if (!this.available) return null;
    const thread = await this.#start();
    try {
      const reply = await thread.channel.call({ type: "dialog.space", folder }, [], timeoutMs);
      const answer = check(SPACE_ANSWER, reply["value"]);
      return answer.ok ? answer.value.free : null;
    } finally {
      thread.channel.close();
    }
  }

  /**
   * Shows the save dialog and answers the chosen file, or null when the person canceled.
   * Throws when the dialog is not available here or one is already open.
   */
  async save(request: SaveChoice, timeoutMs: number = DIALOG_TIMEOUT_MS): Promise<string | null> {
    const reply = await this.#shown({ type: "dialog.save", ...request }, timeoutMs);
    // Anything but the dialog worker's save answer reads as canceled, as does an empty path.
    const answer = check(SAVE_ANSWER, reply);
    return answer.ok && answer.value.file !== "" ? answer.value.file : null;
  }

  /**
   * Shows one dialog in its own worker, one at a time, and answers its reply's value.
   */
  async #shown(
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    timeoutMs: number,
  ): Promise<unknown> {
    if (!this.available) {
      throw new NotSupportedError({ message: "Windows' dialogs are not available here" });
    }
    if (this.#open) throw new InvalidOperationError({ message: "A dialog is already open" });
    this.#open = true;
    let thread: RunningThread | undefined;
    try {
      thread = await this.#start();
      const reply = await thread.channel.call(message, [], timeoutMs);
      return reply["value"];
    } finally {
      thread?.channel.close();
      this.#open = false;
    }
  }

  /**
   * Shows the dialog and answers the chosen folder, or null when the person canceled.
   * Throws when the dialog is not available here or one is already open.
   */
  async choose(
    request: FolderChoice,
    timeoutMs: number = DIALOG_TIMEOUT_MS,
  ): Promise<string | null> {
    const reply = await this.#shown(
      { type: "dialog.folder", title: request.title, startIn: request.startIn },
      timeoutMs,
    );
    // Anything but the dialog worker's folder answer reads as canceled, as does an empty path.
    const answer = check(FOLDER_ANSWER, reply);
    return answer.ok && answer.value.folder !== "" ? answer.value.folder : null;
  }
}
