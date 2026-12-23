/**
 * @module
 * Where the Export dialog's export goes (ADR-0010): one file for a board as one picture, PDF or
 * canvas, chosen or typed with Browse in Windows' save dialog, else a folder.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import type { FileExtension } from "./exportDialog.tsx";
import { FileField, FolderField } from "./folderField.tsx";
import { useTranslate } from "./language.ts";
import type { MessageId } from "./messages/english.ts";

/**
 * Each saved file's type, as the Save dialog lists it.
 */
const FILE_TYPE_IDS: Readonly<Record<FileExtension, MessageId>> = Object.freeze({
  canvas: "exportDialog.format.canvas",
  png: "exportDialog.format.png",
  jpg: "exportDialog.format.jpg",
  svg: "exportDialog.format.boardsvg",
  pdf: "exportDialog.format.pdf",
});

/**
 * What holds the File or Folder row in the dialog's fixed foot (#4048): as wide as the foot's
 * inside, so Cancel and Export go to a row of their own under it, and never wider than the window
 * leaves. The foot is outside the scrolling body, so in a window too short for the whole dialog the
 * row is still on screen, the body's own shadow meets it, and nothing scrolls under it.
 */
const IN_THE_FOOT = "w-[calc(var(--nui-dialog-width)-2*var(--dialog-padding))] max-w-full";

/**
 * Where the export goes: one file for a board as one picture, PDF or canvas, else a folder.
 */
export function Destination(
  props: {
    readonly name: string;
    readonly title: string;
    readonly extension: FileExtension | null;
    readonly field: string;
    readonly folder: string;
    readonly error: string | undefined;
    readonly onFile: (value: string) => void;
    /**
     * The file row was left: its text is put as the name that is written.
     */
    readonly onFileCommit: () => void;
    readonly onFolder: (value: string) => void;
    readonly onFailure: (message: string | undefined) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const { extension, error } = props;
  if (extension !== null) {
    return (
      <div className={IN_THE_FOOT} data-export-destination>
        <Nui.Field label={translate("exportDialog.file")} htmlFor="export-file" error={error}>
          <FileField
            id="export-file"
            value={props.field}
            dialogTitle={props.title}
            extension={extension}
            typeName={translate(FILE_TYPE_IDS[extension])}
            invalid={error !== undefined}
            onChange={props.onFile}
            onCommit={props.onFileCommit}
            onFailure={props.onFailure}
          />
        </Nui.Field>
      </div>
    );
  }
  return (
    <div className={IN_THE_FOOT} data-export-destination>
      <Nui.Field label={translate("exportDialog.folder")} htmlFor="export-folder" error={error}>
        <FolderField
          id="export-folder"
          value={props.folder}
          dialogTitle={translate("exportDialog.chooseFolder", { name: props.name })}
          invalid={error !== undefined}
          onChange={props.onFolder}
          onFailure={props.onFailure}
        />
      </Nui.Field>
    </div>
  );
}
