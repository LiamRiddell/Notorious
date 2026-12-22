/**
 * @module
 * The files a plugin's board editor takes and hands out (ADR-0400): files dragged onto one of its
 * places (`BoardDropTarget`), files chosen in the system's Open dialog (`FileChoice`,
 * `FileSource`), a place chosen in its Save dialog (`SaveRequest`, `SavePlace`), and a picture
 * shown from its bytes before the vault serves it (`PrimedPicture`). Every file is untrusted: the
 * editor reads what it needs to refuse one by name, and the core reads, checks and keeps each one
 * again in the vault worker's fence, whatever the editor said. Only shapes are here; the board's
 * controller fills them in (`BoardEditorHost`).
 *
 * ```mermaid
 * flowchart LR
 *   DROP["A drop on the board"] -->|"dropTarget(id, at)"| EDITOR["The plugin's editor"]
 *   EDITOR -->|"openFiles: the Open dialog"| HOST["BoardEditorHost"]
 *   EDITOR -->|"storeFile: kept by the core"| HOST
 *   EDITOR -->|"saveDialog, saveRowFile: the core writes it"| HOST
 *   EDITOR -->|"primePicture: shown at once"| HOST
 * ```
 */
import type { Rect } from "@notorious/canvas";

/**
 * A file the person chose or dropped, read: its name as it was on their computer, and its bytes.
 */
export interface ChosenFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/**
 * A file the board reads from only when it is needed: a dropped file, or one chosen in the Open
 * dialog, read as far as the reader asks.
 */
export interface FileSource {
  readonly name: string;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/**
 * What the system's Open dialog offers: the file kinds it lists (an `accept` list, which only
 * narrows the dialog; what is chosen is still read by its bytes), and whether several may be
 * chosen.
 */
export interface FileChoice {
  readonly accept: string;
  readonly multiple: boolean;
}

/**
 * What the system's Save dialog shows for one file: its title, the folder it starts in (null for
 * the system's own), the name filled in, and its one kind.
 */
export interface SaveRequest {
  readonly title: string;
  readonly startIn: string | null;
  readonly fileName: string;
  readonly extension: string;
  readonly typeName: string;
}

/**
 * Where the person chose to save a file: the folder and the file's own name.
 */
export interface SavePlace {
  readonly folder: string;
  readonly fileName: string;
}

/**
 * The system's Save dialog for one file: the place chosen, or null when the person canceled.
 */
export type SaveDialog = (request: SaveRequest) => Promise<SavePlace | null>;

/**
 * One of a table row's files to write outside the vault, at a place the person chose.
 */
export interface RowFileSave extends SavePlace {
  readonly table: string;
  readonly row: string;
  readonly asset: string;
}

/**
 * What the core wrote: the folder and each file's name, as it named them.
 */
export interface SavedFiles {
  readonly folder: string;
  readonly written: readonly string[];
}

/**
 * A picture's blob and the size it is drawn at, shown from its bytes before the vault serves it.
 */
export interface PrimedPicture {
  readonly asset: string;
  readonly width: number;
  readonly height: number;
}

/**
 * What an editor answers for files dragged over one of its places: the box outlined on the board
 * while they are over it (null outlines nothing), and what takes them once they are dropped.
 */
export interface BoardDropTarget {
  readonly box: Rect | null;
  take(files: readonly FileSource[]): Promise<unknown>;
}
