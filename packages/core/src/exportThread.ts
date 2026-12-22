/**
 * @module
 * Exporting a board to a folder the person chose (docs/product/app-flows.md, section 12). The
 * core turns the board into files in an open format (`exportBoard` in `@notorious/model`) and
 * starts an export worker fenced to that one folder to write them, so the core itself never
 * writes outside the app data folder and the open vault. A folder inside the open vault is
 * refused, so a vault never holds a copy of itself. Before the worker writes, the core asks the
 * shell for the free space of the folder's drive, and the worker refuses an export that will not
 * fit, with both sizes (#1381). The names the export had to change so every system accepts them
 * come back with what was written, for the done line to list.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: the board's blocks and results"] -->|"exportBoard"| FILES["Files: names and text"]
 *   CORE -->|"freeSpace"| SHELL["Shell: the drive's free space"]
 *   FILES -->|"export.write"| WORKER["Export worker<br/>fenced to the chosen folder"]
 *   SHELL -->|"free"| WORKER
 *   WORKER -->|"fits"| DISK["The chosen folder"]
 *   WORKER -->|"does not fit"| REFUSED["Refused: both sizes"]
 * ```
 */
import {
  CanceledError,
  IOError,
  LimitExceededError,
  NotFoundError,
  NotoriousError,
  toNotoriousError,
} from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  blocksOffBoard,
  type ContentExport,
  type ExportBoard,
  exportBoard,
  type ExportBoardAt,
  exportCollection,
  type ExportFile,
  type ExportFormat,
  type ExportLinks,
  type ExportRename,
  type ExportTemplate,
  NO_EXPORT_LINKS,
  NO_VAULT_BOARDS,
  selectedForExport,
  type VaultBoards,
} from "@notorious/model";
import {
  type BrandColor,
  EXPORT_PROGRESS_FIELDS,
  type ExportResultView,
  MAX_EXPORT_FILES,
  type StylePreset,
} from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { isWithin } from "@notorious/vault";
import { check, literal, object } from "@notorious/validation";
import type { BoardSnapshot } from "./boardView.ts";
import { EXPORT_THREAD, startThread } from "./threads.ts";
import type { VaultContent } from "./contentExportRun.ts";

/**
 * What an export answers: the folder written into and the names of the files written there,
 * the Core API's `EXPORT_RESULT`.
 */
export type ExportResult = ExportResultView;

/**
 * Told how far an export has got: files written of all of them.
 */
export type ExportProgressListener = (written: number, total: number) => void;

/**
 * The export worker's progress report.
 */
export const EXPORT_PROGRESS = object({
  type: literal("export.progress"),
  ...EXPORT_PROGRESS_FIELDS,
});

/**
 * How long one export may take to write, before the core stops waiting.
 */
const EXPORT_TIMEOUT_MS = 120_000;

/**
 * Why an export folder cannot be used, or undefined when it can.
 */
export function exportFolderProblem(folder: string, vault: string | null): string | undefined {
  if (vault !== null && (folder === vault || isWithin(vault, folder))) {
    return "Choose a folder outside the vault, so the vault never holds a copy of itself";
  }
  return undefined;
}

/**
 * Reads a picture's original from the vault by its blob name, or answers null for one the vault
 * does not hold, which the export leaves out (ADR-0117).
 */
export type PictureReader = (asset: string) => Promise<Uint8Array | null>;

/**
 * No pictures: an export made without a vault writes no originals.
 */
export const NO_PICTURES: PictureReader = (): Promise<null> => Promise.resolve(null);

/**
 * Asks how many bytes are free on the drive that holds a folder, or answers null when that cannot
 * be known; the shell's dialog answers it in the app (#1381).
 */
export type SpaceProbe = (folder: string) => Promise<number | null>;

/**
 * No probe: the free space is never known, and an export writes until the drive says it is full.
 */
export const NO_SPACE_PROBE: SpaceProbe = (): Promise<null> => Promise.resolve(null);

/**
 * What a board export reads of the command's input beyond the format and the folder: whether
 * Markdown keeps text colors (#1743), and the blocks to write when it is of a selection (#2612).
 * The command's schema has checked both; a value of another shape reads as the default.
 */
export function boardExportOptions(
  input: unknown,
): { readonly keepColors: boolean; readonly selection: readonly string[] | null } {
  const named = ownField(input, "blocks");
  const ids = Array.isArray(named)
    ? named.filter((id): id is string => typeof id === "string")
    : [];
  return {
    keepColors: ownField(input, "keepColors") === true,
    selection: ids.length === 0 ? null : ids,
  };
}

