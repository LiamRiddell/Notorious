/**
 * @module
 * The files of a table's held row as its toolbar shows them (#1411, ADR-0331): Attach files in
 * the Row menu, and the Files popover's data and rows. Every action is one registered command:
 * attaching opens Windows' Open dialog (`app.table.row.attach`), saving opens its save dialog
 * (`app.table.file.download`), and choosing the cover, moving a file and taking one away are
 * `board.table.row.cover`, `.file.move` and `.file.remove`, one change and one undo step each, an
 * agent's MCP tools too. Folded into More, each file is a submenu of the same actions, so the
 * keyboard reaches every one of them there as well.
 *
 * ```mermaid
 * flowchart LR
 *   HELD["The held cell's row"] --> DATA["filesData: the row's files"]
 *   DATA --> PANEL["The Files popover"]
 *   DATA --> MORE["fileRows: More's submenus"]
 *   PANEL & MORE -->|"one command"| RUN["app.table.*, board.table.row.*"]
 * ```
 */
import {
  isPictureAsset,
  MAX_ROW_FILES,
  type RowFile,
  rowFileExtension,
} from "@notorious/model/blocks";
import { type ActionTarget, type MenuRow } from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import { cellPlace } from "./cellReading.ts";
import { call, type HeldTable } from "./tableMenus.ts";

/**
 * What the Files popover reads: the table, the held row and where it stands, and its files.
 */
export interface FilesData {
  readonly id: string;
  readonly row: string;
  readonly place: number;
  readonly files: readonly RowFile[];
}

/**
 * The held row's files, for the Files popover.
 */
export function filesData(held: HeldTable): FilesData {
  const place = cellPlace(held.table, { row: held.row.id, column: held.column.id }).row;
  return { id: held.id, row: held.row.id, place, files: held.row.files ?? [] };
}

/**
 * Attaching files to the row: Windows' Open dialog, dimmed with why on a full row.
 */
export function attachAction(data: Pick<FilesData, "id" | "row" | "files">): ActionTarget {
  return { command: "app.table.row.attach", input: { block: data.id, row: data.row } };
}

/**
 * Why no more files can be attached to the row, or undefined when they can.
 */
export function attachRefused(data: Pick<FilesData, "files">): string | undefined {
  return data.files.length >= MAX_ROW_FILES
    ? translate("table.fileLimit", { max: MAX_ROW_FILES })
    : undefined;
}

/**
 * The Row menu's Attach files row.
 */
export function attachRow(held: HeldTable): MenuRow {
  const data = filesData(held);
  const refused = attachRefused(data);
  return {
    id: "row.attach",
    label: translate("table.attachFiles"),
    icon: "upload",
    ...(refused === undefined ? {} : { disabled: refused }),
    does: attachAction(data),
  };
}

/**
 * The kit icon a file is shown with, by its kind.
 */
export function fileIcon(asset: string): string {
  const extension = rowFileExtension(asset);
  if (isPictureAsset(asset) || extension === "avif") return "image";
  if (extension === "mp4" || extension === "webm") return "video";
  if (extension === "mp3" || extension === "wav") return "headphones";
  if (extension === "bin" || extension === null) return "files";
  return "file-text";
}

/**
 * A file's size as a person reads it: bytes, kilobytes or megabytes, to one decimal place.
 */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return translate("table.fileBytes", { size: bytes });
  if (bytes < 1024 * 1024) {
    return translate("table.fileKilobytes", { size: Math.round(bytes / 102.4) / 10 });
  }
  return translate("table.fileMegabytes", { size: Math.round(bytes / 104_857.6) / 10 });
}

/**
 * Downloading a file: Windows' save dialog, then the core writes it there.
 */
export function downloadAction(data: Pick<FilesData, "id" | "row">, asset: string): ActionTarget {
  return { command: "app.table.file.download", input: { block: data.id, row: data.row, asset } };
}

/**
 * Making a picture the row's cover, or taking the cover away when it is the cover.
 */
export function coverAction(data: Pick<FilesData, "id" | "row">, file: RowFile): ActionTarget {
  return call("board.table.row.cover", {
    id: data.id,
    row: data.row,
    asset: file.cover === true ? null : file.asset,
  });
}

/**
 * Moving a file to place `to` among the row's files.
 */
export function moveAction(
  data: Pick<FilesData, "id" | "row">,
  asset: string,
  to: number,
): ActionTarget {
  return call("board.table.row.file.move", { id: data.id, row: data.row, asset, to });
}

/**
 * Taking a file away from the row.
 */
export function removeAction(data: Pick<FilesData, "id" | "row">, asset: string): ActionTarget {
  return call("board.table.row.file.remove", { id: data.id, row: data.row, asset });
}

/**
 * One file's actions as a submenu of More: download it, choose it as the cover (a picture), move
 * it up or down, take it away. A row that cannot run says why.
 */
function fileRow(data: FilesData, file: RowFile, at: number): MenuRow {
  // Download first, then the cover (a picture's only), the moves and the removal.
  const picture = isPictureAsset(file.asset);
  const items: MenuRow[] = [
    {
      id: "file.download",
      label: translate("table.download"),
      icon: "download",
      does: downloadAction(data, file.asset),
    },
    {
      id: "file.cover",
      label: translate(file.cover === true ? "table.removeCover" : "table.useAsCover"),
      icon: "star",
      ...(picture ? {} : { disabled: translate("table.onlyPictures") }),
      does: coverAction(data, file),
    },
    {
      id: "file.up",
      label: translate("table.moveFileUp"),
      icon: "chevron-up",
      ...(at === 0 ? { disabled: translate("table.firstFile") } : {}),
      does: moveAction(data, file.asset, Math.max(0, at - 1)),
    },
    {
      id: "file.down",
      label: translate("table.moveFileDown"),
      icon: "chevron-down",
      ...(at === data.files.length - 1 ? { disabled: translate("table.lastFile") } : {}),
      does: moveAction(data, file.asset, at + 1),
    },
    {
      id: "file.remove",
      label: translate("table.removeFile"),
      icon: "trash",
      danger: true,
      does: removeAction(data, file.asset),
    },
  ];
  return {
    id: `file.${file.asset}`,
    label: file.name,
    icon: fileIcon(file.asset),
    does: { items },
  };
}

/**
 * The Files popover folded into More: Attach files, then a submenu for each file.
 */
export function fileRows(data: FilesData): readonly MenuRow[] {
  const refused = attachRefused(data);
  return [
    {
      id: "files.attach",
      label: translate("table.attachFiles"),
      icon: "upload",
      ...(refused === undefined ? {} : { disabled: refused }),
      does: attachAction(data),
    },
    ...data.files.map((file, at) => fileRow(data, file, at)),
  ];
}
