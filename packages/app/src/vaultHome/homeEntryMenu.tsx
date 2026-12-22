/**
 * @module
 *
 * The entry menu of a board on the vault home, and the recently deleted list with its undo.
 */
import { type ReactNode, useId, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { translate, useTranslate } from "../language.ts";
import { rowButtons } from "../buttonRow.tsx";
import { type MenuEntry } from "../overlays.tsx";
import type { Removal, TreeEntry } from "../types.ts";
import { sayRefusal } from "../navigation.ts";
import { boardEntries } from "../homeBoardMenu.ts";
import { BridgeError } from "../bridge.ts";
import { undoToastHold } from "../homeToastHold.ts";
import { useToastHold } from "../toastHold.ts";
import { editedAgo, type EntryHandlers } from "./homeHelpers.ts";

/**
 * The menu for a project or a board (the app screens' context menus): Open, Rename, then for a
 * board Duplicate, Move to project, Star and Export board, and Delete.
 */
export function entryMenu(entry: TreeEntry, handlers: EntryHandlers): MenuEntry[] {
  const board = entry.kind === "board";
  const duplicate = board && handlers.duplicate !== undefined
    ? [{
      label: translate("vaultHome.duplicate"),
      icon: "copy",
      run: () => handlers.duplicate?.(entry),
    }]
    : [];
  const changeIcon = !board && handlers.changeIcon !== undefined
    ? [{
      label: translate("vaultHome.changeIcon"),
      icon: "smile",
      run: () => handlers.changeIcon?.(entry),
    }]
    : [];
  const exportProject = !board && handlers.exportProject !== undefined
    ? [{
      label: translate("vaultHome.exportProject"),
      icon: "download",
      run: () => handlers.exportProject?.(entry),
    }]
    : [];
  return [
    {
      label: translate("welcome.open"),
      icon: board ? "board" : "folder-open",
      kbd: "Enter",
      run: () => handlers.open(entry),
    },
    ...(board && handlers.openInWindow !== undefined
      ? [{
        label: translate("home.menu.openWindow"),
        icon: "external-link",
        kbd: "Ctrl+Enter",
        run: () => handlers.openInWindow?.(entry),
      }]
      : []),
    {
      label: translate(board ? "vaultHome.renameBoard" : "vaultHome.rename"),
      icon: "square-pen",
      kbd: "F2",
      run: () => handlers.rename(entry),
    },
    ...duplicate,
    ...(board ? boardEntries(entry, handlers) : []),
    ...changeIcon,
    ...exportProject,
    { label: "", separator: true },
    {
      label: translate(board ? "vaultHome.deleteBoard" : "vaultHome.deleteProject"),
      icon: "trash",
      danger: true,
      // A bare Delete removes a board only; a project, which holds boards, is removed by its menu.
      ...(board ? { kbd: "Delete" } : {}),
      run: () => handlers.remove(entry),
    },
  ];
}

/**
 * Recently deleted: each removal this device kept, with what it was, when, and Restore. Each
 * row's Restore is named for what it brings back (#1195).
 */
export function RecentlyDeleted(
  props: {
    readonly removed: readonly Removal[];
    readonly restore: (removal: string) => Promise<void>;
  },
): ReactNode {
  const translate = useTranslate();
  const now = new Date();
  return (
    <ul
      className="m-0 flex list-none flex-col gap-[var(--space-2)] p-0"
      aria-label={translate("vaultHome.recentlyDeleted")}
    >
      {props.removed.map((removal) => (
        <DeletedRow key={removal.id} removal={removal} now={now} restore={props.restore} />
      ))}
    </ul>
  );
}

/**
 * The accessible name of a removal's Restore button: "Restore Japan trip", or what it was when
 * its name is blank, so no two rows read as the same bare "Restore".
 */
export function restoreLabel(removal: Pick<Removal, "kind" | "name">): string {
  const name = removal.name.trim();
  return name === ""
    ? translate("vaultHome.restoreUnnamed", { kind: removal.kind })
    : translate("vaultHome.restoreNamed", { name });
}

/**
 * Runs one restore unless one is already running behind `guard`, and reports it: busy from the
 * press until it settles, and refused when it rejects or throws at once. Answers when it is over,
 * at once and having sent nothing for a press while another runs. It rejects only for a failure
 * that is not the core's, a fault of the page's own, after showing it refused.
 */
export function restoreOnce(
  guard: { current: boolean },
  restore: () => Promise<void>,
  report: { readonly busy: (busy: boolean) => void; readonly refused: (refused: boolean) => void },
): Promise<void> {
  if (guard.current) return Promise.resolve();
  guard.current = true;
  report.busy(true);
  report.refused(false);
  // A restore that throws at once is refused the same as one that rejects. A failure that is
  // not the core's is shown refused too, and thrown on to the watchdog.
  return Promise.resolve().then(restore).then(
    () => {},
    (error) => {
      report.refused(true);
      ignoreExpected(error, BridgeError, FormatError);
    },
  ).finally(() => {
    guard.current = false;
    report.busy(false);
  });
}

/**
 * One removal's row. Its Restore is busy while the restore runs, so a second press sends
 * nothing, and a refused restore is said on the row instead of dropped.
 */
function DeletedRow(
  props: {
    readonly removal: Removal;
    readonly now: Date;
    readonly restore: (removal: string) => Promise<void>;
  },
): ReactNode {
  const { removal } = props;
  const translate = useTranslate();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);
  // A ref, not the state, guards the press: two clicks before the next render both see the old
  // state, and only the first may send.
  const running = useRef(false);
  const lineId = useId();
  const press = () =>
    void restoreOnce(running, () => props.restore(removal.id), {
      busy: setBusy,
      refused: setRefused,
    });
  return (
    <li className="flex items-center gap-[var(--space-3)] rounded-lg p-[var(--space-3)]">
      <span className="flex text-muted-foreground">
        <Nui.Icon name={removal.kind === "project" ? "folder" : "board"} size="md" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[var(--space-0-5)]">
        <span className="text-body-medium [overflow-wrap:anywhere]">{removal.name}</span>
        <span id={lineId} className="text-caption text-muted-foreground">
          {removalLine(removal, props.now)}
        </span>
        {refused
          ? (
            <span className="text-caption text-destructive" role="alert">
              {translate("vaultHome.restoreRefused")}
            </span>
          )
          : null}
      </span>
      <Nui.Button
        variant="outline"
        size="sm"
        icon="rotate-ccw"
        aria-label={restoreLabel(removal)}
        aria-describedby={lineId}
        loading={busy}
        onClick={press}
      >
        {translate("vaultHome.restore")}
      </Nui.Button>
    </li>
  );
}

