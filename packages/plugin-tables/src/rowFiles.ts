/**
 * @module
 * Attaching files to a table's row from the page, and saving one of them (#1411, ADR-0331,
 * ADR-0400). Files dropped on a row, or chosen in Windows' Open dialog from the row's menu or its
 * Files popover, are each read by their bytes and their name first: one the vault does not keep is
 * refused by name while the rest go on. Each is kept in the vault by the core (never the page)
 * once by its content, then all of them are attached to the end of the row's files in one change,
 * one undo step. A row someone removed meanwhile, or a locked table, attaches nothing and says why.
 * Saving asks Windows' save dialog where (ADR-0061), its name filled in, and the core writes the
 * file there, never replacing one. Everything the page cannot do itself (the dialogs, keeping a
 * file, showing a cover at once, writing a file outside the vault) goes through the board
 * editor's host, and the core reads and refuses every file again in the vault worker's fence.
 *
 * ```mermaid
 * flowchart LR
 *   DROP["A drop on a row, Attach files"] --> READ["readRowFile: refused by name?"]
 *   READ -->|"kept"| STORE["host.storeFile: the core writes the blob"]
 *   STORE --> ATTACH["board.table.row.attach: one change"]
 *   DOWNLOAD["Download"] --> DIALOG["host.saveDialog: Windows' save dialog"]
 *   DIALOG --> SAVE["host.saveRowFile: app.table.file.save, the core writes it there"]
 * ```
 */
import { type BoardMessage, failure } from "@notorious/app/plugin";
import {
  type BoardDropTarget,
  type BoardEditorHost,
  type ChosenFile,
  type CommandCall,
  type FileSource,
  type Rect,
  type SavedFiles,
  type SaveDialog,
  type SceneBlock,
} from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import { plainName } from "@notorious/canvas/plugin";
import {
  blockDefinition,
  isPictureAsset,
  MAX_ROW_FILE_BYTES,
  MAX_ROW_FILES,
  readRowFile,
  rowAt,
  rowBox,
  type RowFile,
  rowFileExtension,
  savedFileName,
  type TableData,
} from "@notorious/model/blocks";
import { TABLE_FILE_INPUT, TABLE_ROW_INPUT } from "./tableFileViewCommands.ts";

/**
 * A file given to a row: one already read, or one the board reads only when its turn comes, so
 * a drop of many large files holds one of them in memory at a time, never all of them.
 */
export type GivenFile = ChosenFile | FileSource;

/**
 * The part of a table block the files read: its id, its kind, whether it is locked and its data.
 */
export interface TableHolder {
  readonly id: string;
  readonly kind: string;
  readonly locked: boolean;
  readonly table?: TableData | undefined;
}

/**
 * What attaching files needs: the table as the board holds it now, keeping a file in the vault
 * through the core, running the attach as one change, saying what happened, and showing a cover
 * from the bytes at hand before the vault is asked for it.
 */
export interface RowFileAdding {
  table(id: string): TableHolder | undefined;
  store(file: ChosenFile): Promise<RowFile>;
  run(calls: readonly CommandCall[]): Promise<boolean>;
  say(message: BoardMessage): void;
  prime?(file: RowFile, bytes: Uint8Array): void;
}

/**
 * What came of attaching files: the files attached, and each file refused with why.
 */
export interface FilesAttached {
  readonly attached: readonly RowFile[];
  readonly refused: readonly { readonly name: string; readonly reason: string }[];
}

/**
 * The longest a file name is shown in a message.
 */
const SHOWN_NAME = 60;

/**
 * The files the Open dialog offers for a row: the kinds a row holds. What is chosen is still told
 * by its bytes and its name in the core, never this list.
 */
export const ROW_FILE_ACCEPT = ".png,.jpg,.jpeg,.gif,.webp,.avif,.bmp,.svg,.pdf,.mp4,.webm,.mp3," +
  ".wav,.csv,.txt,.json,.bin";

/**
 * The size a primed picture is drawn at when the vault did not say.
 */
const PRIMED_SIDE = 512;

