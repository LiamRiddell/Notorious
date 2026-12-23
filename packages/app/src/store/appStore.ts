/**
 * @module
 *
 * The app store: the vault, the settings, the export state and the opening of a board from a link.
 */
import { create } from "zustand";
import { applyPagePlugins } from "../pagePlugins.ts";
import type { FRAMES_VIEWS } from "@notorious/commands";
import { EXPORT_PROGRESS_COUNTS, type ExportProgressView } from "@notorious/protocol";
import { check } from "@notorious/validation";
import type { OnboardingState } from "../onboarding.tsx";
import type { SettingsSection } from "../settingsScreen.tsx";
import {
  addStep,
  type Arrival,
  takeStep,
  usableCamera,
  type ViewReturn,
  type WayBackStep,
} from "../wayBack.ts";
import type {
  ApprovalRequest,
  AppSnapshot,
  BoardSummary,
  Removal,
  TreeEntry,
  VaultHealth,
  VaultState,
} from "../types.ts";
import { useBoardStore } from "./boardStore.ts";

/**
 * How the Frames panel shows its frames (#104).
 */
export type FramesView = (typeof FRAMES_VIEWS)[number];

/**
 * A picture the export dialog opens on (#236): the blocks it shows, and the name its file starts
 * with, a frame's own when it shows one named frame.
 */
export interface ExportPicture {
  readonly blocks: readonly string[];
  readonly name: string | null;
  /**
   * The format the dialog opens on: a PNG unless a Mermaid diagram's SVG or source (#1263), the
   * Markdown files or CSV tables of the blocks (#2612) or the board's JSON Canvas file.
   */
  readonly format?: "png" | "svg" | "mmd" | "markdown" | "csv" | "canvas";
}

/**
 * The app's state.
 */
export interface AppState {
  readonly app: AppSnapshot | null;
  readonly board: TreeEntry | null;
  /**
   * Why the core cannot be reached at all (the app's topic refused), shown in place of the
   * screens with Retry; null while it answers. A refused action is never one: it is a notice
   * (`sayRefusal`) and the screen stays (#1191).
   */
  readonly failure: string | null;
  /**
   * The part that stopped when `failure` is set: the core, or the page when it could not read what
   * the core sent.
   */
  readonly failurePart: "core" | "page";
  /**
   * The core serves a newer build of the page, which reloads in a moment (ADR-0047).
   */
  readonly reloading: boolean;
  /**
   * Whether the core answers the page; a board is read-only while it does not (#237).
   */
  readonly coreConnected: boolean;
  /**
   * The first run's steps while they are on screen, else null.
   */
  readonly onboarding: OnboardingState | null;
  /**
   * The board shown is being renamed in the title bar's switcher, as a new board is.
   */
  readonly renaming: boolean;
  /**
   * The name being renamed was offered by the app, a new board's, and not asked for by the person
   * (F2 or the menu), so the first paste belongs to the board and not to the name (#3922).
   */
  readonly nameOffered: boolean;
  /**
   * Whether the command palette is open over whatever is showing (#493).
   */
  readonly commandBar: boolean;
  /**
   * The Settings section shown in place of Home, or null.
   */
  readonly settings: SettingsSection | null;
  /**
   * How far Home is scrolled, in pixels, as the home screen last reported it; a reload keeps it
   * (`pageKeepScreen.ts`).
   */
  /**
   * The offset a reload asks Home to open scrolled to, or null; the home screen takes it once.
   */
  readonly homeRestore: number | null;
  /**
   * How far the export under way has got, or null when none is reporting.
   */
  readonly exportProgress: ExportProgress | null;
  /**
   * Whether the core has the system's folder window open to have a folder confirmed
   * (`folder.waiting`, ADR-0170). It says what the core told last and nothing else: the Export
   * dialog uses it only while its own export runs.
   */
  readonly folderWaiting: boolean;
  /**
   * The way back from links followed (wayBack.ts): boards opened through board links and block
   * links, and views left by a block link to blocks on the same board, last step last.
   */
  readonly wayBack: readonly WayBackStep[];
  /**
   * The view Back asks the board shown to return to when the step it took was on this same
   * board, else null (#1253). The board takes it once.
   */
  readonly viewReturn: ViewReturn | null;
  /**
   * The view the next board to open arrives at, set by Back, else null.
   */
  readonly arrival: Arrival | null;
  setExportProgress(progress: ExportProgress | null): void;
  setFolderWaiting(waiting: boolean): void;
  openSettings(section: SettingsSection | null): void;
  restoreHome(offset: number): void;
  takeHomeRestore(): number | null;
  setApp(app: AppSnapshot | null): void;
  setOnboarding(onboarding: OnboardingState | null): void;
  setEntries(entries: readonly TreeEntry[]): void;
  /**
   * Everything the open vault's topic sends first, at once, for the vault it describes.
   */
  setVault(vault: VaultState): void;
  setSummary(board: string, summary: BoardSummary): void;
  setRemoved(removed: readonly Removal[]): void;
  setApprovals(approvals: readonly ApprovalRequest[]): void;
  setHealth(health: VaultHealth): void;
  setWorking(working: readonly string[]): void;
  /**
   * Shows `board`, or Home for null; `rename` opens the switcher's rename on it, for a board
   * just made.
   */
  openBoard(board: TreeEntry | null, rename?: boolean): void;
  /**
   * Shows `board` from a board link, adding the board left to the way back. Every other way of
   * opening a board (`openBoard`) empties it.
   */
  followLink(board: TreeEntry, from: WayBackStep): void;
  /**
   * Adds the view left by a block link to blocks on the board shown to the way back (#1253).
   * Answers false, adding nothing, when no board is shown.
   */
  hop(from: WayBackStep): boolean;
  /**
   * Goes back one level: the last board on the way back still in the vault, at the view it was
   * left at. Answers whether there was one.
   */
  goBack(): boolean;
  /**
   * The view the board shown is asked to return to, cleared once taken; null when none.
   */
  takeViewReturn(): ViewReturn | null;
  /**
   * The arrival for the board with `document`, cleared once taken; null for any other board.
   */
  takeArrival(document: string): Arrival | null;
  setRenaming(renaming: boolean): void;
  /**
   * Opens or closes the command palette.
   */
  setCommandBar(open: boolean): void;
  /**
   * Says the core cannot be reached, or the page stopped (#1275), for the failure screen.
   */
  fail(message: string, part?: "core" | "page"): void;
  setReloading(): void;
  setCoreConnected(connected: boolean): void;
}