/**
 * A removal's line: what it held and when it was deleted.
 */
export function removalLine(removal: Removal, now: Date): string {
  const held = removal.kind === "board"
    ? translate("vaultHome.removedBoard")
    : translate("vaultHome.removedProject", { count: removal.boards });
  const ago = editedAgo(removal.removedAt, now);
  return ago === undefined ? held : translate("vaultHome.deletedAgo", { held, ago });
}

/**
 * The first project, when the vault has none (S-HOME-EMPTY): the mark, a line, New project,
 * and the sample project where the app can add it.
 */
export function StartFirstProject(
  props: { readonly newProject: () => void; readonly trySample: (() => void) | null },
): ReactNode {
  const translate = useTranslate();
  return (
    <div className="flex flex-1 flex-col items-center justify-center">
      <Nui.EmptyState
        size="lg"
        media={<Nui.AppMark size={64} tone="signal" aria-hidden />}
        title={translate("vaultHome.startFirstProject")}
        description={translate("vaultHome.startFirstProjectDescription")}
        // Parts, so the sample comes first and New project, the primary, last (#1281).
        actions={rowButtons([
          { label: translate("vaultHome.newProject"), value: "new", icon: "plus" },
          ...(props.trySample === null
            ? []
            : [{ label: translate("vaultHome.trySample"), value: "sample" }]),
        ], {
          onAction: (value) => {
            if (value === "new") props.newProject();
            else props.trySample?.();
          },
        })}
      />
    </div>
  );
}

/**
 * A delete the Undo toast offers to take back: its name and the removal it kept.
 */
interface DeleteToUndo {
  readonly name: string;
  readonly removal: string;
}

/**
 * The name the Undo toast shows for `pending`, or null: the toast offers only the removal its
 * own delete kept, and goes once that removal is no longer listed, because it was restored from
 * Recently deleted or dropped as old (#1194).
 */
export function undoShown(
  pending: DeleteToUndo | null,
  removed: readonly { readonly id: string }[],
): string | null {
  return pending !== null && removed.some((item) => item.id === pending.removal)
    ? pending.name
    : null;
}

/**
 * The Undo toast after a delete: the name it shows, what to call once a delete kept a removal,
 * and Undo, which restores exactly that removal however many others were made since (#1194).
 * Its time is a toast's own, twice `duration-toast-hold` for the Undo it offers, held while the
 * pointer is over the stack or the keyboard is in it, and it runs only while the toast can be seen
 * (#483).
 */
export function useUndoDelete(
  removed: readonly Removal[],
  shelved: boolean,
  restore: (removal: string) => Promise<void>,
): {
  readonly shown: string | null;
  readonly deleted: (name: string, removal: string | null) => void;
  readonly undo: () => void;
  readonly dismiss: () => void;
} {
  const [pending, setPending] = useState<DeleteToUndo | null>(null);
  const hold = undoToastHold(pending !== null, shelved);
  useToastHold(hold.shown, hold.withAction, () => setPending(null), pending);
  return {
    shown: undoShown(pending, removed),
    deleted: (name, removal) => setPending(removal === null ? null : { name, removal }),
    undo: () => {
      setPending(null);
      if (pending !== null && undoShown(pending, removed) !== null) {
        void restore(pending.removal).catch(sayRefusal);
      }
    },
    dismiss: () => setPending(null),
  };
}
