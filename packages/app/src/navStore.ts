/**
 * @module
 * The navigation chrome's own state (ADR-0278, ADR-0462), apart from the board's and the app's:
 * whether the navigation panel at the left is open, the search the last Go to asked it to start
 * (taken once), the page Home is asked to show once, the boards opened
 * lately in this vault (the core keeps them on the device, ADR-0279), the vault dialog File's New
 * vault or Open vault opened (#1380), and the notice a refused move leaves. The panel and the dialog
 * are the window's own; the recent boards are the vault's.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { MAX_KEPT_RECENT, remember } from "./navModel.ts";

/**
 * What a notice offers to do beside its words: a short label and what pressing it runs.
 */
export interface NoticeAction {
  readonly label: string;
  run(): void;
}

/**
 * The column the Go to panel starts in.
 */
export type NavColumn = "vault" | "projects" | "boards";

/**
 * A request to the navigation panel to focus its search, with what to search for and the column
 * of ADR-0278 it would have started in. The panel takes it once and clears it.
 */
export interface GoPanel {
  readonly column: NavColumn | null;
  readonly query: string;
}

/**
 * What Home is asked to show when it next draws, taken once: a project's page (with its menu
 * opened at a point, from a right press or the menu key on the panel's project row), the New
 * project dialog, Recently deleted, or the Export vault dialog.
 */
export interface HomeIntent {
  readonly project?: string;
  readonly newProject?: boolean;
  readonly menuAt?: { readonly x: number; readonly y: number };
  readonly deleted?: boolean;
  readonly exportVault?: boolean;
}

/**
 * The vault dialog open over the window: New vault, which makes one, or Open vault, which opens
 * one by its folder.
 */
export type VaultDialog = "create" | "open";

/**
 * The navigation state.
 */
export interface NavState {
  readonly panel: GoPanel | null;
  /**
   * Whether the navigation panel is open (ADR-0462): docked in a wide window, over the board in a
   * narrow one. Kept on the device. Null until the panel's dock has read what the device kept.
   */
  readonly docked: boolean | null;
  readonly intent: HomeIntent | null;
  /**
   * Whether Home can write an export, which the panel's Export vault row needs: Home sets it from
   * its actions (planHomeIntent drops the request without them), so the row is never a dead end.
   * True until a Home says otherwise.
   */
  readonly exportable: boolean;
  /**
   * The tree ids of boards shown in this vault lately, newest first, at most MAX_KEPT_RECENT.
   */
  readonly recent: readonly string[];
  /**
   * What the last refused move says, or null.
   */
  readonly notice: string | null;
  /**
   * The one thing the notice offers to do (Copy address, ADR-0676), or null: its label and what
   * pressing it runs. It goes when the notice does.
   */
  readonly noticeAction: NoticeAction | null;
  /**
   * The vault dialog open over the window, or null.
   */
  readonly vaultDialog: VaultDialog | null;
  openPanel(panel: GoPanel): void;
  closePanel(): void;
  /**
   * Opens or closes the navigation panel.
   */
  setDocked(open: boolean): void;
  showOnHome(intent: HomeIntent): void;
  /**
   * The intent waiting for Home, cleared as it is taken.
   */
  takeIntent(): HomeIntent | null;
  remember(board: string): void;
  /**
   * Takes the boards for the vault shown (what the core kept, merged with what this window
   * remembered), newest first.
   */
  setRecent(boards: readonly string[]): void;
  forget(): void;
  /**
   * Says `notice`, offering `action` beside it when given; null clears both.
   */
  setNotice(notice: string | null, action?: NoticeAction): void;
  setVaultDialog(dialog: VaultDialog | null): void;
}

/**
 * The navigation state, for the title bar, the panel and Home.
 */
export const useNavStore = create<NavState>()((set, get) => ({
  panel: null,
  docked: null,
  intent: null,
  exportable: true,
  recent: [],
  notice: null,
  noticeAction: null,
  vaultDialog: null,
  openPanel: (panel) => set({ panel }),
  closePanel: () => set({ panel: null }),
  setDocked: (docked) => {
    if (docked !== get().docked) set({ docked });
  },
  showOnHome: (intent) => set({ intent }),
  takeIntent: () => {
    const intent = get().intent;
    if (intent !== null) set({ intent: null });
    return intent;
  },
  remember: (board) => {
    const next = remember(get().recent, board, MAX_KEPT_RECENT);
    if (next[0] !== get().recent[0] || next.length !== get().recent.length) set({ recent: next });
  },
  setRecent: (boards) => {
    const held = get().recent;
    const same = boards.length === held.length && boards.every((id, place) => held[place] === id);
    if (!same) set({ recent: boards });
  },
  forget: () => set({ recent: [], panel: null, intent: null }),
  setNotice: (notice, action) =>
    set({ notice, noticeAction: notice === null ? null : action ?? null }),
  setVaultDialog: (vaultDialog) => set({ vaultDialog }),
}));

/**
 * Records whether Home can write an export, and returns what puts the default back (true: until a
 * Home says otherwise, from a board or before Home mounts, the Export vault row shows, and a Home
 * that cannot export drops the request through `planHomeIntent`, so nothing breaks).
 */
export function reportExportable(canExport: boolean): () => void {
  useNavStore.setState({ exportable: canExport });
  return () => useNavStore.setState({ exportable: true });
}

/**
 * Tells the navigation panel, while the calling screen is shown, whether Home can write an export,
 * so its Export vault row is not a dead end; true again once the screen goes.
 */
export function useReportExportable(canExport: boolean): void {
  useEffect(() => reportExportable(canExport), [canExport]);
}
