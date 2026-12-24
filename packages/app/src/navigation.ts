/**
 * @module
 * Does what the navigation commands ask (ADR-0278): `app.nav.go`, `app.nav.switch`,
 * `app.nav.open`, `app.nav.new_board`, `app.nav.new_project`, and File's and Window's
 * `app.nav.new_vault`, `app.nav.open_vault` and `app.nav.new_window` (#1380). The title bar's
 * crumbs, the sibling menus, the Go to panel, Home's own rows, the keys and the command palette
 * all end here, so one target is shown one way whoever asked. They change only this window's
 * screen (they are view commands, which no agent is offered). What the rules say is
 * `navModel.ts`; what needs the core (opening another vault, making a board) comes from the host
 * the app sets.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["Crumb, menu row, panel row, key, command"] --> DO["navActions"]
 *   DO --> RULES["navModel: resolveGo, resolveSwitch"]
 *   RULES -->|"home, project, board, rename"| SCREEN["App store, nav store"]
 *   RULES -->|"vault, new board"| HOST["NavHost: the core's commands"]
 *   RULES -->|"refused"| SAY["A notice: a plain sentence"]
 * ```
 */
import { InvalidOperationError, shortenHome } from "@notorious/validation/errors";
import { translate } from "./language.ts";
import {
  mergeRecent,
  type NavLevel,
  type NavMove,
  type NavRefusal,
  type NavSnapshot,
  resolveGo,
  resolveSwitch,
} from "./navModel.ts";
import { type HomeIntent, type NavColumn, useNavStore } from "./navStore.ts";
import { newWindowTarget } from "./newWindow.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * What the app does for navigation that needs the core.
 */
export interface NavHost {
  /**
   * Opens the vault in this folder in this window.
   */
  openVault(path: string): Promise<void>;
  /**
   * Shows the vault launcher, where another vault is found or made.
   */
  chooseVault(): void;
  /**
   * Makes a blank board beside the one shown and opens it, named ready to type over.
   */
  newBoard(): Promise<void>;
  /**
   * Shows the vault with this id from the recent list in a window of its own
   * (`app.vault.open_in_window`).
   */
  openInWindow(vault: string): Promise<void>;
}

/**
 * The commands' work, which the page's commands (`app.nav.*`) and the app's own parts both call.
 * None throws or rejects: a move that is refused leaves a notice and the screen as it was.
 */
export interface NavActions {
  go(level: NavLevel): void;
  switch(kind: NavLevel, id: string): Promise<void>;
  open(column?: NavColumn, query?: string): void;
  /**
   * Opens or closes the navigation panel; with no argument, toggles it (`app.nav.panel`).
   */
  panel(open?: boolean): void;
  newBoard(): Promise<void>;
  newProject(): void;
  /**
   * Opens the New vault dialog (`app.nav.new_vault`).
   */
  newVault(): void;
  /**
   * Opens the Open vault dialog (`app.nav.open_vault`).
   */
  openVault(): void;
  /**
   * Shows `vault`, or the newest vault no window shows, in a window of its own
   * (`app.nav.new_window`).
   */
  newWindow(vault?: string): Promise<void>;
}

/**
 * A move that was refused, with the sentence that says why in the language shown.
 */
export class NavRefused extends InvalidOperationError {
  constructor(readonly refusal: NavRefusal) {
    super({ message: refusalText(refusal), part: "page" });
    this.name = "NavRefused";
  }
}

/**
 * The sentence for a refusal.
 */
export function refusalText(refusal: NavRefusal): string {
  switch (refusal.reason) {
    case "no-board":
      return translate("nav.refused.noBoard");
    case "unknown-board":
      return translate("nav.refused.board");
    case "unknown-project":
      return translate("nav.refused.project");
    case "unknown-vault":
      return translate("nav.refused.vault");
    case "elsewhere":
      return translate("nav.refused.elsewhere", { name: refusal.name });
    case "unavailable":
      return translate("nav.refused.unavailable", { name: refusal.name });
  }
}

let host: NavHost | null = null;

/**
 * Sets what the app does for navigation; answers the function that takes it away again.
 */
export function setNavHost(next: NavHost | null): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

/**
 * What the model reads, from the app's state now; null before the app is known.
 */
export function navSnapshot(): NavSnapshot | null {
  const { app, board } = useAppStore.getState();
  if (app === null) return null;
  return {
    entries: app.entries,
    board: board?.id ?? null,
    vault: app.vault === null ? null : { id: app.vault.id, name: app.vault.name },
    recent: app.recent,
    elsewhere: app.windows?.elsewhere ?? [],
    removed: app.removed?.length ?? 0,
  };
}

/**
 * Shows Home, as the Home button does.
 */
function showHome(): void {
  const { openSettings, openBoard } = useAppStore.getState();
  openSettings(null);
  openBoard(null);
}

/**
 * Shows Home and asks it for `intent` once: Recently deleted, the Export vault dialog, or a
 * project's menu at a point (the navigation panel's rows for what the Home sidebar held).
 */
export function showHomeWith(intent: HomeIntent): void {
  useNavStore.getState().closePanel();
  showHome();
  useNavStore.getState().showOnHome(intent);
}

/**
 * Does one resolved move: at once for every screen, and when the core must open a vault, once it
 * has. A refused move throws `NavRefused`.
 */
function apply(move: NavMove): Promise<void> | void {
  const nav = useNavStore.getState();
  switch (move.move) {
    case "refused":
      throw new NavRefused(move);
    case "home":
      nav.closePanel();
      return showHome();
    case "project":
      nav.closePanel();
      showHome();
      return nav.showOnHome({ project: move.project });
    case "board":
      nav.closePanel();
      return useAppStore.getState().openBoard(move.entry);
    case "rename":
      return useAppStore.getState().setRenaming(true);
    case "vault":
      if (host === null) throw new NavRefused({ reason: "unavailable", name: move.name });
      nav.closePanel();
      return host.openVault(move.path);
  }
}

