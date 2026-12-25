/**
 * @module
 * How the vault is keeping, as the page shows it (docs/product/app-flows.md, section 14): a
 * banner under the title bar while saves fail ("Notorious can't save: the drive with My vault
 * is full"), with Try again and no close button, since nothing is lost but the person needs to
 * know; a calm one, which can be closed, while the last edits from before Notorious stopped wait for a
 * file it can't open yet, or for the person typing in a note they change (#4342), since saves go
 * through and they come back by themselves; and once per vault, a toast when files were skipped as
 * damaged, whose Details opens Settings, Vault, where Health lists them.
 */
import { type ReactNode, useEffect, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { rowActions, rowButtons } from "./buttonRow.tsx";
import type { TreeEntry, VaultHealth } from "./types.ts";
import { useAppStore } from "./store/appStore.ts";
import { SHOW_IN_EXPLORER, useExplorer, vaultFilePath } from "./explorer.tsx";
import { ToastLayer } from "./toastLayer.tsx";
import { readOnlyWords } from "./boardAccess.ts";
import { type Translate, translate, useTranslate } from "./language.ts";
import { inVaultMessages } from "./vaultMessages.tsx";
import { shortenHome } from "@notorious/validation/errors";

/**
 * The banner's title and line for a failing save, or null when saves go through.
 */
export function saveBanner(
  health: VaultHealth | undefined,
  vault: string,
  say: Translate = translate,
): { title: string; description: string } | null {
  // A vault that can't be reached says so in its dialog instead.
  if (health === undefined || health.saveProblem === null || health.reach !== "ok") return null;
  return health.diskFull
    ? {
      title: say("vaultHealth.diskFullTitle", { vault }),
      description: say("vaultHealth.diskFullDescription"),
    }
    : {
      title: say("vaultHealth.saveFailedTitle", { vault }),
      description: say("vaultHealth.saveFailedDescription", {
        problem: shortenHome(health.saveProblem),
      }),
    };
}

/**
 * What the save banner is given.
 */
interface SaveBannerProps {
  readonly health: VaultHealth | undefined;
  readonly vault: string;
  readonly onRetry: () => void;
}

/**
 * The banner while saves fail.
 */
export const SaveBanner = inVaultMessages(SaveBannerBody);

/**
 * The save banner once its messages are in.
 */
function SaveBannerBody(props: SaveBannerProps): ReactNode {
  const say = useTranslate();
  const shown = saveBanner(props.health, props.vault, say);
  if (shown === null) return null;
  return (
    <Nui.Banner
      placement="workspace"
      tone="danger"
      icon="hard-drive"
      title={shown.title}
      description={shown.description}
      actions={[say("vaultHealth.tryAgain")]}
      onAction={props.onRetry}
    />
  );
}

/**
 * Whether the last edits from before Notorious stopped are not on their board yet, since their crash
 * journal can't be opened or a person is typing in a note they change, and nothing worse is said: a
 * save that fails, or a vault that can't be reached.
 */
export function editsWaiting(health: VaultHealth | undefined): boolean {
  return health?.journalUnread === true && health.saveProblem === null && health.reach === "ok";
}

/**
 * What the banner for edits that wait is given.
 */
interface EditsWaitingProps {
  readonly health: VaultHealth | undefined;
}

/**
 * The calm banner while the last edits from before Notorious stopped wait (#4342). It goes by itself
 * when their board shows them, and a person who closed it sees it again the next time.
 */
export const EditsWaitingBanner = inVaultMessages(EditsWaitingBannerBody);

/**
 * The banner for edits that wait once its messages are in.
 */
function EditsWaitingBannerBody(props: EditsWaitingProps): ReactNode {
  const say = useTranslate();
  const waiting = editsWaiting(props.health);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!waiting) setClosed(false);
  }, [waiting]);
  if (!waiting || closed) return null;
  return (
    <Nui.Banner
      placement="workspace"
      tone="info"
      icon="clock"
      title={say("vaultHealth.editsWaitingTitle")}
      description={say("vaultHealth.editsWaitingDescription")}
      onDismiss={() => setClosed(true)}
      dismissLabel={say("vaultHealth.editsWaitingClose")}
    />
  );
}

/**
 * What the person can do about a vault that can't be reached.
 */
export type ReachAction = "locate" | "retry" | "show" | "close";

/**
 * The dialog's words for a vault that can't be reached, or null while it can.
 */
