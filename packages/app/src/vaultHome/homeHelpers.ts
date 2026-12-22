/**
 * @module
 *
 * What the vault home reads: its actions, the entries' handlers and the boards' order, names, tones and meta.
 */
import { type HomeChoiceCommand } from "../homeBoards.tsx";
import type { HomeChosen } from "@notorious/protocol";
import { type NuiTone } from "@notorious/ui/kit";
import { createFormats } from "@notorious/i18n";
import { appTranslator, translate } from "../language.ts";
import { type MenuEntry } from "../overlays.tsx";
import type { BoardSummary, TreeEntry } from "../types.ts";
import { type StartingPointId } from "../startingPoints.ts";
import { type ExportOutcome } from "../exportDialog.tsx";
import type { ExportFormat, Template } from "@notorious/protocol";
import { type PreviewPainter, type PreviewReader } from "../homeCardPreview.tsx";
import { type EntryLook } from "../iconChoice.tsx";

/**
 * What an export from Home covers: a board, a project, or the whole vault.
 */
export type ExportScope =
  | { readonly kind: "board" | "project"; readonly entry: TreeEntry }
  | { readonly kind: "vault" };

/**
 * The core's export command for a scope: a board by its document, a project by its tree id,
 * or the vault, and for one board as JSON Canvas the file's own name when one was chosen. A
 * board with no document has nothing to write, so it answers null.
 */
export function exportCall(
  scope: ExportScope,
  format: ExportFormat,
  folder: string,
  fileName: string | null = null,
): { command: string; input: Record<string, string> } | null {
  if (scope.kind === "vault") return { command: "app.vault.export", input: { format, folder } };
  if (scope.kind === "project") {
    return { command: "app.project.export", input: { project: scope.entry.id, format, folder } };
  }
  const board = scope.entry.documentId;
  if (board === null) return null;
  const input: Record<string, string> = { board, format, folder };
  if (fileName !== null) input["fileName"] = fileName;
  return { command: "app.board.export", input };
}

/**
 * What the home screen asks the app to do.
 */
export interface HomeActions {
  /**
   * Makes a project and answers its tree id, so Home can select it.
   */
  createProject(name: string, look?: EntryLook): Promise<string | null>;
  /**
   * Sets a project's icon and color.
   */
  setLook?(entry: string, look: EntryLook): Promise<void>;
  /**
   * Adds the sample project, Japan trip 2027, and answers its tree id.
   */
  trySample?(): Promise<string | null>;
  /**
   * Makes a board in `project` from a starting point, opens it and starts its rename.
   */
  createBoard(project: string | null, start: StartingPointId): Promise<void>;
  /**
   * Keeps how Home shows the open vault's boards (`app.home.view`, `app.home.sort`) and answers
   * the vault's choice whole (ADR-0446).
   */
  homeChoice?(command: HomeChoiceCommand, input: Record<string, unknown>): Promise<HomeChosen>;
  /**
   * Makes a board in `project` holding a copy of template `template`, and opens it (#228).
   */
  createBoardFromTemplate?(project: string | null, template: Template): Promise<void>;
  rename(entry: string, name: string): Promise<void>;
  /**
   * Stars a board, or takes its star away.
   */
  setStar?(entry: string, starred: boolean): Promise<void>;
  /**
   * Moves a board into a project, or out of every project with null.
   */
  move?(entry: string, parent: string | null): Promise<void>;
  /**
   * Deletes a project or a board, and answers the id of the removal it kept for Undo, or null
   * when the delete was too large to keep (#1194).
   */
  remove(entry: string): Promise<string | null>;
  /**
   * Writes a board, a project's or the vault's boards outside the vault: into a folder, or
   * for one board as JSON Canvas into the file named.
   */
  exportScope?(
    scope: ExportScope,
    format: ExportFormat,
    folder: string,
    fileName: string | null,
  ): Promise<ExportOutcome>;
  /**
   * Opens Settings on a section.
   */
  openSettings?(section: "vault" | "storage"): void;
  /**
   * Copies a board beside the original, as "Name (copy)", without opening it.
   */
  duplicate?(entry: TreeEntry): Promise<void>;
  /**
   * Puts a deleted project or board back, by its removal.
   */
  restore(removal: string): Promise<void>;
  openBoard(entry: TreeEntry): void;
  /**
   * Opens a board in a new window through `app.board.open_in_new_window` (#3035); absent where the
   * app cannot.
   */
  openBoardInWindow?(entry: TreeEntry): Promise<void>;
  /**
   * Copies a board's link through `app.board.copy_link` (#3036): answers the link to put on the
   * clipboard; absent where the app cannot.
   */
  copyBoardLink?(entry: TreeEntry): Promise<string>;
  closeVault(): void;
  /**
   * Opens another vault in this window, by its folder.
   */
  openVault?(path: string): Promise<void>;
  /**
   * Reads a board's cached preview picture in a look through `app.board.preview.read` (#160,
   * ADR-0267): the core's answer as it came. A board card shows the picture in place of its
   * miniature when there is one; without this the cards keep their miniatures.
   */
  readPreview?: PreviewReader;
  /**
   * Asks the core to paint a board's picture in the background through `app.board.preview.paint`
   * (#160, ADR-0280), for a card that came into view without one.
   */
  paintPreview?: PreviewPainter;
}

/**
 * The boards directly inside `project` (null for the boards outside every project).
 */
export function boardsIn(entries: readonly TreeEntry[], project: string | null): TreeEntry[] {
  return entries.filter((entry) => entry.kind === "board" && entry.parent === project);
}

/**
 * The entries with the starred ones first, each group keeping its own order.
 */
