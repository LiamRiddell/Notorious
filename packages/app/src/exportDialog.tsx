/**
 * @module
 * The export dialog for a board (S-EXPORT, docs/product/app-flows.md, section 12; design
 * specification 4.20.2, ADR-0513): Format as one segmented control (Picture, PDF, Markdown, CSV,
 * JSON Canvas, Diagrams where the board has them, Vault backup), the picture's file type under it
 * (PNG, JPG, SVG), then Area, Scale and Background for what is painted, the size the picture will
 * have, and where to write it, outside the vault (ADR-0010). One board as one file is typed or
 * chosen with Browse in Windows' save dialog; everything else goes into a folder. Every option is
 * live for every person: one that cannot apply says why beside the control, never a plan. Export
 * is never paid and never hidden.
 */
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { BoardExportFormat, ExportResultView } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { joinPath, splitPath } from "./folderField.tsx";
import { Destination } from "./exportDestination.tsx";
import { canDrawArea, type DrawAreaRequest, useDrawArea } from "./exportDraw.ts";
import { formatsFor, type Translate, useTranslate } from "./language.ts";
import { Dialog } from "./overlays.tsx";
import { WithMessages } from "./withMessages.tsx";
import { PAGE_PLUGINS } from "./pagePlugins.ts";
import {
  type AreaRect,
  commandFormat,
  type DiagramType,
  EXPORT_KINDS,
  type ExportArea,
  type ExportKind,
  MAX_PICTURE_PIXELS,
  nameWithExtension,
  ofSelectionOnly,
  paintsBoard,
  pictureSize,
  type PictureType,
  readWidth,
  type ScaleChoice,
  singleFileExtension,
  takesArea,
  takesWidth,
  withExtension,
} from "./exportOptions.ts";
import { AreaFields, LookFields, showsArea } from "./exportFields.tsx";
import { FormatFields } from "./exportFormat.tsx";
import { FailureNotice, RunProgress, StatusLine, stoppable, useExportRun } from "./exportRun.tsx";

/**
 * What an export answers: the protocol's shared model of an export's result.
 */
export type ExportOutcome = ExportResultView;

/**
 * The most names the done line lists that the export changed so Windows accepts them; the rest
 * are counted.
 */
export const LISTED_RENAMES = 3;

/**
 * The sentence after the done line naming what the export renamed so Windows accepts it (#1381):
 * each name as it was, in quotes, and the name it was written under, at most LISTED_RENAMES of
 * them and how many more; empty when nothing was renamed.
 */
export function renamedSentence(renamed: ExportOutcome["renamed"]): string {
  if (renamed === undefined || renamed.length === 0) return "";
  const listed = renamed.slice(0, LISTED_RENAMES).map((rename) =>
    `“${rename.from}” as ${rename.to}`
  );
  const more = renamed.length - listed.length;
  const tail = more > 0 ? `${listed.join(", ")} and ${more} more` : joinedWithAnd(listed);
  return `Renamed so Windows accepts ${renamed.length === 1 ? "it" : "them"}: ${tail}`;
}

/**
 * Items as a sentence lists them: "a", "a and b", "a, b and c".
 */