/**
 * A file's name as a message shows it: plain text, cut short.
 */
export function shownFileName(name: string): string {
  const plain = plainName(name);
  const shown = plain === "" ? translate("rowFiles.aFile") : plain;
  return shown.length > SHOWN_NAME ? `${shown.slice(0, SHOWN_NAME - 1)}…` : shown;
}

/**
 * Why files cannot go on `row` of table `id` now, or undefined when they can: a table or a row
 * that is gone, a table locked in place, or a row holding as many files as it may.
 */
export function attachRefusal(
  holder: TableHolder | undefined,
  row: string,
): string | undefined {
  if (holder === undefined || blockDefinition(holder.kind)?.fields.table !== true) {
    return translate("rowFiles.tableGone");
  }
  if (holder.locked) return translate("rowFiles.locked");
  const found = holder.table?.rows.find((each) => each.id === row);
  if (found === undefined) return translate("rowFiles.rowGone");
  if ((found.files?.length ?? 0) >= MAX_ROW_FILES) {
    return translate("rowFiles.full", { max: MAX_ROW_FILES });
  }
  return undefined;
}

/**
 * No bytes: what a kept file that is no picture carries on, since only a picture's are shown.
 */
const NO_BYTES = new Uint8Array();

/**
 * Keeps each file the vault holds in it, in order, refusing the rest by name, and answers the
 * files kept with a picture's bytes. At most `room` are kept; the ones past it are refused
 * unread. Each file is read only when its turn comes and let go once kept.
 */
async function storeFiles(
  files: readonly GivenFile[],
  room: number,
  adding: RowFileAdding,
  refused: { name: string; reason: string }[],
): Promise<{ readonly file: RowFile; readonly bytes: Uint8Array }[]> {
  const stored: { file: RowFile; bytes: Uint8Array }[] = [];
  for (const given of files) {
    const name = shownFileName(given.name);
    if (stored.length >= room) {
      refused.push({ name, reason: translate("rowFiles.full", { max: MAX_ROW_FILES }) });
      continue;
    }
    const chosen = "slice" in given ? await readChosenFile(given) : given;
    const kind = readRowFile(chosen.name, chosen.bytes);
    if (!kind.ok) {
      refused.push({ name, reason: kind.message });
      continue;
    }
    try {
      const file = await adding.store(chosen);
      stored.push({ file, bytes: isPictureAsset(file.asset) ? chosen.bytes : NO_BYTES });
    } catch (error) {
      // The core's refusal (a full drive, a kind it would not keep) is said with the file's name.
      refused.push({
        name,
        reason: error instanceof Error ? error.message : translate("rowFiles.notKept"),
      });
    }
  }
  return stored;
}

/**
 * Says what attaching did: the first refusal by name and how many more, or how many were
 * attached.
 */
function sayAttached(result: FilesAttached, adding: RowFileAdding): void {
  const [first] = result.refused;
  if (first === undefined) {
    if (result.attached.length > 0) {
      adding.say(translate("rowFiles.attached", { count: result.attached.length }));
    }
    return;
  }
  const said = translate("rowFiles.refused", { name: first.name, reason: first.reason });
  adding.say(
    result.refused.length > 1
      ? translate("rowFiles.andMore", { said, count: result.refused.length - 1 })
      : said,
  );
}

/**
 * Attaches `files` to the end of `row`'s files on table `table`: each read and kept in the vault,
 * the ones it does not keep refused by name, then all the rest attached as one change. Nothing is
 * attached to a table or row that is gone, or locked, by the time the files are kept.
 */