export function reachDialog(
  health: VaultHealth | undefined,
  vault: string,
  canShow = false,
  say: Translate = translate,
): { title: string; description: string; actions: readonly string[] } | null {
  if (health === undefined || health.reach === "ok") return null;
  const tryAgain = say("vaultHealth.tryAgain");
  const closeVault = say("vaultHealth.closeVault");
  return health.reach === "moved"
    ? {
      title: say("vaultHealth.unreachableTitle", { vault }),
      description: say("vaultHealth.unreachableDescription"),
      actions: [say("vaultHealth.locate"), tryAgain, closeVault],
    }
    : {
      title: say("vaultHealth.deniedTitle", { vault }),
      description: say("vaultHealth.deniedDescription"),
      actions: canShow ? [tryAgain, SHOW_IN_EXPLORER, closeVault] : [tryAgain, closeVault],
    };
}

/**
 * The action a dialog button stands for, by the label it shows; undefined for any other text.
 */
function reachActionOf(label: string, say: Translate): ReachAction | undefined {
  const known: readonly (readonly [string, ReachAction])[] = [
    [say("vaultHealth.locate"), "locate"],
    [say("vaultHealth.tryAgain"), "retry"],
    [SHOW_IN_EXPLORER, "show"],
    [say("vaultHealth.closeVault"), "close"],
  ];
  return known.find(([text]) => text === label)?.[1];
}

/**
 * What the dialog for a vault that can't be reached is given.
 */
interface ReachDialogProps {
  readonly health: VaultHealth | undefined;
  readonly vault: string;
  /**
   * Whether File Explorer can be opened here, for Show in File Explorer.
   */
  readonly canShow?: boolean;
  readonly onAction: (action: ReachAction) => void;
}

/**
 * The dialog over the window while the vault can't be reached (S-VAULT-UNREACHABLE) or
 * Windows refuses it (S-VAULT-DENIED). It can't be dismissed: the person chooses what next.
 */
export const ReachDialog = inVaultMessages(ReachDialogBody);

/**
 * The dialog for a vault that can't be reached, once its messages are in.
 */
function ReachDialogBody(props: ReachDialogProps): ReactNode {
  const say = useTranslate();
  const shown = reachDialog(props.health, props.vault, props.canShow === true, say);
  if (shown === null) return null;
  return (
    <Nui.Dialog
      open
      size="md"
      icon={props.health?.reach === "moved" ? "hard-drive" : "lock"}
      title={shown.title}
      description={shown.description}
      // Close vault, Try again, then Locate, which takes focus: the primary last (#1281).
      actions={rowButtons(shown.actions, {
        focusPrimary: true,
        onAction: (value) => {
          const action = reachActionOf(value, say);
          if (action !== undefined) props.onAction(action);
        },
      })}
      dismissible={false}
    />
  );
}

/**
 * The banner over a board whose vault can't be reached or written (#237, ADR-0109), in place of
 * the dialog: the board stays on screen read-only, and the banner names why and offers the
 * dialog's choices.
 */
export const ReachBanner = inVaultMessages(ReachBannerBody);

/**
 * The read-only banner once its messages are in.
 */
function ReachBannerBody(props: ReachDialogProps): ReactNode {
  const say = useTranslate();
  const shown = reachDialog(props.health, props.vault, props.canShow === true, say);
  const reach = props.health?.reach;
  if (shown === null || reach === undefined || reach === "ok") return null;
  const words = readOnlyWords(reach === "moved" ? "vault_moved" : "folder_read_only", props.vault);
  return (
    <Nui.Banner
      placement="workspace"
      tone="warning"
      icon={reach === "moved" ? "hard-drive" : "lock"}
      title={words.title}
      description={words.description}
      actions={rowActions(shown.actions)}
      onAction={(value) => {
        const action = reachActionOf(value, say);
        if (action !== undefined) props.onAction(action);
      }}
    />
  );
}

/**
 * What the toast for skipped files is given.
 */
interface SkippedToastProps {
  readonly health: VaultHealth | undefined;
  readonly onDetails: () => void;
}

/**
 * The one-time toast when files were skipped as damaged: shown until dismissed or followed, and
 * again only if more files are skipped.
 */
export const SkippedToast = inVaultMessages(SkippedToastBody);

/**
 * The toast for skipped files once its messages are in.
 */
function SkippedToastBody(props: SkippedToastProps): ReactNode {
  const say = useTranslate();
  const count = props.health?.skipped.length ?? 0;
  const [seen, setSeen] = useState(0);
  if (count === 0 || count <= seen) return null;
  return (
    <ToastLayer>
      <Nui.Toast
        tone="warning"
        title={say("vaultHealth.skippedTitle")}
        description={say("vaultHealth.skippedDescription")}
        action={say("vaultHealth.details")}
        onAction={() => {
          setSeen(count);
          props.onDetails();
        }}
        onDismiss={() => setSeen(count)}
      />
    </ToastLayer>
  );
}