/**
 * Refuses a selection that names a block the board does not hold, by the first such id (cut to 64
 * characters) and how many there are, before anything is written (#2612).
 */
function refuseBlocksOffBoard(board: ExportBoard, selection: readonly string[]): void {
  const missing = blocksOffBoard(board, selection);
  if (missing.length === 0) return;
  throw new NotFoundError({
    code: "item.not-found",
    message: `no block ${(missing[0] ?? "").slice(0, 64)} on the board`,
    context: { what: "block", count: missing.length },
  });
}

/**
 * Writes `snapshot` as `format` into `folder`, which must already exist and be resolved
 * (canonicalFolder), through an export worker fenced to it, with each picture's original read
 * through `pictures` and the drive's free space asked of `space` first. `input` is the command's
 * (`boardExportOptions`): with `blocks`, only those blocks and what their frames hold are written
 * (#2612), and one the board does not hold refuses the export `item.not-found`.
 */
export function exportToFolder(
  snapshot: BoardSnapshot,
  name: string,
  format: ExportFormat,
  folder: string,
  fileName: string | null = null,
  progress: ExportProgressListener = () => {},
  links: ExportLinks = NO_EXPORT_LINKS,
  pictures: PictureReader = NO_PICTURES,
  space: SpaceProbe = NO_SPACE_PROBE,
  input: unknown = null,
): Promise<ExportResult> {
  const renames: ExportRename[] = [];
  const options = boardExportOptions(input);
  // JSON Canvas is always the whole board; the text formats may be of a selection.
  const selection = format === "canvas" ? null : options.selection;
  const { keepColors } = options;
  const whole = { ...boardForExport(name, snapshot), links };
  try {
    if (selection !== null) refuseBlocksOffBoard(whole, selection);
  } catch (error) {
    return Promise.reject(toNotoriousError(error, "core"));
  }
  const files = exportBoard(
    selection === null ? whole : selectedForExport(whole, selection),
    format,
    renames,
    { keepColors },
  );
  return writeToFolder(named(files, format, fileName), folder, progress, pictures, {
    space,
    renames,
  });
}

/**
 * The files with the one JSON Canvas file renamed to `fileName`, the name the person typed in
 * the Save dialog; Markdown, or no name given, keeps the names the export chose.
 */
export function named(
  files: readonly ExportFile[],
  format: ExportFormat,
  fileName: string | null,
): ExportFile[] {
  // The one JSON Canvas file is renamed; the pictures beside it keep their names.
  const texts = files.filter((file) => file.asset === undefined);
  if (fileName === null || format !== "canvas" || texts.length !== 1) return [...files];
  return files.map((file) => file.asset === undefined ? { ...file, name: fileName } : file);
}

/**
 * A board as the export formats read it: its blocks, connectors and each note's results.
 */
export function boardForExport(
  name: string,
  snapshot: BoardSnapshot,
  id?: string,
): ExportBoard {
  return {
    name,
    blocks: snapshot.blocks,
    connectors: snapshot.connectors,
    results: new Map(snapshot.results.map((note) => [note.block, note.lines])),
    tags: snapshot.tags,
    layers: snapshot.layers,
    comments: snapshot.comments,
    ...(id === undefined ? {} : { id }),
  };
}

/**
 * No content beside the boards: a project's export, or a vault whose blocks point at nothing.
 */
const NO_CONTENT: Pick<VaultContent, "files" | "links"> = { files: [], links: new Map() };

/**
 * Writes a project's or the vault's boards, each in its project's folder, into a new folder
 * named after it in `folder` (exportCollection in `@notorious/model`), each board link naming
 * its board's file as `vault` knows it. A vault's export gives its brand colors, written as
 * `brand-colors.json` at the top, its templates, written in `templates` there, and its style
 * presets, written as `style-presets.json`; a project's gives none of them, and `content`, the
 * files of the content its blocks point at (#1676, `contentExportRun.ts`), written beside them. The
 * drive's free space is asked of `space` first. A kind's writer that throws (a plugin package's, ADR-0368) refuses the
 * export whole as a typed error, before anything is written.
 */
