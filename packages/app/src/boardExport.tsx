/**
 * @module
 * The Export dialog for the board on screen (#1735, ADR-0513): it hands the dialog what the board
 * knows (its selection, its frames, how many Mermaid diagrams it holds, the size each part of it
 * would paint) and turns the dialog's request into the core's export command, `app.board.export`,
 * or `app.vault.export` for a backup of the whole vault. Cancel is `app.export.cancel`. Draw an area
 * is the board's own overlay (`drawAreaSession.ts`), which the dialog steps aside for.
 */
import { type ReactNode, useMemo, useState } from "react";
import { blocksBounds, type SceneBlock } from "@notorious/canvas";
import { AGENT_STOPPED, type BoardExportFormat, EXPORT_RESULT } from "@notorious/protocol";
import type { Bridge } from "./bridge.ts";
import type { BoardController } from "./boardController.ts";
import { showsDiagram } from "./boardDiagrams.ts";
import { beginDrawArea } from "./drawAreaSession.ts";
import { ExportDialog, type ExportRequest, pictureInput } from "./exportDialog.tsx";
import { type AreaRect, type ExportArea, PICTURE_ROOM } from "./exportOptions.ts";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The Documents folder from the default vault location (`Documents\Notorious`), where an
 * export is offered to go first.
 */
export function documentsFolder(vaultLocation: string): string {
  const separator = String.fromCodePoint(0x5c);
  const parts = vaultLocation.split(/[/\\]/);
  if (parts.length > 1 && parts.at(-1) === "Notorious") parts.pop();
  return parts.join(vaultLocation.includes(separator) ? separator : "/");
}

/**
 * Where the last export went in this session, offered first the next time.
 */
let lastExportFolder: string | null = null;

/**
 * The board format the last export of this session asked for, offered first the next time.
 */
let lastExportFormat: BoardExportFormat | null = null;

/**
 * The format the dialog opens on: the one a menu asked for (a frame's picture), else the last one
 * used this session, else PNG, the picture most first exports want (#4005).
 */
export function firstExportFormat(
  asked: BoardExportFormat | null | undefined,
  last: BoardExportFormat | null,
): BoardExportFormat {
  return asked ?? last ?? "png";
}

/**
 * The block ids a part of the board names: the selection's, a frame and what it holds, or none
 * for the whole board or an area drawn.
 */
export function blocksOfArea(
  area: ExportArea,
  frame: string | null,
  selection: readonly string[],
): readonly string[] | null {
  if (area === "selection") return [...selection];
  return area === "oneFrame" && frame !== null ? [frame] : null;
}

/**
 * The rectangle a picture of this part of the board shows, with the room a picture leaves round
 * its blocks, or null when the part holds none: the board's blocks, the selection's, or a frame
 * and what is inside it. An area drawn is its own rectangle, which the dialog knows.
 */
export function boundsOfArea(
  blocks: readonly SceneBlock[],
  area: ExportArea,
  frame: string | null,
  selection: readonly string[],
): AreaRect | null {
  const named = blocksOfArea(area, frame, selection);
  const wanted = named === null ? null : new Set(named);
  // The blocks by id once, and each block's answer kept, so a board of 10,000 is walked once and
  // every frame chain at most once (never a map for each block).
  const byId = new Map(blocks.map((each) => [each.id, each]));
  const answered = new Map<string, boolean>();
  const inside = (block: SceneBlock): boolean => {
    if (wanted === null) return true;
    // A block is in the part when it, or a frame above it, is named; a loop is walked once.
    const walked: string[] = [];
    let found = false;
    for (let at: SceneBlock | undefined = block; at !== undefined;) {
      const known = answered.get(at.id);
      if (known !== undefined) {
        found = known;
        break;
      }
      if (walked.includes(at.id)) break;
      walked.push(at.id);
      if (wanted.has(at.id)) {
        found = true;
        break;
      }
      at = at.parent === null ? undefined : byId.get(at.parent);
    }
    for (const id of walked) answered.set(id, found);
    return found;
  };
  const bounds = blocksBounds(blocks.filter(inside));
  if (bounds === null) return null;
  return {
    x: bounds.x - PICTURE_ROOM,
    y: bounds.y - PICTURE_ROOM,
    w: bounds.w + PICTURE_ROOM * 2,
    h: bounds.h + PICTURE_ROOM * 2,
  };
}