export function starredFirst(entries: readonly TreeEntry[]): TreeEntry[] {
  return [
    ...entries.filter((entry) => entry.starred === true),
    ...entries.filter((entry) => entry.starred !== true),
  ];
}

/**
 * The name for something new: `base`, or `base 2`, `base 3` and so on when taken.
 */
export function freshName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let number = 2;; number++) {
    if (!taken.includes(`${base} ${number}`)) return `${base} ${number}`;
  }
}

/**
 * The tones a project or a board is given, in order.
 */
const TONES: readonly NuiTone[] = ["signal", "amber", "blue", "green", "violet", "pink", "red"];

/**
 * A steady tone for an entry, so it keeps its color from one visit to the next.
 */
export function toneOf(id: string): NuiTone {
  let hash = 0;
  for (const character of id) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length] ?? "signal";
}

/**
 * How many boards there are, in words.
 */
export function boardCount(count: number): string {
  return translate("vaultHome.boardCount", { count });
}

/**
 * How long ago `iso` was, as a card says it: "just now", "5 minutes ago", "2 hours ago",
 * "yesterday", "3 days ago", or the date. Undefined for a time that cannot be read.
 */
export function editedAgo(iso: string, now: Date): string | undefined {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return undefined;
  const minutes = Math.floor((now.getTime() - then) / 60_000);
  if (minutes < 1) return translate("vaultHome.justNow");
  if (minutes < 60) return translate("vaultHome.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return translate("vaultHome.hoursAgo", { count: hours });
  const days = Math.floor(hours / 24);
  if (days === 1) return translate("vaultHome.yesterday");
  if (days < 7) return translate("vaultHome.daysAgo", { count: days });
  return createFormats(appTranslator.current.language).date(then, "monthDay");
}

/**
 * A board card's meta line: "6 notes, edited 2 hours ago" when all are notes, else "7 blocks, ...",
 * "Empty", or "Not opened here yet" before this device has seen the board, so every card in a row
 * has its line (#1190) and none claims a board it has not read is empty.
 */
export function cardMeta(summary: BoardSummary | undefined, now: Date): string {
  if (summary === undefined) return translate("vaultHome.notOpened");
  if (summary.blocks === 0) return translate("vaultHome.empty");
  const everyBlockIsANote = summary.notes > 0 && summary.notes === summary.blocks;
  const word = everyBlockIsANote ? "vaultHome.noteCount" : "vaultHome.blockCount";
  const held = translate(word, { count: summary.blocks });
  const ago = summary.editedAt === null ? undefined : editedAgo(summary.editedAt, now);
  return ago === undefined ? held : translate("vaultHome.editedAgo", { held, ago });
}

/**
 * A board card's preview and meta line from its summary.
 */
export function boardCardLook(
  summary: BoardSummary | undefined,
): {
  preview: "notes" | "empty" | "tiles";
  blocks?: NonNullable<BoardSummary["tiles"]>[number][];
  meta: string;
} {
  const tiles = summary?.tiles ?? [];
  // Tiles from the board's own blocks stand in until a preview image is made; a board never
  // opened on this device keeps the kit's picture of notes.
  const look = summary?.blocks === 0
    ? { preview: "empty" as const }
    : tiles.length > 0
    ? { preview: "tiles" as const, blocks: [...tiles] }
    : { preview: "notes" as const };
  return { ...look, meta: cardMeta(summary, new Date()) };
}

/**
 * A rename or a new project being named.
 */
export type Naming =
  | { readonly kind: "rename"; readonly entry: TreeEntry; readonly name: string }
  | { readonly kind: "project"; readonly name: string };

/**
 * The menu open over the screen.
 */
export type OpenMenu = {
  readonly at: { x: number; y: number };
  /**
   * The element the menu opens against, when it has one.
   */
  readonly anchor?: {
    readonly element: HTMLElement;
    readonly placement: "bottom-start" | "bottom-end";
  };
  readonly entries: MenuEntry[];
  readonly width?: number;
  readonly label?: string;
};

/**
 * What a project's or a board's menu does.
 */
export interface EntryHandlers {
  /**
   * Opens a board, or shows a project on Home.
   */
  open(entry: TreeEntry): void;
  rename(entry: TreeEntry): void;
  /**
   * Copies a board beside it; absent where boards cannot be copied.
   */
  duplicate?(entry: TreeEntry): void;
  /**
   * Opens the icon picker for a project; absent where icons cannot be changed.
   */
  changeIcon?(entry: TreeEntry): void;
  /**
   * Opens the export dialog for a project; absent where projects cannot be exported.
   */
  exportProject?(entry: TreeEntry): void;
  /**
   * Opens the export dialog for a board; absent where boards cannot be exported.
   */
  exportBoard?(entry: TreeEntry): void;
  /**
   * Stars a board or takes its star away; absent where boards cannot be starred.
   */
  star?(entry: TreeEntry): void;
  /**
   * Opens the board details dialog for a board (ADR-0446); absent where it is not offered.
   */
  details?(entry: TreeEntry): void;
  /**
   * Opens a board in a new window (Ctrl+Enter); absent where it is not offered.
   */
  openInWindow?(entry: TreeEntry): void;
  /**
   * Copies a board's link to the clipboard; absent where it is not offered.
   */
  copyLink?(entry: TreeEntry): void;
  /**
   * Moves a board into a project, or out of every project with null; absent where boards
   * cannot be moved.
   */
  move?(entry: TreeEntry, parent: string | null): void;
  /**
   * The projects a board can move into.
   */
  projects?: readonly TreeEntry[];
  remove(entry: TreeEntry): void;
}