/**
 * The snapshot, or a refusal when the app is not known yet.
 */
function readSnapshot(): NavSnapshot {
  const snapshot = navSnapshot();
  if (snapshot === null) throw new NavRefused({ reason: "unknown-vault" });
  return snapshot;
}

/**
 * The longest notice a refusal leaves, in characters; a longer reason is cut there.
 */
export const MAX_NOTICE = 200;

/**
 * The sentence a refusal's notice says: the reason it carries, with any home folder written `~`,
 * trimmed and cut to `MAX_NOTICE`,
 * or a plain sentence of the notice's own when it carries none (a bare value, an empty message).
 */
export function noticeText(error: unknown): string {
  // A path under the person's home folder is written `~`, as the log writes it, so no notice names
  // the account.
  const reason = shortenHome(error instanceof Error ? error.message : "").trim();
  // Cut by characters, so an emoji at the edge is never split into half a pair.
  return reason === "" ? translate("nav.notice.failed") : [...reason].slice(0, MAX_NOTICE).join("");
}

/**
 * Leaves a refusal as the notice the window shows over whatever screen is on (#1191): a move,
 * a row menu's action, an answer to an agent. The screen stays as it was; only a core that cannot
 * be reached at all takes the window (`AppState.fail`).
 */
export function sayRefusal(error: unknown): void {
  useNavStore.getState().setNotice(noticeText(error));
}

/**
 * Runs `run`, saying a refusal or a failure as the notice and never throwing or rejecting: a
 * target that names nothing, a vault another window holds or a core that fails leaves the screen
 * as it was, with a sentence that says why.
 */
async function say(run: () => Promise<void> | void): Promise<void> {
  try {
    await run();
  } catch (error) {
    sayRefusal(error);
  }
}

/**
 * Leaves Settings when it is shown, answering whether it was: Settings takes the navigation panel's
 * place (ADR-0574), so the panel and Settings are never on screen together.
 */
function leaveSettings(): boolean {
  const { settings, openSettings } = useAppStore.getState();
  if (settings === null) return false;
  openSettings(null);
  return true;
}

/**
 * The navigation commands' work. A move that is refused, or a core that fails, is said as a
 * notice (`sayRefusal`); these never throw or reject.
 */
export const navActions: NavActions = {
  go: (level) => void say(() => apply(resolveGo(level, readSnapshot()))),
  switch: (kind, id) => say(() => apply(resolveSwitch(kind, id, readSnapshot()))),
  // The Go to search is the panel's: it opens if it was closed, and takes the keyboard in its field.
  open: (column, query) => {
    const nav = useNavStore.getState();
    leaveSettings();
    nav.setDocked(true);
    nav.openPanel({ column: column ?? null, query: query ?? "" });
  },
  panel: (open) => {
    const nav = useNavStore.getState();
    // Settings holds the panel's place with its own sections (ADR-0574), so asking for the panel
    // there leaves Settings and shows it; asking to close it there has nothing to close.
    if (useAppStore.getState().settings !== null) {
      if (open === false) return;
      leaveSettings();
      return nav.setDocked(true);
    }
    nav.setDocked(open ?? nav.docked !== true);
  },
  newBoard: () =>
    say(async () => {
      useNavStore.getState().closePanel();
      if (host === null) throw new NavRefused({ reason: "unknown-vault" });
      await host.newBoard();
    }),
  newProject: () => {
    useNavStore.getState().closePanel();
    showHome();
    useNavStore.getState().showOnHome({ newProject: true });
  },
  newVault: () => {
    useNavStore.getState().closePanel();
    useNavStore.getState().setVaultDialog("create");
  },
  openVault: () => {
    useNavStore.getState().closePanel();
    useNavStore.getState().setVaultDialog("open");
  },
  newWindow: (vault) =>
    say(async () => {
      useNavStore.getState().closePanel();
      // A vault shows in one window (ADR-0271): the target is one no window shows, or a reason.
      const target = newWindowTarget(useAppStore.getState().app, vault);
      if (typeof target === "string") {
        throw new InvalidOperationError({ message: target, part: "page" });
      }
      if (host === null) {
        throw new NavRefused({ reason: "unavailable", name: target.name });
      }
      await host.openInWindow(target.id);
    }),
};

/**
 * Takes the choose-vault request to the host, for the menus' Open another vault row.
 */
export function chooseVault(): void {
  host?.chooseVault();
}

/**
 * Remembers each board shown in a vault, newest first, for the panel's Recent row. The core keeps
 * them on the device (`app.board.shown`, ADR-0279) and names them on the vault in the app
 * snapshot, so a restart brings them back: when a vault opens or its tree changes, the boards
 * kept are merged with those remembered here, the ids that name no board dropped. A vault switch
 * forgets the first vault's. Answers the function that stops.
 */
export function followRecentBoards(): () => void {
  const merge = (state: ReturnType<typeof useAppStore.getState>): void => {
    const app = state.app;
    const kept = app?.vault?.recentBoards ?? [];
    const next = mergeRecent(app?.entries ?? [], useNavStore.getState().recent, kept);
    useNavStore.getState().setRecent(next);
  };
  merge(useAppStore.getState());
  return useAppStore.subscribe((state, before) => {
    if ((state.app?.vault?.id ?? null) !== (before.app?.vault?.id ?? null)) {
      useNavStore.getState().forget();
      merge(state);
    } else if (state.app !== before.app) {
      merge(state);
    }
    const board = state.board;
    if (board !== null && board.id !== before.board?.id) useNavStore.getState().remember(board.id);
  });
}
