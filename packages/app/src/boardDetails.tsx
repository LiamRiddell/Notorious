/**
 * @module
 * Board details (#148), from the board menu's Board submenu: when the board was made and last
 * edited, how many blocks and notes it holds, and the folder in the vault its files are in, with
 * Show in File Explorer. Everything is read from what the app already holds: the board's
 * document id is a ULID, whose first ten characters are the time it was made; its summary gives
 * the counts and the last edit; and its folder is `docs/<id>` in the vault (document.ts).
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { rowActions } from "./buttonRow.tsx";
import { SHOW_IN_EXPLORER, vaultFilePath } from "./explorer.tsx";
import type { Formats } from "@notorious/i18n";
import { formatsFor, translate as say, useFormats, useTranslate } from "./language.ts";
import type { AppSnapshot, BoardSummary, TreeEntry } from "./types.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * Crockford's base32 alphabet, which a ULID's time is written in.
 */
const ULID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A document id: 26 characters of Crockford base32.
 */
const DOCUMENT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The time a document was made, in milliseconds, read from its id's first ten characters; null
 * for anything that is not a document id.
 */
export function madeAt(documentId: unknown): number | null {
  if (typeof documentId !== "string" || !DOCUMENT_ID.test(documentId)) return null;
  let time = 0;
  for (const character of documentId.slice(0, 10)) {
    time = time * 32 + ULID_ALPHABET.indexOf(character);
  }
  return Number.isSafeInteger(time) ? time : null;
}

/**
 * One line of the details: a label and its value.
 */
export interface DetailLine {
  readonly label: string;
  readonly value: string;
}

/**
 * What the details are read from.
 */
export interface BoardDetailsSource {
  readonly name: string;
  readonly project: string | null;
  readonly documentId: string | null;
  readonly summary: BoardSummary | undefined;
  /**
   * The open vault's folder, or null when it is not known.
   */
  readonly vaultPath: string | null;
}

/**
 * A time as the details show it, "9 Oct 2026, 10:52", or null for a time that is not one.
 */
function when(time: number, formats: Formats): string | null {
  if (!Number.isFinite(time)) return null;
  return formats.dateTime(time, "medium");
}

/**
 * The board's folder in the vault, as Windows writes it, or null when the vault's folder or the
 * board's document is not known.
 */
export function boardFolderPath(source: BoardDetailsSource): string | null {
  if (source.vaultPath === null || madeAt(source.documentId) === null) return null;
  return vaultFilePath(source.vaultPath, `docs/${source.documentId}`);
}

/**
 * The details, one line each: the project, when the board was made and last edited, what it
 * holds, and where its files are. A part that is not known says so rather than being guessed.
 */
export function boardDetailLines(
  source: BoardDetailsSource,
  formats: Formats = formatsFor(),
): DetailLine[] {
  const made = madeAt(source.documentId);
  const edited = source.summary?.editedAt ?? null;
  const editedTime = edited === null ? Number.NaN : Date.parse(edited);
  const summary = source.summary;
  const notKnown = say("boardDetails.notKnown");
  return [
    {
      label: say("boardDetails.project"),
      value: source.project ?? say("boardDetails.noProject"),
    },
    {
      label: say("boardDetails.created"),
      value: (made === null ? null : when(made, formats)) ?? notKnown,
    },
    {
      label: say("boardDetails.lastEdited"),
      value: when(editedTime, formats) ?? say("boardDetails.notEdited"),
    },
    {
      label: say("boardDetails.holds"),
      value: summary === undefined
        ? say("boardDetails.notCounted")
        : say("boardDetails.holdsCounts", { blocks: summary.blocks, notes: summary.notes }),
    },
    { label: say("boardDetails.location"), value: boardFolderPath(source) ?? notKnown },
  ];
}

/**
 * What the details dialog takes.
 */
export interface BoardDetailsDialogProps {
  readonly source: BoardDetailsSource;
  /**
   * Opens File Explorer at a path, or null where it cannot be opened.
   */
  readonly explorer: ((path: string) => void) | null;
  readonly onClose: () => void;
}

/**
 * The details dialog, at `dialog-width-lg`, the width for a record (design 4.2.4 and 4.9): the
 * lines, with Show in File Explorer while the folder is known and File Explorer can be opened,
 * and Close. Drawn once its words have arrived.
 */
export function BoardDetailsDialog(props: BoardDetailsDialogProps): ReactNode {
  return (
    <WithMessages slice="boardDetails">
      <BoardDetailsLines {...props} />
    </WithMessages>
  );
}

/**
 * The dialog itself, once its messages are in.
 */
function BoardDetailsLines(props: BoardDetailsDialogProps): ReactNode {
  const translate = useTranslate();
  const formats = useFormats();
  const folder = boardFolderPath(props.source);
  const reveal = folder !== null && props.explorer !== null;
  const close = translate("boardDetails.close");
  const name = props.source.name === "" ? translate("boardDetails.untitled") : props.source.name;
  const location = translate("boardDetails.location");
  const lines = boardDetailLines(props.source, formats);
  return (
    <Nui.Dialog
      open
      size="md"
      data-dialog-width="lg"
      icon="info"
      title={translate("boardDetails.title", { name })}
      actions={rowActions(reveal ? [SHOW_IN_EXPLORER, close] : [close])}
      closeLabel={close}
      onAction={(value) => {
        if (value === SHOW_IN_EXPLORER && folder !== null) props.explorer?.(folder);
        props.onClose();
      }}
      onClose={props.onClose}
    >
      {lines.map((line) => (
        <Nui.PropertyRow
          key={line.label}
          label={line.label}
          value={line.value}
          mono={line.label === location}
        />
      ))}
    </Nui.Dialog>
  );
}

/**
 * What the details of the board shown are read from, or null on Home: its name and project,
 * its document, its summary and the open vault's folder.
 */
export function boardDetailsSource(
  app: Pick<AppSnapshot, "vault" | "summaries"> | null,
  entry: TreeEntry | undefined,
  project: string | null,
): BoardDetailsSource | null {
  if (entry === undefined) return null;
  const documentId = entry.documentId;
  return {
    name: entry.name,
    project,
    documentId,
    summary: documentId !== null && madeAt(documentId) !== null && app?.summaries !== undefined &&
        Object.hasOwn(app.summaries, documentId)
      ? app.summaries[documentId]
      : undefined,
    vaultPath: app?.vault?.path ?? null,
  };
}