function joinedWithAnd(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

/**
 * A line saying what an export wrote: the one file, or how many, and where, followed by what it
 * renamed so Windows accepts it.
 */
export function exportSummary(name: string, outcome: ExportOutcome): string {
  const said = writtenSummary(name, outcome);
  const renamed = renamedSentence(outcome.renamed);
  return renamed === "" ? said : `${said}. ${renamed}`;
}

/**
 * The part of the done line that says what was written and where.
 */
function writtenSummary(name: string, outcome: ExportOutcome): string {
  const count = outcome.written.length;
  const [first] = outcome.written;
  if (first === undefined) return `${name} had nothing to export`;
  // A picture scaled down to fit says so after the file it wrote.
  if (outcome.note !== undefined && count === 1 && !first.includes("/")) {
    return `Exported ${first} to ${outcome.folder}. ${outcome.note}`;
  }
  // A project or a vault goes into a folder of its own, named first in each file's place.
  const top = first.split("/");
  if (top.length > 1) {
    const separator = outcome.folder.includes("\\") ? "\\" : "/";
    return `Exported ${name} to ${outcome.folder}${separator}${top[0]}`;
  }
  const what = count === 1 ? first : `${count} files`;
  return `Exported ${what} to ${outcome.folder}`;
}

/**
 * What Show in File Explorer selects after an export: the one file, or the folder a project or
 * vault went into, or the chosen folder when there are several files or none.
 */
export function exportedItem(outcome: ExportOutcome): string {
  const top = outcome.written[0]?.split("/")[0];
  const single = outcome.written.length === 1 || (outcome.written[0]?.includes("/") ?? false);
  if (top === undefined || top === "" || !single) return outcome.folder;
  const separator = outcome.folder.includes("\\") ? "\\" : "/";
  return `${outcome.folder.replace(/[\\/]+$/, "")}${separator}${top}`;
}

/**
 * What a picture, a PDF or the diagrams are of: the whole board, the blocks selected on it
 * (#563, #236), one frame, or an area drawn on it (#1735).
 */
export type PictureScope = ExportArea;

/**
 * The extension of a file the dialog saves.
 */
export type FileExtension = "canvas" | "png" | "jpg" | "svg" | "pdf";

/**
 * Whether a format is painted by the window showing the board: a picture, a PDF of pictures, or
 * the board's own SVG.
 */
export function painted(
  format: BoardExportFormat,
): format is "png" | "jpg" | "pdf" | "boardsvg" {
  return format === "png" || format === "jpg" || format === "pdf" || format === "boardsvg";
}

/**
 * Whether a format writes a board's Mermaid diagrams, a file each (#1263): their drawings as SVG,
 * or their sources as `.mmd`.
 */
export function diagrammed(format: BoardExportFormat): format is "svg" | "mmd" {
  return format === "svg" || format === "mmd";
}

/**
 * Whether a format is written of the whole board or of the selection, as the person chooses: a
 * picture, a PDF, the diagrams, or Markdown and CSV (#2612).
 */
export function scoped(format: BoardExportFormat): boolean {
  return painted(format) || diagrammed(format) || format === "markdown" || format === "csv";
}

/**
 * The extension a format's single file ends in, or null for a format that writes a folder.
 */
export function fileExtension(
  format: BoardExportFormat,
  oneFile: boolean,
): FileExtension | null {
  if (format === "boardsvg") return "svg";
  if (painted(format)) return format;
  return oneFile && format === "canvas" ? "canvas" : null;
}

/**
 * The file name a board's export starts with: its name with the characters a file name may not
 * hold made spaces, no control or trailing dot or space, a device name Windows keeps given an
 * underscore, and the extension after it. The core checks the name again.
 */
export function canvasFileName(name: string, extension: FileExtension = "canvas"): string {
  return `${canvasStem(name)}.${extension}`;
}

/**
 * The name `canvasFileName` puts the extension after: the board's name made safe for a file.
 */
export function canvasStem(name: string): string {
  let stem = [...name.normalize("NFC")]
    .filter((character) => (character.codePointAt(0) ?? 0) >= 0x20)
    .join("")
    .replace(/[<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 180)
    .trim();
  if (stem === "") stem = "Untitled";
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(stem)) stem = `_${stem}`;
  return stem;
}

/**
 * Where an export goes: a folder, and for one file its own name, or null.
 */
export interface ExportPlace {
  readonly folder: string;
  readonly fileName: string | null;
}

/**
 * The place a field's text names: a whole path for one file (its folder and its name, ending in
 * the extension as `nameWithExtension` says, so a name typed with another file type's ending is
 * written with this one), else the folder as typed. `untitled` is the stem a name that is only an
 * ending gets.
 */
export function exportPlace(
  text: string,
  oneFile: boolean,
  extension: FileExtension = "canvas",
  untitled?: string,
): ExportPlace {
  if (!oneFile) return { folder: text.trim(), fileName: null };
  const { folder, fileName } = splitPath(text);
  const named = nameWithExtension(fileName, extension, untitled);
  return { folder, fileName: named === "" ? null : named };
}

/**
 * How a picture or a PDF looks (#236, #1735): pixels a board unit (or a width in pixels across,
 * which takes the scale's place), the theme it is painted in ("screen" for the one on screen) and
 * what is behind its blocks.
 */
export interface PictureChoices {
  readonly scale: 1 | 2 | 3 | 4;
  readonly width?: number;
  readonly theme: "screen" | "light" | "dark";
  readonly background: "board" | "transparent";
}

/**
 * The choices the dialog opens on: 2x, the screen's theme, the board's color.
 */
export const DEFAULT_PICTURE_CHOICES: PictureChoices = Object.freeze({
  scale: 2,
  theme: "screen",
  background: "board",
});

/**
 * What `app.board.export` takes of `look`: the scale, or the width that takes its place, and the
 * theme and background only when they are not the defaults.
 */
export function pictureInput(look: PictureChoices): Record<string, string | number> {
  return {
    ...(look.width === undefined ? { scale: look.scale } : { width: look.width }),
    ...(look.theme === "screen" ? {} : { theme: look.theme }),
    ...(look.background === "board" ? {} : { background: look.background }),
  };
}

/**
 * Everything the dialog asks for, as the board's screen turns it into a command.
 */
export interface ExportRequest {
  readonly kind: ExportKind;
  /**
   * The format the board export command takes, or null for a backup of the vault.
   */
  readonly format: BoardExportFormat | null;
  readonly folder: string;
  readonly fileName: string | null;
  readonly area: ExportArea;
  /**
   * The frame chosen under "A frame".
   */
  readonly frame: string | null;
  /**
   * The area drawn on the board, in board units.
   */
  readonly drawn: AreaRect | null;
  readonly look: PictureChoices | null;
  readonly comments: boolean;
  readonly keepColors: boolean;
}

/**
 * What the dialog needs of a board with a window that paints it (#563, #236, #1735).
 */
export interface PictureSupport {
  /**
   * How many blocks were selected when the dialog opened.
   */
  readonly selected: number;
  /**
   * The board's frames, in the order of frames, for "A frame".
   */
  readonly frames?: readonly {
    readonly id: string;
    readonly name: string;
    /**
     * How many frames it is inside, 0 for one on the board (a PDF has a page for each of those).
     */
    readonly depth?: number;
  }[];
  /**
   * The rectangle a picture of this part of the board shows, with its room round it, or null for
   * a part with no blocks; the size the dialog tells is worked from it.
   */
  readonly bounds?: (area: ExportArea, frame: string | null) => AreaRect | null;
  /**
   * Draws an area on the board, with the dialog stepped aside (its choices kept); answers the area
   * the person keeps, or null when they went back without drawing one (#1735).
   */
  readonly draw?: DrawAreaRequest;
}

/**
 * What the export dialog takes.
 */
export interface ExportDialogProps {
  readonly name: string;
  /**
   * The folder offered first: where the last export went, else Documents.
   */
  readonly folder: string;
  readonly onExport: (request: ExportRequest) => Promise<ExportOutcome>;
  /**
   * Stops the export under way (`app.export.cancel`) and answers whether it stopped; with none,
   * Cancel closes the dialog as it always did.
   */
  readonly onCancel?: () => Promise<boolean>;
  /**
   * Set for the board on screen: a picture and a PDF are offered, of the whole board, of the
   * `selected` blocks, of a frame or of an area drawn (#563, #1735). A board shown in the vault's
   * list has no window to paint it.
   */
  readonly picture?: PictureSupport;
  /**
   * The format chosen when the dialog opens: JSON Canvas unless given (a story opens on PNG).
   */
  readonly initialFormat?: BoardExportFormat;
  /**
   * How many Mermaid diagrams the board on screen holds (#1263): with one or more, their drawings
   * and sources are offered, each diagram written as a file of its own.
   */
  readonly diagrams?: number;
  /**
   * Whether a backup of the whole vault is offered (the board on screen's dialog).
   */
  readonly vaultBackup?: boolean;
  /**
   * Set for one board: as JSON Canvas it is one file, chosen in the save dialog.
   */
  readonly oneFile?: boolean;
  /**
   * How far the export under way has got, while one is writing.
   */
  readonly progress?: { readonly written: number; readonly total: number } | null;
  /**
   * Whether the core has the system's folder window open to have the folder confirmed (ADR-0170).
   * The dialog says it is waiting only while its own export runs, so a window that is open for
   * something else, or a flag left from an earlier run, says nothing here.
   */
  readonly waiting?: boolean;
  /**
   * After writing: the line saying what was written, the folder chosen, and what Show in
   * File Explorer selects.
   */
  readonly onDone: (summary: string, folder: string, item: string) => void;
  /**
   * After the dialog was closed while an export carried on and then failed: the words that say
   * the work is safe and the export did not finish, to show where the done line would have been.
   */
  readonly onFailed?: (message: string) => void;
  readonly onClose: () => void;
}

/**
 * The export dialog for one board, drawn once its words have arrived.
 */
export function ExportDialog(props: ExportDialogProps): ReactNode {
  // What had focus when the dialog was asked for, read while it first renders: the kit's dialog
  // moves focus into its panel as it mounts, and its body renders after the words arrive.
  const [opener] = useState<Element | null>(() =>
    typeof document === "undefined" ? null : document.activeElement
  );
  return (
    <WithMessages slice="exportDialog">
      <ExportDialogBody {...props} opener={opener} />
    </WithMessages>
  );
}

/**
 * The kind and file types a format asked for when the dialog opens stands for.
 */
export function choiceOfFormat(
  format: BoardExportFormat,
): { kind: ExportKind; picture: PictureType; diagram: DiagramType } {
  const base = { picture: "png", diagram: "svg" } as const;
  switch (format) {
    case "png":
    case "jpg":
      return { ...base, kind: "picture", picture: format };
    case "boardsvg":
      return { ...base, kind: "picture", picture: "svg" };
    case "svg":
    case "mmd":
      return { ...base, kind: "diagrams", diagram: format };
    default:
      return { ...base, kind: format };
  }
}

/**
 * The choices a person has made in the dialog.
 */
interface Choices {
  readonly kind: ExportKind;
  readonly picture: PictureType;
  readonly diagram: DiagramType;
  readonly area: ExportArea;
  readonly frame: string | null;
  readonly drawn: AreaRect | null;
  readonly scale: ScaleChoice;
  readonly widthText: string;
  readonly theme: PictureChoices["theme"];
  readonly background: PictureChoices["background"];
  readonly comments: boolean;
  readonly keepColors: boolean;
}

/**
 * The look the choices make, or null when the format has none; null too for a width that is not
 * one yet (the dialog says so and holds Export back).
 */
export function lookOf(choices: Choices): PictureChoices | null {
  if (!paintsBoard(choices.kind, choices.diagram)) return null;
  // A width is the picture's alone: a PDF or the diagrams never take the one a person left typed.
  const wide = choices.scale === "width" && takesWidth(choices.kind);
  const width = wide ? readWidth(choices.widthText) : null;
  const scale = choices.scale === "width" ? 2 : choices.scale;
  return {
    scale,
    ...(width === null ? {} : { width }),
    theme: choices.theme,
    background: choices.background === "transparent" && choices.picture === "jpg" &&
        choices.kind === "picture"
      ? "board"
      : choices.background,
  };
}

/**
 * How many pages a PDF has: a page for each frame on the board's own level, or the one page of a
 * part chosen.
 */
function pagesOf(area: ExportArea, frames: readonly { readonly depth?: number }[]): number {
  if (area !== "board") return 1;
  return Math.max(1, frames.filter((frame) => (frame.depth ?? 0) === 0).length);
}

/**
 * The words that say how big the export will be, from the part of the board it shows.
 */
function estimateWords(
  translate: Translate,
  choices: Choices,
  area: AreaRect | null,
  pages: number,
): string | null {
  if (choices.kind === "pdf") return translate("exportDialog.estimate.pages", { count: pages });
  if (choices.kind !== "picture" || area === null) return null;
  if (!Number.isFinite(area.w) || !Number.isFinite(area.h)) return null;
  // A width that is no width yet has no size to tell.
  if (
    choices.picture !== "svg" && choices.scale === "width" && readWidth(choices.widthText) === null
  ) {
    return null;
  }
  if (choices.picture === "svg") {
    return translate("exportDialog.estimate.vector", {
      width: formatsFor().number(Math.round(area.w)),
      height: formatsFor().number(Math.round(area.h)),
    });
  }
  const look = lookOf(choices);
  const size = pictureSize(area, {
    scale: look?.scale ?? 2,
    width: look?.width ?? null,
  });
  return translate(
    size.scaledDown ? "exportDialog.estimate.scaledDown" : "exportDialog.estimate.pixels",
    {
      width: formatsFor().number(size.width),
      height: formatsFor().number(size.height),
      max: formatsFor().number(MAX_PICTURE_PIXELS),
    },
  );
}

/**
 * The first choices: the format asked for, the whole board (or the selection when there is
 * one), 2x, as on screen, on the board's color.
 */
function firstChoices(props: ExportDialogProps): Choices {
  const selected = props.picture?.selected ?? 0;
  return {
    ...choiceOfFormat(props.initialFormat ?? "canvas"),
    area: selected > 0 ? "selection" : "board",
    frame: null,
    drawn: null,
    scale: DEFAULT_PICTURE_CHOICES.scale,
    widthText: "",
    theme: "screen",
    background: "board",
    // A picture has no comment pins unless asked, as the reference whiteboard's export (#208);
    // Markdown leaves text colors out unless asked (#1743, text.md section 14).
    comments: false,
    keepColors: false,
  };
}

/**
 * The formats the Format control lists for this board: a picture and a PDF where a window paints
 * the board and the export extras plugin is on (ADR-0362), the diagrams where there are some, a
 * backup of the vault where it is offered, and the open text formats always.
 */
export function listedKinds(props: ExportDialogProps): readonly ExportKind[] {
  const extras = PAGE_PLUGINS.isEnabled("exportExtras");
  return EXPORT_KINDS.map((entry) => entry.kind).filter((kind) => {
    if (kind === "picture" || kind === "pdf") return props.picture !== undefined && extras;
    if (kind === "diagrams") return (props.diagrams ?? 0) > 0;
    return kind === "vault" ? props.vaultBackup === true : true;
  });
}

/**
 * The part of the board the choices really name: the area chosen when the format offers it, else
 * the whole board, so a format that does not take a frame or a drawn area never exports one the
 * Area control no longer shows.
 */
export function effectiveArea(
  area: ExportArea,
  kind: ExportKind,
  picture: PictureSupport | undefined,
): ExportArea {
  if (!takesArea(kind) || picture === undefined) return "board";
  // The diagrams, Markdown and CSV are of the board or the selection, never of a frame or a drawn
  // area.
  if (ofSelectionOnly(kind) && (area === "oneFrame" || area === "drawn")) return "board";
  if (area === "selection" && picture.selected === 0) return "board";
  return area;
}

/**
 * The part of the board the choices show, with its room, for the size the dialog tells.
 */
function areaOf(
  area: ExportArea,
  choices: Choices,
  picture: PictureSupport | undefined,
): AreaRect | null {
  if (area === "drawn") return choices.drawn;
  return picture?.bounds?.(area, choices.frame) ?? null;
}

/**
 * What the dialog asks the board to export, from the choices and the one file or folder named.
 */
function requestOf(
  kind: ExportKind,
  choices: Choices,
  area: ExportArea,
  place: { readonly folder: string; readonly fileName: string | null },
): ExportRequest {
  return {
    kind,
    format: commandFormat(kind, choices.picture, choices.diagram),
    ...place,
    area,
    frame: choices.frame,
    drawn: choices.drawn,
    look: lookOf({ ...choices, kind }),
    comments: kind === "picture" && choices.picture !== "svg" && choices.comments,
    keepColors: kind === "markdown" && choices.keepColors,
  };
}

/**
 * Whether Export must wait for the person: an empty file, a width that is no width, a frame not
 * chosen yet, or an area not drawn yet.
 */
function holdsExport(
  kind: ExportKind,
  choices: Choices,
  area: ExportArea,
  field: string,
): boolean {
  const widthMissing = kind === "picture" && choices.scale === "width" &&
    readWidth(choices.widthText) === null;
  return field.trim() === "" || widthMissing || (area === "oneFrame" && choices.frame === null) ||
    (area === "drawn" && choices.drawn === null);
}

/**
 * Gives focus back to `opener`, what had it when the dialog was asked for, once the dialog is
 * gone. The opener is read while the dialog first renders, before the kit's dialog moves focus
 * into its panel, since afterwards the focused element is one inside the dialog.
 */
function useFocusReturn(opener: Element | null): void {
  useEffect(() => {
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [opener]);
}

/**
 * The file the export names: one path, kept when the type changes (only its extension is
 * swapped), and the folder for formats that write several files.
 */
function useDestination(props: ExportDialogProps, extension: FileExtension | null) {
  const [folder, setFolder] = useState(props.folder);
  const [file, setFile] = useState(() =>
    joinPath(props.folder, canvasFileName(props.name, extension ?? "canvas"))
  );
  // A name that is only an ending takes the board's name, as the first file name does.
  const untitled = canvasStem(props.name);
  useEffect(() => {
    if (extension !== null) setFile((current) => withExtension(current, extension, untitled));
  }, [extension]);
  // Puts the row's name as it is written, which is what leaving the row and pressing Export do.
  const commit = () => {
    if (extension !== null) setFile((current) => withExtension(current, extension, untitled));
  };
  return {
    folder,
    setFolder,
    file,
    setFile,
    commit,
    untitled,
    field: extension === null ? folder : file,
  };
}

/**
 * The choices, the file and the run that make the dialog's state, and the size told for them.
 */
function useExportState(props: ExportDialogProps) {
  const translate = useTranslate();
  const [choices, setChoices] = useState<Choices>(() => firstChoices(props));
  const kinds = listedKinds(props);
  const kind = kinds.includes(choices.kind) ? choices.kind : "canvas";
  const area = effectiveArea(choices.area, kind, props.picture);
  const extension = singleFileExtension(kind, choices.picture, props.oneFile === true);
  const where = useDestination(props, extension);
  const place = exportPlace(
    where.field,
    extension !== null,
    extension ?? "canvas",
    where.untitled,
  );
  const run = useExportRun({
    export: async () => {
      const outcome = await props.onExport(requestOf(kind, choices, area, place));
      props.onDone(exportSummary(props.name, outcome), outcome.folder, exportedItem(outcome));
    },
    ...(props.onCancel === undefined ? {} : { stop: props.onCancel }),
    // A failure after the dialog was closed has no dialog to show it: it is told where the done
    // line would have been.
    lost: (reason) =>
      props.onFailed?.(translate("exportDialog.failedAfterClose", { name: props.name, reason })),
  });
  // A choice made forgets what the last export said, so the size the new choices make is told.
  // The update reads the choices as they are when it runs, so an answer from the board that arrives
  // after the dialog stepped aside never writes over a newer choice.
  const change = (next: Partial<Choices>) => {
    const wide = takesWidth(next.kind ?? kind);
    setChoices((now) => ({
      ...now,
      ...next,
      ...(wide || now.scale !== "width" ? {} : { scale: 2 }),
    }));
    run.clear();
  };
  const bounds = props.picture?.bounds;
  const sized = useMemo(
    () => areaOf(area, choices, props.picture),
    [area, choices.frame, choices.drawn, bounds],
  );
  return { choices, change, kinds, kind, area, extension, where, run, sized };
}

/**
 * The dialog's form, once its messages are in.
 */
function ExportDialogBody(
  props: ExportDialogProps & { readonly opener: Element | null },
): ReactNode {
  const translate = useTranslate();
  useFocusReturn(props.opener);
  const { choices, change, kinds, kind, area, extension, where, run, sized } = useExportState(
    props,
  );
  const canStop = stoppable(kind);
  // Draw an area steps the dialog aside without unmounting this body, so every choice, the file
  // and the run are kept; only the panel is not drawn until the board answers.
  const drawing = useDrawArea(
    canDrawArea(kind, props.picture?.draw) ? props.picture?.draw : undefined,
    choices.drawn,
    (drawn) => change({ area: "drawn", drawn }),
  );
  const title = translate("exportDialog.title", { name: props.name });
  // Closing while a painted export runs stops it, so nothing is left running unseen; one that
  // cannot be stopped is left to finish and the dialog closes.
  const stoppingNow = run.busy && canStop && run.status.kind !== "unstoppable";
  const status = (
    <StatusLine
      status={run.status}
      busy={run.busy}
      progressShown={run.busy && run.slow}
      waiting={props.waiting === true}
      name={props.name}
      estimate={estimateWords(
        translate,
        { ...choices, kind },
        sized,
        pagesOf(area, props.picture?.frames ?? []),
      )}
    />
  );
  return (
    <Dialog
      open={!drawing.aside}
      title={title}
      description={translate("exportDialog.description")}
      submit={translate("exportDialog.submit")}
      disabled={holdsExport(kind, choices, area, where.field)}
      busy={run.busy}
      onClose={() => stoppingNow ? void run.cancel() : props.onClose()}
      onCancel={stoppingNow && props.onCancel !== undefined
        ? () => void run.cancel()
        : props.onClose}
      onSubmit={() => {
        where.commit();
        void run.start();
      }}
      foot={
        <Destination
          name={props.name}
          title={title}
          extension={extension}
          field={where.field}
          folder={where.folder}
          error={run.fieldError}
          onFile={where.setFile}
          onFileCommit={where.commit}
          onFolder={where.setFolder}
          onFailure={run.failField}
        />
      }
    >
      <FailureNotice status={run.status} />
      <FormatFields kinds={kinds} kind={kind} choices={choices} change={change}>
        {noticeHome(kind, choices, props.picture, area) === "format" ? status : null}
      </FormatFields>
      <ChosenFields
        kind={kind}
        choices={choices}
        area={area}
        picture={props.picture}
        change={change}
        onDraw={drawing.start}
        notice={status}
      />
      <RunProgress
        name={props.name}
        kind={kind}
        stoppable={canStop}
        run={run}
        progress={props.progress ?? null}
        waiting={props.waiting === true}
      />
    </Dialog>
  );
}

/**
 * Where the status and the size line sit: in the Area field when it is drawn, else in the Format
 * field under a picture's file type, else loose after the format's own fields, so the line is
 * always the caption of the control it tells about.
 */
function noticeHome(
  kind: ExportKind,
  choices: Choices,
  picture: PictureSupport | undefined,
  area: ExportArea,
): "area" | "format" | "loose" {
  const drawn = takesArea(kind) && picture !== undefined &&
    showsArea(kind, {
      selected: picture.selected,
      frames: picture.frames?.length ?? 0,
      drawn: choices.drawn !== null,
    }, picture.draw !== undefined);
  if (drawn) return "area";
  return kind === "picture" && area === "board" ? "format" : "loose";
}

/**
 * The fields that depend on the format: Area, Scale, Theme, Background and the check boxes.
 */
function ChosenFields(
  props: {
    readonly kind: ExportKind;
    readonly choices: Choices;
    readonly area: ExportArea;
    readonly picture: PictureSupport | undefined;
    readonly change: (next: Partial<Choices>) => void;
    /**
     * Steps the dialog aside to draw an area on the board.
     */
    readonly onDraw: () => Promise<void>;
    /**
     * The status and the size line, which sit in the Area field as its caption, or, where there
     * is none, under the file type, or loose after the fields of the format.
     */
    readonly notice: ReactNode;
  },
): ReactNode {
  const translate = useTranslate();
  const { kind, choices, change, picture } = props;
  const home = noticeHome(kind, choices, picture, props.area);
  return (
    <>
      {!takesArea(kind) || picture === undefined ? null : (
        <AreaFields
          kind={kind}
          choices={{ ...choices, area: props.area }}
          selected={picture.selected}
          frames={picture.frames ?? []}
          drawable={picture.draw !== undefined}
          onDraw={props.onDraw}
          change={change}
          {...(home === "area" ? { notice: props.notice } : {})}
        />
      )}
      {home === "loose" ? props.notice : null}
      {!paintsBoard(kind, choices.diagram)
        ? null
        : <LookFields kind={kind} choices={choices} change={change} />}
      {kind === "picture" && choices.picture !== "svg"
        ? (
          <Nui.Checkbox
            label={translate("exportDialog.comments")}
            checked={choices.comments}
            onCheckedChange={(comments) => change({ comments })}
          />
        )
        : null}
      {kind !== "markdown" ? null : (
        <Nui.Checkbox
          label={translate("exportDialog.keepColors")}
          checked={choices.keepColors}
          onCheckedChange={(keepColors) => change({ keepColors })}
        />
      )}
    </>
  );
}
