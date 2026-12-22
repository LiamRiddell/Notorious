/**
 * @module
 * The folder dialog, File Explorer, link opening and drive space as the core worker sees them
 * (#260, ADR-0676): each request goes to the shell host, which runs it in a worker fenced to
 * what it needs.
 */
import { NotSupportedError } from "@notorious/validation/errors";
import type { WorkerMessage } from "./coreMessages.ts";
import {
  DIALOG_TIMEOUT_MS,
  type FolderChoice,
  type FolderDialogPort,
  type SaveChoice,
  SHOW_TIMEOUT_MS,
  SPACE_TIMEOUT_MS,
} from "./folderDialogPort.ts";

/**
 * The folder dialog as the core worker sees it: each request goes to the host, which shows the
 * system's dialog, opens a link or reads a drive's free space in a worker fenced to that one job.
 */
export class HostDialog implements FolderDialogPort {
  /**
   * Whether the host can show its folder and save dialogs.
   */
  readonly available: boolean;
  /**
   * Whether the host can open a web page or an email address, which is true on systems with no
   * folder dialog too.
   */
  readonly linksAvailable: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  /**
   * Makes the dialog for one core worker. `ask` posts a message to the host and waits for the
   * answer under the timeout, and `nextId` gives each message its own id.
   */
  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
    linksAvailable: boolean = false,
  ) {
    this.available = available;
    this.linksAvailable = linksAvailable;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  /**
   * Asks the host to show `path` in the system's file browser.
   */
  async show(path: string, timeoutMs: number = SHOW_TIMEOUT_MS): Promise<boolean> {
    const id = this.#nextId();
    const shown = await this.#ask({ type: "dialog.show", id, path }, id, timeoutMs);
    return shown === true;
  }

  /**
   * Asks the host to open a web page or an email address in the person's own program (#226,
   * ADR-0676). Anything but a plain yes reads as not opened, so the person is told.
   */
  async open(url: string, timeoutMs: number = SHOW_TIMEOUT_MS): Promise<boolean> {
    if (!this.linksAvailable) {
      throw new NotSupportedError({ message: "links can't be opened from here" });
    }
    const id = this.#nextId();
    const shown = await this.#ask({ type: "dialog.open", id, url }, id, timeoutMs);
    return shown === true;
  }

  /**
   * Asks the host for a folder; null when the person canceled.
   */
  async choose(
    request: FolderChoice,
    timeoutMs: number = DIALOG_TIMEOUT_MS,
  ): Promise<string | null> {
    const id = this.#nextId();
    const message: WorkerMessage = {
      type: "dialog.choose",
      id,
      title: request.title.slice(0, 200),
      startIn: request.startIn,
    };
    const folder = await this.#ask(message, id, timeoutMs);
    return typeof folder === "string" && folder !== "" ? folder : null;
  }

  /**
   * Asks the host for the free space of the drive that holds `folder` (#1381); null where the
   * host has no dialog to ask it with.
   */
  async freeSpace(folder: string, timeoutMs: number = SPACE_TIMEOUT_MS): Promise<number | null> {
    if (!this.available) return null;
    const id = this.#nextId();
    const free = await this.#ask({ type: "dialog.space", id, folder }, id, timeoutMs);
    // Anything but a count of bytes reads as not known, so the export goes on without it.
    return typeof free === "number" && Number.isSafeInteger(free) && free >= 0 ? free : null;
  }

  /**
   * Asks the host for the name of a file to save; null when the person canceled.
   */
  async save(request: SaveChoice, timeoutMs: number = DIALOG_TIMEOUT_MS): Promise<string | null> {
    const id = this.#nextId();
    const message: WorkerMessage = {
      type: "dialog.save",
      id,
      title: request.title.slice(0, 200),
      startIn: request.startIn,
      fileName: request.fileName,
      extension: request.extension,
      typeName: request.typeName,
    };
    const file = await this.#ask(message, id, timeoutMs);
    return typeof file === "string" && file !== "" ? file : null;
  }
}