/**
 * How far an export has got: files written of all of them, the protocol's shared model.
 */
export type ExportProgress = ExportProgressView;

/**
 * Reads an `export.progress` event's counts through the protocol's `EXPORT_PROGRESS_COUNTS`,
 * or null when they are not two whole counts in its range with no more written than there are.
 */
export function readExportProgress(written: unknown, total: unknown): ExportProgress | null {
  const read = check(EXPORT_PROGRESS_COUNTS, { written, total });
  return read.ok && read.value.written <= read.value.total ? read.value : null;
}

/**
 * Counts the returns Back asks of a board, so the board can tell a new one from one it took.
 */
let returnSerial = 0;

/**
 * A step as the way back keeps it: its camera one that can be shown, and the time it was made.
 */
function stamped(step: WayBackStep): WayBackStep {
  return { ...step, camera: usableCamera(step.camera), at: step.at ?? performance.now() };
}

/**
 * Whether the agents can be asked: the built-in agent has a model and is not turned off. A core that
 * reports no agents is ready when it lists a model, as it was before agents stored their model.
 */
export function agentsReadyOf(app: AppSnapshot | null): boolean {
  if (app === null) return false;
  const agent = app.agents?.find((one) => one.id === "board");
  if (agent === undefined) return (app.models?.length ?? 0) > 0;
  return agent.model !== null && agent.disabled === undefined;
}

/**
 * The app's state, for the screens.
 */
