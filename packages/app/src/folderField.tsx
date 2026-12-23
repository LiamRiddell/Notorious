/**
 * @module
 * A folder field: the typed path, and Browse beside it, which opens Windows' own folder dialog
 * (ADR-0010) through the core and puts the chosen folder in the field. Browse is shown only
 * where the core can show the dialog; elsewhere the path is typed, as before. The app provides
 * the way to choose through FolderChooserContext, so a form never talks to the core itself.
 */
import { createContext, type ReactNode, useContext, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";

/**
 * Shows the folder dialog titled `title`, opening in `startIn`; answers the chosen folder, or
 * null when the person canceled.
 */
export type FolderChooser = (
  request: { readonly title: string; readonly startIn: string | null },
) => Promise<string | null>;

/**
 * The app's way to choose a folder, or null where the dialog cannot be shown.
 */
export const FolderChooserContext = createContext<FolderChooser | null>(null);

/**
 * Shows Windows' save dialog for one file and answers the chosen file's full path, or null when
 * the person canceled.
 */
export type SaveChooser = (
  request: {
    readonly title: string;
    readonly startIn: string | null;
    readonly fileName: string;
    readonly extension: string;
    readonly typeName: string;
  },
) => Promise<string | null>;

/**
 * The app's way to choose where to save one file, or null where the dialog cannot be shown.
 */
export const SaveChooserContext = createContext<SaveChooser | null>(null);

/**
 * A full path split into its folder and its file's own name, at the last separator. A path
 * with no separator is a name alone, in no folder.
 */
export function splitPath(path: string): { folder: string; fileName: string } {
  const trimmed = path.trim();
  const at = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (at < 0) return { folder: "", fileName: trimmed };
  // A drive's root keeps its separator ("C:\"), as Windows reads it.
  const folder = trimmed.slice(0, at);
  return {
    folder: /^[A-Za-z]:$/.test(folder) ? `${folder}\\` : folder,
    fileName: trimmed.slice(at + 1),
  };
}

/**
 * A folder and a file name joined into a full path with the folder's own separator.
 */
export function joinPath(folder: string, fileName: string): string {
  const trimmed = folder.trim().replace(/[\\/]+$/, "");
  if (trimmed === "") return fileName;
  return `${trimmed}${trimmed.includes("/") && !trimmed.includes("\\") ? "/" : "\\"}${fileName}`;
}

/**
 * The longest title the folder dialog shows.
 */
const MAX_TITLE = 200;

/**
 * The folder the dialog opens in: the typed one when there is one, else Windows' own choice.
 */
export function startFolder(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * A field for one file's full path, with Browse when Windows' save dialog can be shown. The
 * dialog opens in the field's folder with its name filled in.
 */
export function FileField(
  props: {
    readonly id: string;
    readonly value: string;
    readonly onChange: (value: string) => void;
    /**
     * The dialog's title, which says what is being saved.
     */
    readonly dialogTitle: string;
    /**
     * The file's extension without its dot, and its type's name in the dialog's list.
     */
    readonly extension: string;
    readonly typeName: string;
    readonly invalid?: boolean;
    /**
     * Called when the field is left, so its text can be put as the name that is written.
     */
    readonly onCommit?: () => void;
    readonly onFailure?: (message: string) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const choose = useContext(SaveChooserContext);
  const [browsing, setBrowsing] = useState(false);
  const browse = async () => {
    if (choose === null || browsing) return;
    setBrowsing(true);
    try {
      const { folder, fileName } = splitPath(props.value);
      const file = await choose({
        title: props.dialogTitle.slice(0, MAX_TITLE),
        startIn: startFolder(folder),
        fileName: fileName === "" ? `Untitled.${props.extension}` : fileName,
        extension: props.extension,
        typeName: props.typeName,
      });
      if (file !== null) props.onChange(file);
    } catch (failure) {
      props.onFailure?.(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBrowsing(false);
    }
  };
  return (
    <div className="flex items-center gap-[var(--space-2)]">
      <Nui.Input
        id={props.id}
        className="min-w-0 flex-1"
        value={props.value}
        invalid={props.invalid === true}
        onChange={(event) => props.onChange(event.target.value)}
        onBlur={() => props.onCommit?.()}
      />
      {choose === null ? null : (
        <Nui.Button
          variant="outline"
          icon="folder-open"
          disabled={browsing}
          onClick={() => void browse()}
        >
          {translate("folderField.browse")}
        </Nui.Button>
      )}
    </div>
  );
}

/**
 * A folder field, with Browse when the dialog can be shown.
 */
export function FolderField(
  props: {
    readonly id: string;
    readonly value: string;
    readonly onChange: (value: string) => void;
    /**
     * The dialog's title, which says what the folder is for.
     */
    readonly dialogTitle: string;
    readonly invalid?: boolean;
    readonly placeholder?: string;
    /**
     * Told why Browse could not open the dialog, to show beside the field.
     */
    readonly onFailure?: (message: string) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const choose = useContext(FolderChooserContext);
  const [browsing, setBrowsing] = useState(false);
  const browse = async () => {
    if (choose === null || browsing) return;
    setBrowsing(true);
    try {
      const folder = await choose({
        title: props.dialogTitle.slice(0, MAX_TITLE),
        startIn: startFolder(props.value),
      });
      if (folder !== null) props.onChange(folder);
    } catch (failure) {
      props.onFailure?.(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBrowsing(false);
    }
  };
  return (
    <div className="flex items-center gap-[var(--space-2)]">
      <Nui.Input
        id={props.id}
        className="min-w-0 flex-1"
        value={props.value}
        invalid={props.invalid === true}
        {...(props.placeholder === undefined ? {} : { placeholder: props.placeholder })}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {choose === null ? null : (
        <Nui.Button
          variant="outline"
          icon="folder-open"
          disabled={browsing}
          onClick={() => void browse()}
        >
          {translate("folderField.browse")}
        </Nui.Button>
      )}
    </div>
  );
}
