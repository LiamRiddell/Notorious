/**
 * @module
 * The second script's half of the kept view (#1275, ADR-0324, `pageKeep.ts` for the whole): the
 * watchdog writes the board shown, its selection and its open panel to the window's session
 * storage with each beat, and a board that opens takes them back once, read through the first
 * script's schema. The stores it reads and opens panels on are the first script's, handed in by
 * their shape, so this file carries no second copy of them.
 *
 * ```mermaid
 * flowchart LR
 *   STORES["the app and board stores"] --> VIEW["viewOf: board, selection, panel"]
 *   VIEW --> WRITE["keepView: JSON, with when"] --> STORE[("session storage")]
 *   STORE --> TAKE["takeView: parsed, removed, read by the first script"] --> PANEL["openPanel"]
 * ```
 */
import {
  KEPT_SETTINGS_SECTIONS,
  type KeptPanel,
  type KeptSettingsSection,
  MAX_KEPT_SELECTION,
  PAGE_KEPT_KEY,
} from "@notorious/protocol/pageWatch";
import type { KeptView } from "./pageKeep.ts";
import type { KeptScreen } from "./pageKeepScreen.ts";

/**
 * The side panels a board can show.
 */
type SidePanel = "activity" | "history";

/**
 * What the kept view reads and opens on the board's chrome: the board store, by its shape.
 */
export interface ChromeStore {
  getState(): {
    readonly selection: readonly string[];
    readonly layersOpen: boolean;
    readonly commentsPanelOpen: boolean;
    readonly framesOpen: boolean;
    readonly sidePanel: SidePanel | null;
    setLayersOpen(open: boolean): void;
    setCommentsPanelOpen(open: boolean): void;
    setFramesOpen(open: boolean): void;
    setSidePanel(panel: SidePanel | null): void;
  };
}

/**
 * Where the board shown is read: the app store, by its shape.
 */
export interface ShownStore {
  getState(): { readonly board: { readonly documentId: string | null } | null };
}

/**
 * Where a view is kept: the window's session storage, or a stand-in in tests.
 */
export interface KeptStore {
  read(): string | null;
  write(value: string | null): void;
}

/**
 * The window's session storage as a kept store under `key` (the board's view by default), or null
 * where it is blocked.
 */
export function sessionKeptStore(scope: unknown, key = PAGE_KEPT_KEY): KeptStore | null {
  try {
    const storage: unknown = typeof scope === "object" && scope !== null
      ? Reflect.get(scope, "sessionStorage")
      : undefined;
    if (typeof storage !== "object" || storage === null) return null;
    const call = (name: string, values: readonly unknown[]): unknown => {
      const method: unknown = Reflect.get(storage, name);
      return typeof method === "function" ? Reflect.apply(method, storage, values) : null;
    };
    return {
      read: () => {
        const value = call("getItem", [key]);
        return typeof value === "string" ? value : null;
      },
      write: (value) =>
        void (value === null ? call("removeItem", [key]) : call("setItem", [key, value])),
    };
  } catch (error) {
    // A page whose storage is blocked throws a DOMException and keeps no view: a reload opens as
    // a start would.
    if (!(error instanceof DOMException)) throw error;
    return null;
  }
}

/**
 * The view to keep now: the board shown, the first `MAX_KEPT_SELECTION` blocks of its selection
 * and its open panel; null while no board is shown.
 */
export function viewOf(shown: ShownStore, chrome: ChromeStore): KeptView | null {
  const board = shown.getState().board?.documentId ?? null;
  if (board === null) return null;
  const state = chrome.getState();
  const panel: KeptPanel = state.layersOpen
    ? "layers"
    : state.commentsPanelOpen
    ? "comments"
    : state.framesOpen
    ? "frames"
    : state.sidePanel ?? "none";
  return { board, selection: state.selection.slice(0, MAX_KEPT_SELECTION), panel };
}

/**
 * Writes `view` kept at `now` to `store`, or clears it for none; a store that refuses keeps
 * nothing.
 */
export function keepView(
  store: KeptStore | null,
  view: KeptView | KeptScreen | null,
  now: number,
): void {
  try {
    store?.write(view === null ? null : JSON.stringify({ ...view, at: now }));
  } catch (error) {
    // A full or refusing storage throws a DOMException and keeps nothing; the reload opens with
    // the core's view alone.
    if (!(error instanceof DOMException)) throw error;
  }
}

/**
 * What `store` kept, parsed and taken out so a second opening does not take it again; null for
 * nothing, a damaged entry or a store that refuses. It is still unread: the first script reads it.
 */
export function takeView(store: KeptStore | null): unknown {
  try {
    const raw = store?.read() ?? null;
    if (raw === null) return null;
    store?.write(null);
    return JSON.parse(raw);
  } catch (error) {
    // A damaged entry (a SyntaxError), or storage that refuses (a DOMException), holds no view.
    if (!(error instanceof DOMException || error instanceof SyntaxError)) throw error;
    return null;
  }
}

/**
 * Opens a kept panel on the board's chrome.
 */
export function openPanel(chrome: ChromeStore, panel: KeptPanel): void {
  const state = chrome.getState();
  if (panel === "layers") state.setLayersOpen(true);
  else if (panel === "comments") state.setCommentsPanelOpen(true);
  else if (panel === "frames") state.setFramesOpen(true);
  else if (panel !== "none") state.setSidePanel(panel);
}

/**
 * What the kept screen reads and sets in the app's navigation state: the app store, by its shape.
 */
export interface NavigationStore {
  getState(): {
    readonly board: unknown;
    readonly app: { readonly vault: unknown } | null;
    readonly settings: string | null;
    openSettings(section: KeptSettingsSection | null): void;
    restoreHome(offset: number): void;
  };
}

/**
 * The screen to keep now: the Settings section shown or Home's scroll offset; null while a board
 * is shown or no vault is open, where the core and the board's own view keep what is shown.
 */
export function screenOf(
  store: NavigationStore,
  homeScroll: () => number,
): KeptScreen | null {
  const state = store.getState();
  if (state.board !== null || state.app?.vault === undefined || state.app.vault === null) {
    return null;
  }
  const section = KEPT_SETTINGS_SECTIONS.find((known) => known === state.settings) ?? null;
  // A section the kept list does not know is not kept; Home's offset is whole and not negative.
  if (state.settings !== null && section === null) return null;
  return { settings: section, homeScroll: Math.max(0, Math.round(homeScroll())) };
}

/**
 * What `store` kept, parsed and left in place (the screen is read at start, and each beat writes
 * it again); null for nothing, a damaged entry or a store that refuses. It is still unread: the
 * first script reads it through its schema.
 */
export function peekView(store: KeptStore | null): unknown {
  try {
    const raw = store?.read() ?? null;
    return raw === null ? null : JSON.parse(raw);
  } catch (error) {
    // A damaged entry (a SyntaxError), or storage that refuses (a DOMException), holds no view.
    if (!(error instanceof DOMException || error instanceof SyntaxError)) throw error;
    return null;
  }
}

/**
 * Opens a kept screen through the app's own navigation state: Settings at its section, or Home
 * with its scroll offset left for the home screen to take once. Nothing is opened over a board
 * or a Settings section already shown, so a person who moved first is never moved back.
 */
export function openScreen(store: NavigationStore, screen: KeptScreen): void {
  const state = store.getState();
  if (state.board !== null || state.settings !== null) return;
  if (screen.settings !== null) state.openSettings(screen.settings);
  else if (screen.homeScroll > 0) state.restoreHome(screen.homeScroll);
}