export const useAppStore = create<AppState>()((set, get) => ({
  app: null,
  board: null,
  failure: null,
  failurePart: "core",
  reloading: false,
  coreConnected: true,
  onboarding: null,
  renaming: false,
  nameOffered: false,
  commandBar: false,
  settings: null,
  homeRestore: null,
  exportProgress: null,
  folderWaiting: false,
  wayBack: [],
  viewReturn: null,
  arrival: null,
  setExportProgress: (exportProgress) => set({ exportProgress }),
  setFolderWaiting: (folderWaiting) => set({ folderWaiting }),
  openSettings: (settings) => set({ settings }),
  restoreHome: (homeRestore) => set({ homeRestore }),
  takeHomeRestore: () => {
    const taken = get().homeRestore;
    if (taken !== null) set({ homeRestore: null });
    return taken;
  },
  setApp: (app) => {
    // The core says which plugins are on; the page's registry follows (ADR-0357).
    applyPagePlugins(app?.plugins);
    // An agent set to a model that is there readies the agents; an agent with no model, or turned
    // off because its model is gone, takes them away (#926, ADR-0547).
    const had = agentsReadyOf(get().app);
    set({ app });
    const has = agentsReadyOf(app);
    if (had !== has) useBoardStore.getState().setAgentsReady(has);
  },
  setOnboarding: (onboarding) => set({ onboarding }),
  setEntries: (entries) =>
    set((state) => (state.app === null ? state : { app: { ...state.app, entries } })),
  setVault: ({ vault, entries, summaries, removed, working, health }) =>
    set((state) =>
      state.app === null || state.app.vault?.id !== vault
        ? state
        : { app: { ...state.app, entries, summaries, removed, working, health } }
    ),
  setRemoved: (removed) =>
    set((state) => (state.app === null ? state : { app: { ...state.app, removed } })),
  setWorking: (working) =>
    set((state) => (state.app === null ? state : { app: { ...state.app, working } })),
  setHealth: (health) =>
    set((state) => (state.app === null ? state : { app: { ...state.app, health } })),
  setApprovals: (approvals) =>
    set((state) => (state.app === null ? state : { app: { ...state.app, approvals } })),
  setSummary: (board, summary) =>
    set((state) =>
      state.app === null
        ? state
        : { app: { ...state.app, summaries: { ...state.app.summaries, [board]: summary } } }
    ),
  openBoard: (board, rename = false) =>
    set({
      board,
      renaming: rename && board !== null,
      nameOffered: rename && board !== null,
      settings: null,
      wayBack: [],
      viewReturn: null,
      arrival: null,
    }),
  followLink: (board, from) =>
    set((state) => ({
      board,
      renaming: false,
      nameOffered: false,
      settings: null,
      wayBack: addStep(state.wayBack, stamped(from)),
      viewReturn: null,
      arrival: null,
    })),
  hop: (from) => {
    if (get().board === null) return false;
    set((state) => ({ wayBack: addStep(state.wayBack, stamped(from)) }));
    return true;
  },
  goBack: () => {
    const state = get();
    const taken = takeStep(state.wayBack, state.app?.entries ?? []);
    if (taken === null) {
      set({ wayBack: [] });
      return false;
    }
    const { step, board, rest } = taken;
    // A step from the board shown returns to its view without opening the board again (#1253).
    if (board.id === state.board?.id) {
      set({
        wayBack: rest,
        viewReturn: { camera: step.camera, block: step.block, serial: ++returnSerial },
      });
      return true;
    }
    const document = board.documentId ?? "";
    set({
      board,
      renaming: false,
      nameOffered: false,
      settings: null,
      wayBack: rest,
      viewReturn: null,
      arrival: { document, camera: step.camera, block: step.block },
    });
    return true;
  },
  takeViewReturn: () => {
    const view = get().viewReturn;
    if (view !== null) set({ viewReturn: null });
    return view;
  },
  takeArrival: (document) => {
    const arrival = get().arrival;
    if (arrival === null || arrival.document !== document) return null;
    set({ arrival: null });
    return arrival;
  },
  // Renaming asked for by the person (F2, the menu) is their choice, never an offer.
  setRenaming: (renaming) => set({ renaming, nameOffered: false }),
  setCommandBar: (commandBar) => set({ commandBar }),
  fail: (failure, part = "core") => set({ failure, failurePart: part }),
  setReloading: () => set({ reloading: true }),
  setCoreConnected: (connected) => {
    if (get().coreConnected !== connected) set({ coreConnected: connected });
  },
}));

/**
 * Opens the board with `document` from the link card `block` on the board shown, the entry
 * point the board link card calls (#416, #417): the board left, its view and the card go on the
 * way back. Answers false, opening nothing, when no board in the vault has that document or
 * nothing is shown to come back to.
 */
export function openFromLink(document: string, block: string): boolean {
  const app = useAppStore.getState();
  const from = app.board;
  const target = app.app?.entries.find((entry) =>
    entry.kind === "board" && entry.documentId === document
  );
  if (from === null || target === undefined || target.id === from.id) return false;
  const camera = useBoardStore.getState().camera;
  app.followLink(target, { entry: from.id, camera, block });
  return true;
}