/**
 * Health in Settings, Vault: each skipped file with its reason, or a line saying none were, and
 * under it the boards whose edits wait for a plugin update (#3566), when there are any.
 */
export const HealthList = inVaultMessages(HealthListBody);

/**
 * What the health list is given.
 */
interface HealthListProps {
  readonly health: VaultHealth | undefined;
  readonly vault: string;
  /**
   * The vault's folder, which the skipped files' paths are inside.
   */
  readonly path?: string;
  /**
   * The ids of the boards with edits waiting for an update and the tree they are named in; the
   * core's snapshot when absent (a story or a test hands its own).
   */
  readonly held?: { readonly ids: readonly string[]; readonly entries: readonly TreeEntry[] };
}

/**
 * The boards the core says have edits waiting for an update, by name, in the tree's order: a
 * board whose document id is exactly in `held`. An id that names no board in the tree (a board
 * since deleted) is left out, never shown as an id.
 */
export function heldBoards(
  held: readonly string[] | undefined,
  entries: readonly TreeEntry[],
): readonly TreeEntry[] {
  if (held === undefined || held.length === 0) return [];
  const waiting = new Set(held);
  return entries.filter((entry) =>
    entry.kind === "board" && entry.documentId !== null && waiting.has(entry.documentId)
  );
}

/**
 * The boards with edits waiting for an update, each by name, with calm words saying the work is
 * safe; nothing when none is held.
 */
function HeldBoards(props: HealthListProps): ReactNode {
  const say = useTranslate();
  const fromCore = useAppStore((state) => state.app?.plugins?.held);
  const entries = useAppStore((state) => state.app?.entries);
  const boards = heldBoards(props.held?.ids ?? fromCore, props.held?.entries ?? entries ?? []);
  if (boards.length === 0) return null;
  return (
    <Nui.Section
      title={say("vaultHealth.heldTitle")}
      description={say("vaultHealth.heldDescription")}
      collapsible={false}
      divider={false}
    >
      <Nui.List label={say("vaultHealth.heldLabel")} flush>
        {boards.map((board) => (
          <Nui.ListRow
            key={board.id}
            icon="clock"
            wrap
            title={<span className="wrap-anywhere" data-tip={board.name}>{board.name}</span>}
            status={{ text: say("vaultHealth.heldStatus"), tone: "warning" }}
          />
        ))}
      </Nui.List>
    </Nui.Section>
  );
}

/**
 * The health list once its messages are in.
 */
function HealthListBody(props: HealthListProps): ReactNode {
  const say = useTranslate();
  const skipped = props.health?.skipped ?? [];
  const explorer = useExplorer();
  const folder = props.path;
  return (
    <>
      <Nui.Section
        title={say("vaultHealth.health")}
        {
          // Said only when something was skipped; otherwise the list says every file opened.
          ...(skipped.length === 0 ? {} : { description: say("vaultHealth.skippedFiles") })
        }
        collapsible={false}
        divider={false}
      >
        <Nui.List
          label={say("vaultHealth.skippedFilesLabel")}
          empty={say("vaultHealth.allOpened", { vault: props.vault })}
          flush
        >
          {skipped.map((file) => (
            <Nui.ListRow
              key={file.path}
              icon="file-text"
              title={file.path.split(/[\\/]/).at(-1) ?? file.path}
              path={file.path}
              status={{ text: skippedReason(file.problem, say), tone: "danger" }}
              {...(explorer === null || folder === undefined ? {} : {
                actions: [SHOW_IN_EXPLORER],
                onAction: () => explorer(vaultFilePath(folder, file.path)),
              })}
            />
          ))}
        </Nui.List>
      </Nui.Section>
      <HeldBoards {...props} />
    </>
  );
}

/**
 * A skipped file's reason, as a person reads it.
 */
export function skippedReason(problem: string, say: Translate = translate): string {
  switch (problem) {
    case "truncated":
      return say("vaultHealth.truncated");
    case "hash_mismatch":
      return say("vaultHealth.hashMismatch");
    case "wrong_replica":
    case "wrong_number":
      return say("vaultHealth.wrongPlace");
    case "newer_format":
      return say("vaultHealth.newerFormat");
    case "unreadable_schema":
      return say("vaultHealth.unreadableSchema");
    case "too_large":
      return say("vaultHealth.tooLarge");
    case "history_trimmed":
      return say("vaultHealth.historyTrimmed");
    case "older_format":
      return say("vaultHealth.olderFormat");
    default:
      return say("vaultHealth.damaged");
  }
}
