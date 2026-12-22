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
    readonly onFolder: (value: string) => void;
    readonly onFailure: (message: string | undefined) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const { extension, error } = props;
  if (extension !== null) {
    return (
      <Nui.Field label={translate("exportDialog.file")} htmlFor="export-file" error={error}>
        <FileField
          id="export-file"
          value={props.field}
          dialogTitle={props.title}
          extension={extension}
          typeName={translate(FILE_TYPE_IDS[extension])}
          invalid={error !== undefined}
          onChange={props.onFile}
          onFailure={props.onFailure}
        />
      </Nui.Field>
    );
  }
  return (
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
  );
}