/**
 * The input of `app.board.export` for the dialog's request, from the blocks selected when the
 * dialog opened.
 */
export function boardExportInput(
  board: string,
  request: ExportRequest,
  selection: readonly string[],
): Record<string, unknown> {
  const blocks = blocksOfArea(request.area, request.frame, selection);
  return {
    board,
    format: request.format,
    folder: request.folder,
    ...(request.fileName === null ? {} : { fileName: request.fileName }),
    ...(blocks === null ? {} : { blocks: [...blocks] }),
    ...(request.area === "drawn" && request.drawn !== null ? { area: request.drawn } : {}),
    ...(request.look === null ? {} : pictureInput(request.look)),
    ...(request.comments ? { comments: true } : {}),
    ...(request.keepColors ? { keepColors: true } : {}),
  };
}

/**
 * The export dialog for the board on screen, writing through the core's export command.
 */
export function BoardExport(
  props: {
    readonly bridge: Bridge;
    readonly board: string;
    readonly name: string;
    readonly controller: BoardController | null;
  },
): ReactNode {
  // Kept as it was when the dialog opened, so a click behind it does not change what is exported.
  // A picture asked for from a menu (#236) shows its own blocks and is named after its frame.
  const picture = useBoardStore((state) => state.exportPicture);
  const [selection] = useState(picture?.blocks ?? props.controller?.selection ?? []);
  const [blocks] = useState(() => props.controller?.blocks() ?? []);
  const frames = useMemo(() => props.controller?.frames() ?? [], [props.controller]);
  // One object for the dialog's life, so what it works out from it is not worked out again.
  const support = useMemo(() => ({
    selected: selection.length,
    frames: frames.map((frame) => ({ id: frame.id, name: frame.name, depth: frame.depth })),
    bounds: (area: ExportArea, frame: string | null) =>
      boundsOfArea(blocks, area, frame, selection),
    // Draw an area steps the dialog aside; the board shows the area to draw (drawAreaMode.tsx).
    draw: beginDrawArea,
  }), [blocks, frames, selection]);
  const documents = useAppStore((state) => state.app?.defaultLocation ?? "");
  const { setExporting } = useBoardStore.getState();
  const progress = useAppStore((state) => state.exportProgress);
  const waiting = useAppStore((state) => state.folderWaiting);
  return (
    <ExportDialog
      name={picture?.name ?? props.name}
      initialFormat={firstExportFormat(picture === null ? null : picture.format, lastExportFormat)}
      diagrams={blocks.filter(showsDiagram).length}
      folder={lastExportFolder ?? documentsFolder(documents)}
      oneFile
      vaultBackup
      picture={support}
      progress={progress}
      waiting={waiting}
      onExport={(request) => {
        useAppStore.getState().setExportProgress(null);
        // A new export starts from what the core says next, never from a window it may have
        // closed while no event reached the page.
        useAppStore.getState().setFolderWaiting(false);
        if (request.format !== null) lastExportFormat = request.format;
        // A backup is the whole vault in JSON Canvas, in a folder of its own.
        if (request.format === null) {
          return props.bridge.command(
            "app.vault.export",
            { format: "canvas", folder: request.folder },
            EXPORT_RESULT,
          );
        }
        return props.bridge.command(
          "app.board.export",
          boardExportInput(props.board, request, selection),
          EXPORT_RESULT,
        );
      }}
      onCancel={async () =>
        (await props.bridge.command("app.export.cancel", {}, AGENT_STOPPED)).stopped > 0}
      onDone={(summary, folder, item) => {
        lastExportFolder = folder;
        setExporting(false);
        useBoardStore.getState().notifyExported(summary, item);
      }}
      onFailed={(message) => useBoardStore.getState().notify(message)}
      onClose={() => setExporting(false)}
    />
  );
}