export function exportCollectionToFolder(
  name: string,
  boards: readonly ExportBoardAt[],
  format: ExportFormat,
  folder: string,
  progress: ExportProgressListener = () => {},
  vault: VaultBoards = NO_VAULT_BOARDS,
  pictures: PictureReader = NO_PICTURES,
  brandColors: readonly BrandColor[] = [],
  templates: readonly ExportTemplate[] = [],
  stylePresets: readonly StylePreset[] = [],
  space: SpaceProbe = NO_SPACE_PROBE,
  content: Pick<VaultContent, "files" | "links"> = NO_CONTENT,
): Promise<ExportResult> {
  const renames: ExportRename[] = [];
  let files: ExportFile[];
  try {
    files = exportCollection(
      name,
      boards,
      format,
      vault,
      brandColors,
      templates,
      stylePresets,
      renames,
      content.links,
    );
  } catch (error) {
    return Promise.reject(toNotoriousError(error, "core"));
  }
  return writeToFolder(files, folder, progress, pictures, {
    space,
    renames,
    content: content.files,
  });
}

/**
 * The files the export worker writes: each text file as it is, and each picture's original read
 * through `pictures`, one the vault does not hold left out.
 */
export async function withPictures(
  files: readonly ExportFile[],
  pictures: PictureReader,
): Promise<({ name: string; text: string } | { name: string; bytes: Uint8Array })[]> {
  const read = await Promise.all(files.map(async (file) => {
    if (file.asset === undefined) return [{ name: file.name, text: file.text }];
    const bytes = await pictures(file.asset).catch((error) => loggedFallback(error, null, "core"));
    return bytes === null ? [] : [{ name: file.name, bytes }];
  }));
  return read.flat();
}

/**
 * Why writing failed, as a person reads it: a full disk is said plainly, with what is kept.
 */
export function writeFailure(message: string): string {
  return /no space|disk full|not enough space|os error 112|os error 28\b/i.test(message)
    ? "There isn't enough space on that drive. What was written is kept; free some space and export again"
    : message;
}

/**
 * Writes the files through an export worker fenced to `folder`.
 */
async function writeToFolder(
  exported: readonly ExportFile[],
  folder: string,
  progress: ExportProgressListener,
  pictures: PictureReader,
  options: WriteOptions,
): Promise<ExportResult> {
  // The content files go in the same write, so the space check and the top folder count them.
  return await writeFilesToFolder(
    [...await withPictures(exported, pictures), ...(options.content ?? [])],
    folder,
    progress,
    options,
  );
}

/**
 * What else an export is written with: where the drive's free space is asked, the names the
 * export changed so every system accepts them (#1381), and the content files written beside.
 */
export interface WriteOptions {
  readonly space?: SpaceProbe;
  readonly renames?: readonly ExportRename[];
  /**
   * Files written beside the boards': the content their blocks point at (#1676).
   */
  readonly content?: readonly WorkerFile[];
  /**
   * The export a person may cancel (#1735): its signal is read before the worker starts, after the
   * drive's free space is asked, and never during the write, so a file is whole or not there.
   */
  readonly run?: ExportRun | null;
}

/**
 * An export a person may cancel: the signal Cancel aborts, and whether the export has begun
 * writing, after which Cancel is too late and says so.
 */
export interface ExportRun {
  readonly signal: AbortSignal;
  writing: boolean;
}

/**
 * Throws the cancel error when `run` was canceled.
 */
function refuseCanceled(run: ExportRun | null | undefined): void {
  if (run?.signal.aborted === true) {
    throw new CanceledError({ message: "The export was canceled before anything was written" });
  }
}

/**
 * The bytes free on `folder`'s drive as `space` answers them, or null when they cannot be known: a
 * probe that fails, or answers anything but a whole number of bytes, lets the export go on, the
 * drive itself refusing it if it fills, and why it failed is logged.
 */
export async function freeSpaceOf(folder: string, space: SpaceProbe): Promise<number | null> {
  const free = await space(folder).catch((error: unknown) => loggedFallback(error, null, "core"));
  return typeof free === "number" && Number.isSafeInteger(free) && free >= 0 ? free : null;
}

/**
 * The names the export changed, each listed once, under the name the worker wrote it as: a file
 * the worker numbered past one already in the folder is listed by its number. A rename none of the
 * written files holds (the one JSON Canvas file the person named in the Save dialog) is left out.
 */