export async function attachFiles(
  table: string,
  row: string,
  files: readonly GivenFile[],
  adding: RowFileAdding,
): Promise<FilesAttached> {
  const before = attachRefusal(adding.table(table), row);
  if (before !== undefined) {
    adding.say(before);
    return { attached: [], refused: [] };
  }
  const held = adding.table(table)?.table?.rows.find((each) => each.id === row)?.files?.length ?? 0;
  const refused: { name: string; reason: string }[] = [];
  const stored = await storeFiles(files, MAX_ROW_FILES - held, adding, refused);
  // The row may have gone, or the table been locked, while the files were kept.
  const after = stored.length === 0 ? undefined : attachRefusal(adding.table(table), row);
  if (after !== undefined) {
    adding.say(translate("rowFiles.notAttached", { reason: after }));
    return { attached: [], refused };
  }
  for (const { file, bytes } of stored) {
    if (isPictureAsset(file.asset)) adding.prime?.(file, bytes);
  }
  const attach: CommandCall = {
    command: "board.table.row.attach",
    input: { id: table, row, files: stored.map(({ file }) => file) },
  };
  const ran = stored.length > 0 && await adding.run([attach]);
  const result = { attached: ran ? stored.map(({ file }) => file) : [], refused };
  sayAttached(result, adding);
  return result;
}

/**
 * Reads a file as far as a byte past the largest a row holds (enough to refuse a larger one by
 * name); one the platform cannot read (a folder, a file gone) is answered empty under its name,
 * which the reading of its kind refuses.
 */
export async function readChosenFile(file: FileSource): Promise<ChosenFile> {
  try {
    const buffer = await file.slice(0, MAX_ROW_FILE_BYTES + 1).arrayBuffer();
    return { name: file.name, bytes: new Uint8Array(buffer) };
  } catch (error) {
    // A folder, or a file gone before it was read: the platform refuses either with a
    // DOMException, and the empty bytes are refused by name.
    if (!(error instanceof DOMException)) throw error;
    return { name: file.name, bytes: new Uint8Array() };
  }
}

/**
 * What saving a row's file needs: Windows' save dialog, or null where it cannot be shown,
 * the core's writing of the file where the person chose, and saying what happened.
 */
export interface RowFileSaving {
  readonly choose: SaveDialog | null;
  save(input: {
    readonly table: string;
    readonly row: string;
    readonly asset: string;
    readonly folder: string;
    readonly fileName: string;
  }): Promise<SavedFiles>;
  say(message: BoardMessage): void;
}

/**
 * Asks Windows' save dialog where to save file `asset` of `row` on table `holder`, its name
 * filled in, and saves it there through the core, never replacing a file; says where it went, or
 * why not (a row or a file someone removed, no dialog, a refusal). Answers whether it was saved.
 */
export async function saveRowFile(
  holder: TableHolder | undefined,
  row: string,
  asset: string,
  saving: RowFileSaving,
): Promise<boolean> {
  // The file must still be on the row, and the dialog must be one Windows can show.
  const file = holder?.table?.rows.find((each) => each.id === row)?.files
    ?.find((each) => each.asset === asset);
  if (holder === undefined || file === undefined) {
    saving.say(failure(translate("rowFiles.fileGone")));
    return false;
  }
  const name = shownFileName(file.name);
  if (saving.choose === null) {
    saving.say(failure(translate("rowFiles.noDialog")));
    return false;
  }
  // The dialog asks where, its name the file's own kind; the core writes it there.
  const extension = rowFileExtension(file.asset) ?? "bin";
  try {
    const place = await saving.choose({
      title: translate("rowFiles.saveTitle", { name }),
      startIn: null,
      fileName: savedFileName(file.name, file.asset),
      extension,
      typeName: translate("rowFiles.typeName", { extension: extension.toUpperCase() }),
    });
    if (place === null) return false;
    const { folder, fileName } = place;
    const result = await saving.save({
      table: holder.id,
      row,
      asset: file.asset,
      folder,
      fileName,
    });
    const written = result.written[0] ?? fileName;
    saving.say(translate("rowFiles.saved", { name: plainName(written) }));
    return true;
  } catch (error) {
    saving.say(
      failure(translate("rowFiles.notSaved", {
        name,
        reason: error instanceof Error ? error.message : translate("rowFiles.notKept"),
      })),
    );
    return false;
  }
}

/**
 * The table's row under board point `point` of `block` that dropped files are attached to, with
 * its box on the board, or null: no table, a table locked in place, or a point on its title bar,
 * its row of names or between its cards.
 */
export function dropRowAt(
  block: SceneBlock | undefined,
  point: { readonly x: number; readonly y: number },
): { readonly table: string; readonly row: string; readonly box: Rect } | null {
  if (block?.table === undefined || blockDefinition(block.kind)?.fields.table !== true) return null;
  if (block.locked) return null;
  const row = rowAt(block.table, block.w, point.x - block.x, point.y - block.y);
  const box = row === null ? null : rowBox(block.table, block.w, row.id);
  if (row === null || box === null) return null;
  return {
    table: block.id,
    row: row.id,
    box: { x: block.x + box.x, y: block.y + box.y, w: box.w, h: box.h },
  };
}

/**
 * A table's row files on one open board, through the board editor's host: the drop on a row,
 * Attach files and Download.
 */
export class RowFiles {
  readonly #host: BoardEditorHost;

  constructor(host: BoardEditorHost) {
    this.#host = host;
  }

  /**
   * The row of table `id` under board point `at` that files dropped there go on, or null for the
   * board's own drop; a board that keeps no file takes none on a row.
   */
  dropTarget(id: string, at: { readonly x: number; readonly y: number }): BoardDropTarget | null {
    if (this.#host.storeFile === undefined) return null;
    const row = dropRowAt(this.#host.block(id), at);
    if (row === null) return null;
    return { box: row.box, take: (files) => this.attach(row.table, row.row, files) };
  }

  /**
   * Runs Attach files or Download, its input already read: true when `name` is one of them.
   */
  command(name: string, input: unknown): boolean {
    if (name === "app.table.row.attach") {
      const read = TABLE_ROW_INPUT.read(input, "input");
      this.open(read.block, read.row);
      return true;
    }
    if (name === "app.table.file.download") {
      const read = TABLE_FILE_INPUT.read(input, "input");
      void this.download(read.block, read.row, read.asset);
      return true;
    }
    return false;
  }

  /**
   * Opens Windows' Open dialog for files to attach to `row` of table `block`; a board that takes
   * no writes says why and opens nothing.
   */
  open(block: string, row: string): void {
    const host = this.#host;
    if (host.refusesWrite() || host.openFiles === undefined) return;
    void host.openFiles({ accept: ROW_FILE_ACCEPT, multiple: true }).then((files) =>
      // Canceled, nothing is attached and nothing is said; each file is read when its turn comes.
      files.length === 0 ? undefined : this.attach(block, row, files)
    );
  }

  /**
   * Attaches `files` to `row` of table `table`: each the vault keeps stored through the core, then
   * all attached as one change; the rest refused by name in the status line.
   */
  async attach(table: string, row: string, files: readonly GivenFile[]): Promise<FilesAttached> {
    const host = this.#host;
    const store = host.storeFile;
    if (store === undefined) return { attached: [], refused: [] };
    return await attachFiles(table, row, files, {
      table: (id) => host.block(id),
      store: (file) => store(file),
      run: async (calls) => {
        const outcome = await host.run(calls, null);
        if (!outcome.ok) host.say(failure(host.refusal(outcome)));
        return outcome.ok;
      },
      say: (message) => host.say(message),
      prime: (file, bytes) =>
        host.primePicture?.({
          asset: file.asset,
          width: file.width ?? PRIMED_SIDE,
          height: file.height ?? PRIMED_SIDE,
        }, bytes),
    });
  }

  /**
   * Saves file `asset` of `row` on table `block` outside the vault: Windows' save dialog asks
   * where, its name filled in, and the core writes it there, never replacing a file.
   */
  async download(block: string, row: string, asset: string): Promise<boolean> {
    const host = this.#host;
    const save = host.saveRowFile;
    return await saveRowFile(host.block(block), row, asset, {
      choose: save === undefined ? null : host.saveDialog?.() ?? null,
      save: (input) =>
        save === undefined ? Promise.resolve({ folder: "", written: [] }) : save(input),
      say: (message) => host.say(message),
    });
  }
}