export function writtenRenames(
  renames: readonly ExportRename[],
  sent: readonly { readonly name: string }[],
  written: readonly string[],
): ExportRename[] {
  // Where each name is first used: which file sent, and how deep in its path.
  const places = new Map<string, readonly [number, number]>();
  sent.forEach((file, index) => {
    file.name.split("/").forEach((part, depth) => {
      if (!places.has(part)) places.set(part, [index, depth]);
    });
  });
  const listed = new Map<string, ExportRename>();
  for (const rename of renames) {
    const place = places.get(rename.to);
    if (place === undefined) continue;
    const to = written[place[0]]?.split("/")[place[1]] ?? rename.to;
    listed.set(`${rename.from}\u0000${to}`, { from: rename.from, to });
  }
  return [...listed.values()].slice(0, MAX_EXPORT_FILES);
}

/**
 * The refusal of an export that did not fit, as the export worker gave it: a LimitExceededError
 * with the worker's words, both sizes, or null for any other failure.
 */
export function spaceRefusal(error: unknown): LimitExceededError | null {
  const cause = error instanceof Error ? error.cause : undefined;
  if (!(cause instanceof NotoriousError) || cause.code !== "export.no-space") return null;
  return new LimitExceededError({
    code: "export.no-space",
    message: cause.message,
    part: "core",
    // The sizes the worker measured go on to the page as the refusal's facts (#2991).
    context: cause.context,
    cause: error,
  });
}

/**
 * A file the export worker writes: text, a picture's original or a table row's file, a rendered
 * PNG (ADR-0179), or a row's file saved where the person chose (#1411).
 */
export type WorkerFile =
  & (
    | { readonly name: string; readonly text: string }
    | { readonly name: string; readonly bytes: Uint8Array }
    | { readonly name: string; readonly rendered: Uint8Array }
    | { readonly name: string; readonly saved: Uint8Array }
  )
  & { readonly zone?: boolean };

/**
 * The files the export runner's content half wrote (#1676), under `top`, as the export worker
 * takes them: a dataset's text as text, a file's bytes saved under its safe name, each marked
 * from the internet when nobody added it on this device.
 */
export function contentWorkerFiles(exported: ContentExport, top: string): WorkerFile[] {
  return exported.files.map((file) => {
    const name = `${top}/${file.path}`;
    const zone = file.zone === null ? {} : { zone: true };
    return typeof file.contents === "string"
      ? { name, text: file.contents, ...zone }
      : { name, saved: file.contents, ...zone };
  });
}

/**
 * Writes `files` through an export worker fenced to `folder`. The one place a worker is started,
 * so a rendered picture is held to the same fence, the same check of the drive's free space and
 * the same failure words as every export.
 */
export async function writeFilesToFolder(
  files: readonly WorkerFile[],
  folder: string,
  progress: ExportProgressListener = () => {},
  options: WriteOptions = {},
): Promise<ExportResult> {
  // Nothing to write (boards with no notes, as Markdown) starts no worker and makes no folder.
  if (files.length === 0) return { folder, written: [] };
  // A canceled export writes nothing: the worker is not started.
  refuseCanceled(options.run);
  // Asked before the worker starts, so a drive that will not hold the export is refused first.
  const free = await freeSpaceOf(folder, options.space ?? NO_SPACE_PROBE);
  // A cancel that came while the drive was asked still stops the export; from here it is writing.
  refuseCanceled(options.run);
  if (options.run !== undefined && options.run !== null) options.run.writing = true;
  const thread = await startThread(EXPORT_THREAD, {
    vault: folder,
    searchIndex: folder,
    exportFolder: folder,
  });
  // The worker reports every few files; a report that is not well formed is ignored.
  thread.channel.onNotice((data) => {
    const notice = check(EXPORT_PROGRESS, data, "export.progress");
    if (notice.ok) progress(notice.value.written, notice.value.total);
  });
  try {
    const reply = await thread.channel.call(
      { type: "export.write", folder, files, free },
      [],
      EXPORT_TIMEOUT_MS,
    );
    const answered = ownField(reply["value"], "written");
    const written = Array.isArray(answered) ? answered.map(String) : [];
    const renamed = writtenRenames(options.renames ?? [], files, written);
    return { folder, written, ...(renamed.length === 0 ? {} : { renamed }) };
  } catch (error) {
    // An export that did not fit was refused before anything was written, with both sizes.
    const refused = spaceRefusal(error);
    if (refused !== null) throw refused;
    throw new IOError({
      message: writeFailure(error instanceof Error ? error.message : String(error)),
      part: "core",
      cause: error,
    });
  } finally {
    thread.channel.close();
  }
}
