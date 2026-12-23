/**
 * @module
 * The rules of the navigation panel (ADR-0462), apart from how it is drawn: whether it docks or
 * overlays at a window width, the rows it lists (Home, the recent boards, the projects with the
 * boards of the open ones, or search results), which rows a scroll window draws so a thousand
 * projects cost a screenful, which row a key moves to, and how the open state is kept on the
 * device. The search and its ranking are ADR-0278's (`navModel.ts`); nothing here reads a name
 * as anything but text.
 *
 * ```mermaid
 * flowchart LR
 *   SNAP["Vault tree, recent boards, open projects"] --> ITEMS["panelItems: Home, Recent, Projects"]
 *   QUERY["Search text"] --> FIND["searchItems: ranked hits"]
 *   ITEMS & FIND --> WINDOW["visibleRange: the rows in view"]
 *   KEY["A key"] --> STEP["stepActive: the next row that can take focus"]
 * ```
 */
import { boolean, check, object } from "@notorious/validation";
import {
  boardCounts,
  type NavHit,
  type NavSnapshot,
  projectOf,
  projectsOf,
  recentBoards,
  searchTargets,
} from "./navModel.ts";
import { groupHits } from "./goPanelModel.ts";
import { NOTE_ROWS, type NoteRow, noteRows, NOTES_OFF, type NotesView } from "./navigationNotes.ts";
import type { TreeEntry } from "./types.ts";

/**
 * The panel's width in CSS pixels, fixed for now (ADR-0462): `navigation-panel-width`.
 */
export const PANEL_WIDTH = 264;

/**
 * The narrowest window the panel docks in; below it the panel overlays the board, so a narrow
 * canvas is never squeezed (ADR-0462).
 */
export const DOCK_MIN_WINDOW = 800;

/**
 * The narrowest window the panel starts open in on a first run.
 */
export const OPEN_MIN_WINDOW = 1024;

/**
 * The name the open state is kept under on the device.
 */
export const PANEL_KEY = "navigation.panel";

/**
 * How the panel shows: not at all, docked beside the board, or over it.
 */
export type PanelMode = "closed" | "docked" | "overlay";

/**
 * The mode for an open or closed panel in a window `width` CSS pixels wide.
 */
export function panelMode(open: boolean, width: number): PanelMode {
  if (!open) return "closed";
  return width >= DOCK_MIN_WINDOW ? "docked" : "overlay";
}

/**
 * Whether the overlay holds the screen behind it (#3924): from the moment it starts to slide in
 * until it starts to slide out, so the keyboard and a screen reader stay in the panel while it is
 * over the board, and are free as it leaves, when the keyboard goes back to the mark. A docked
 * panel, a shut one and Settings (which takes the panel's place) hold nothing.
 */
export function overlayHoldsScreen(
  mode: PanelMode,
  phase: DockPhase,
  settingsShown: boolean,
): boolean {
  return mode === "overlay" && !settingsShown && (phase === "open" || phase === "opening");
}

/**
 * Whether the panel is open on a first run in a window `width` wide.
 */
export function openOnFirstRun(width: number): boolean {
  return width >= OPEN_MIN_WINDOW;
}

/**
 * Whether the panel is open as a window `width` wide starts, given what the device kept for the
 * docked panel (null for nothing kept): a window narrower than the dock starts with the overlay
 * shut, whatever was kept, so the overlay never covers the board unasked (ADR-0575).
 */
export function openAtStart(width: number, kept: boolean | null): boolean {
  if (!(width >= DOCK_MIN_WINDOW)) return false;
  return kept ?? openOnFirstRun(width);
}

/**
 * What a resize across the dock's width does to the panel: nothing (null) while the window stays on
 * one side, else the open state of the mode it enters (shut on the way down, as the device kept it on
 * the way up) and that it takes it at once, with no slide, because the mode flips at the same moment.
 * It is never a choice, so nothing is written on the device for it.
 */
export function resizeOutcome(
  wasWide: boolean,
  width: number,
  kept: boolean | null,
): { readonly open: boolean; readonly instant: true } | null {
  if (wasWide === keepsChoice(width)) return null;
  return { open: openAtStart(width, kept), instant: true };
}

/**
 * Whether an open panel is shut as the dock starts to work (it mounts, or a vault opens) in a window
 * `width` wide: a narrow start is always shut, whatever the store holds, so a redrawn dock or a vault
 * opened after the window was narrowed never shows the overlay unasked.
 */
export function shutsAtNarrowStart(width: number, open: boolean): boolean {
  return open && !keepsChoice(width);
}

/**
 * Whether a change of the open state is kept on the device: only one made while the panel docks, so
 * the overlay opening and closing never changes what the docked panel does.
 */
export function keepsChoice(width: number): boolean {
  return width >= DOCK_MIN_WINDOW;
}

/**
 * Whether the overlay is shut as Settings draws: Settings takes the panel's place (ADR-0574), and an
 * overlay left open would come back over the board or Home unasked when Settings is left. A docked
 * panel is only not drawn meanwhile and comes back as it was.
 */
export function overlayShutsForSettings(mode: PanelMode, settingsShown: boolean): boolean {
  return settingsShown && mode === "overlay";
}

/**
 * What to do with the open state when it changes or Settings comes and goes (ADR-0574): while
 * Settings shows nothing is kept, because the dock may shut an overlay for it and that is not the
 * person's choice; on leaving Settings the first step keeps nothing either, and reopens the panel
 * when the window docks and the device kept it open. Otherwise the state is kept as it is.
 */
export function keepStep(
  state: {
    readonly settingsShown: boolean;
    readonly wasPaused: boolean;
    readonly wide: boolean;
    readonly open: boolean;
    readonly kept: boolean | null;
  },
): { readonly paused: boolean; readonly write: boolean; readonly reopen: boolean } {
  if (state.settingsShown) return { paused: true, write: false, reopen: false };
  if (!state.wasPaused) return { paused: false, write: true, reopen: false };
  const reopen = state.wide && state.kept === true && !state.open;
  return { paused: false, write: false, reopen };
}

/**
 * Whether the Notorious mark says the panel is expanded: it is open and on screen, which it is not
 * while Settings holds its place.
 */
export function markExpanded(kept: boolean, settingsShown: boolean): boolean {
  return kept && !settingsShown;
}

const KEPT = object({ open: boolean() });

/**
 * The open state kept as `text`, or null for nothing kept or anything that is not the kept shape.
 */
export function readKeptOpen(text: string | null): boolean | null {
  if (text === null) return null;
  try {
    const checked = check(KEPT, JSON.parse(text));
    return checked.ok ? checked.value.open : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/**
 * The text that keeps the open state.
 */
export function keptOpenText(open: boolean): string {
  return JSON.stringify({ open });
}

/**
 * The most rows of results the panel lists; the rest are one line saying how many.
 */
export const RESULT_ROWS = 60;

/**
 * One row of the panel's list.
 */
export type PanelItem =
  | { readonly key: string; readonly kind: "home"; readonly current: boolean }
  | { readonly key: string; readonly kind: "heading"; readonly heading: PanelHeading }
  | {
    readonly key: string;
    readonly kind: "recent";
    readonly entry: TreeEntry;
    readonly current: boolean;
  }
  | {
    readonly key: string;
    readonly kind: "project";
    readonly entry: TreeEntry;
    readonly count: number;
    readonly open: boolean;
    readonly current: boolean;
  }
  | {
    readonly key: string;
    readonly kind: "board";
    readonly entry: TreeEntry;
    readonly depth: 0 | 1;
    readonly current: boolean;
  }
  | { readonly key: string; readonly kind: "newProject" }
  | { readonly key: string; readonly kind: "hit"; readonly hit: NavHit }
  | { readonly key: string; readonly kind: "foundNote"; readonly note: NoteRow }
  | { readonly key: string; readonly kind: "wait" }
  | {
    readonly key: string;
    readonly kind: "none";
    readonly why: "results" | "names" | "projects" | "notesFailed" | "notesReading";
  }
  | { readonly key: string; readonly kind: "more"; readonly count: number };

/**
 * The words a heading says, by name.
 */
export type PanelHeading = "recent" | "projects" | "results" | "notes";

/**
 * Whether a row can take the keyboard and be chosen.
 */
export function isChoosable(item: PanelItem): boolean {
  return item.kind !== "heading" && item.kind !== "none" && item.kind !== "more" &&
    item.kind !== "wait" && !(item.kind === "hit" && item.hit.disabled);
}

/**
 * The projects open when the panel first draws: the one that holds the board shown.
 */
export function initiallyOpen(snapshot: NavSnapshot): ReadonlySet<string> {
  const here = projectOf(snapshot.entries, snapshot.board)?.id;
  return new Set(here === undefined ? [] : [here]);
}

/**
 * The Recent heading and a row for each board shown lately, or nothing when there are none.
 */
function recentItems(snapshot: NavSnapshot, recent: readonly string[]): PanelItem[] {
  const lately = recentBoards(snapshot.entries, recent);
  if (lately.length === 0) return [];
  return [
    { key: "h:recent", kind: "heading", heading: "recent" },
    ...lately.map((entry): PanelItem => ({
      key: `r:${entry.id}`,
      kind: "recent",
      entry,
      current: entry.id === snapshot.board,
    })),
  ];
}

/**
 * The rows with no search: Home, the boards shown lately, then every project, each followed by its
 * boards while it is open, then the boards that sit in no project.
 */
export function panelItems(
  snapshot: NavSnapshot,
  recent: readonly string[],
  open: ReadonlySet<string>,
): PanelItem[] {
  // Home is always first; the boards shown lately come next, when there are any.
  const items: PanelItem[] = [{ key: "home", kind: "home", current: snapshot.board === null }];
  items.push(...recentItems(snapshot, recent));
  // Every project is a row; its boards follow it only while it is open.
  items.push({ key: "h:projects", kind: "heading", heading: "projects" });
  items.push({ key: "new-project", kind: "newProject" });
  const projects = projectsOf(snapshot.entries);
  const counts = boardCounts(snapshot.entries);
  const byParent = boardsByParent(snapshot.entries);
  for (const entry of projects) {
    const isOpen = open.has(entry.id);
    const here = projectOf(snapshot.entries, snapshot.board)?.id === entry.id;
    items.push({
      key: `p:${entry.id}`,
      kind: "project",
      entry,
      count: counts.get(entry.id) ?? 0,
      open: isOpen,
      current: here && snapshot.board === null,
    });
    if (!isOpen) continue;
    for (const board of byParent.get(entry.id) ?? []) {
      items.push({
        key: `b:${board.id}`,
        kind: "board",
        entry: board,
        depth: 1,
        current: board.id === snapshot.board,
      });
    }
  }
  // A board in no project sits after the projects, at the top level.
  for (const board of byParent.get(null) ?? []) {
    items.push({
      key: `b:${board.id}`,
      kind: "board",
      entry: board,
      depth: 0,
      current: board.id === snapshot.board,
    });
  }
  if (projects.length === 0 && (byParent.get(null) ?? []).length === 0) {
    items.push({ key: "none:projects", kind: "none", why: "projects" });
  }
  return items;
}

/**
 * The boards with a document, by the project they are in (null for none), starred first then in
 * the tree's order, grouped in one pass so a thousand projects cost one walk of the tree.
 */
function boardsByParent(entries: readonly TreeEntry[]): Map<string | null, TreeEntry[]> {
  const grouped = new Map<string | null, TreeEntry[]>();
  for (const entry of entries) {
    if (entry.kind !== "board" || entry.documentId === null) continue;
    const list = grouped.get(entry.parent);
    if (list === undefined) grouped.set(entry.parent, [entry]);
    else list.push(entry);
  }
  for (const [parent, list] of grouped) {
    grouped.set(parent, [
      ...list.filter((board) => board.starred === true),
      ...list.filter((board) => board.starred !== true),
    ]);
  }
  return grouped;
}

/**
 * The boards of one project, as the Go to panel lists them (starred first), for a caller that
 * wants only one.
 */

/**
 * How many skeleton rows stand in for notes that are being found.
 */
export const WAITING_NOTE_ROWS = 3;

/**
 * The Notes group of a search for what `notes` holds: nothing while the search is not wired or the
 * ask is young, skeleton rows when it is slow, the notes found (each on a board the vault still
 * lists) with a line when boards were still being read, or one calm line when the ask failed.
 */
function noteItems(notes: NotesView, snapshot: NavSnapshot): PanelItem[] {
  const heading: PanelItem = { key: "h:notes", kind: "heading", heading: "notes" };
  // One case for each phase of the ask; only a finished one lists notes.
  switch (notes.phase) {
    case "off":
    case "quiet":
      return [];
    case "waiting":
      return [
        heading,
        ...Array.from(
          { length: WAITING_NOTE_ROWS },
          (_, at): PanelItem => ({ key: `w:${at}`, kind: "wait" }),
        ),
      ];
    case "failed":
      return [heading, { key: "none:notesFailed", kind: "none", why: "notesFailed" }];
    case "done": {
      const found = noteRows(notes.hits, snapshot.entries).slice(0, NOTE_ROWS);
      const reading: PanelItem[] = notes.reading > 0
        ? [{ key: "none:notesReading", kind: "none", why: "notesReading" }]
        : [];
      if (found.length === 0 && reading.length === 0) return [];
      return [
        heading,
        ...found.map((note): PanelItem => ({ key: note.key, kind: "foundNote", note })),
        ...reading,
      ];
    }
  }
}

/**
 * The rows while a search is typed: the ranked hits by name, boards then projects then vaults, at
 * most `RESULT_ROWS`, with a line for what was left out, then the Notes group (`notes`) of text
 * found on any board. With nothing in either, one line says nothing matched, and says what was
 * searched: names and notes, or names alone when notes are not searched. While the notes are
 * still being asked for and no name matched, the list is empty rather than claiming nothing.
 */
export function searchItems(
  query: string,
  snapshot: NavSnapshot,
  recent: readonly string[],
  notes: NotesView = NOTES_OFF,
): PanelItem[] {
  const found = searchTargets(query, snapshot, recent);
  const hits = groupHits(found.hits).slice(0, RESULT_ROWS);
  const items: PanelItem[] = [];
  if (hits.length > 0) {
    items.push({ key: "h:results", kind: "heading", heading: "results" });
    for (const hit of hits) items.push({ key: `s:${hit.kind}:${hit.id}`, kind: "hit", hit });
    const left = found.more + found.hits.length - hits.length;
    if (left > 0) items.push({ key: "more", kind: "more", count: left });
  }
  items.push(...noteItems(notes, snapshot));
  if (items.length > 0) return items;
  if (notes.phase === "quiet") return items;
  return [{
    key: "none:results",
    kind: "none",
    why: notes.phase === "done" ? "results" : "names",
  }];
}

/**
 * Where the panel is in its slide: shut, sliding in, in, or sliding out.
 */
export type DockPhase = "closed" | "opening" | "open" | "closing";

/**
 * The phase after the panel is asked to be open (`want`) or shut. Under reduced motion it goes
 * straight there; asked the other way mid-slide it turns round at once, never skipping to an end.
 */
export function dockPhase(phase: DockPhase, want: boolean, reduced: boolean): DockPhase {
  if (want) {
    if (phase === "open" || phase === "opening") return phase;
    return reduced ? "open" : "opening";
  }
  if (phase === "closed" || phase === "closing") return phase;
  return reduced ? "closed" : "closing";
}

/**
 * The phase once the slide has ended: in, or shut.
 */
export function settledPhase(phase: DockPhase): DockPhase {
  if (phase === "opening") return "open";
  if (phase === "closing") return "closed";
  return phase;
}

/**
 * The rows a scroll window draws.
 */
export interface VisibleRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Where the list's scroll offset must be for the focus ring of row `index` to show whole (#3263).
 * The list holds its rows `reach` px in from its scroll box on every side, so the ring (which
 * reaches `reach` px past the row) spans `index * rowHeight` to `index * rowHeight + rowHeight +
 * 2 * reach` in the scroll box's own coordinates, and `clientHeight` counts both paddings. A ring
 * already inside the window leaves `scrollTop` as it is; one above it brings the ring's top to the
 * window's top and one below it brings the ring's bottom to the window's bottom. A number that is
 * not finite or is negative reads as zero, and the answer is never negative.
 */
export function scrollTopToShowRing(
  index: number,
  rowHeight: number,
  reach: number,
  scrollTop: number,
  clientHeight: number,
): number {
  const whole = (value: number) => Number.isFinite(value) && value > 0 ? value : 0;
  const top = whole(scrollTop);
  const ringTop = whole(index) * whole(rowHeight);
  const ringBottom = ringTop + whole(rowHeight) + 2 * whole(reach);
  if (ringTop < top) return ringTop;
  if (ringBottom > top + whole(clientHeight)) return Math.max(0, ringBottom - whole(clientHeight));
  return top;
}

/**
 * The rows of `count` (each `rowHeight` tall) a view `viewport` tall scrolled `scrollTop` shows,
 * with `overscan` rows either side, so a thousand projects draw a screenful. Any number that is
 * not finite or is negative reads as zero, and the range never leaves `0..count`.
 */
export function visibleRange(
  count: number,
  rowHeight: number,
  scrollTop: number,
  viewport: number,
  overscan = 4,
): VisibleRange {
  const whole = (value: number) => Number.isFinite(value) && value > 0 ? value : 0;
  const total = Math.floor(whole(count));
  if (total === 0 || whole(rowHeight) === 0) return { start: 0, end: 0 };
  const first = Math.floor(whole(scrollTop) / rowHeight);
  const last = Math.ceil((whole(scrollTop) + whole(viewport)) / rowHeight);
  return {
    start: Math.min(total, Math.max(0, first - overscan)),
    end: Math.min(total, last + overscan),
  };
}

/**
 * The key that moves the active row.
 */
export type PanelKey = "up" | "down" | "home" | "end";

/**
 * The index of the row the keyboard moves to from `from` (-1 for none), skipping rows that cannot
 * be chosen; `from` stays when there is nowhere to go, and -1 when no row can be chosen at all.
 */
export function stepActive(items: readonly PanelItem[], from: number, key: PanelKey): number {
  const choosable = (index: number) => {
    const item = items[index];
    return item !== undefined && isChoosable(item);
  };
  if (key === "home" || key === "end") {
    const order = key === "home"
      ? items.map((_, index) => index)
      : items.map((_, index) => items.length - 1 - index);
    return order.find(choosable) ?? -1;
  }
  const step = key === "down" ? 1 : -1;
  for (let at = from + step; at >= 0 && at < items.length; at += step) {
    if (choosable(at)) return at;
  }
  return choosable(from) ? from : items.findIndex((_, index) => choosable(index));
}

/**
 * How far the board's card start edge moved when the panel docked or left, in pixels: positive
 * when the card moved toward the end. The camera is moved by the same distance the other way so
 * what the person was looking at stays where it is on screen. A value that is not finite is zero.
 */
export function cameraShift(before: number, after: number): number {
  const moved = after - before;
  return Number.isFinite(moved) ? moved : 0;
}

/**
 * The point a row's menu opens at when its More button is pressed: under the button's inline end
 * edge, so the menu sits at the row's end whichever way the layout runs. `rtl` is a mirrored
 * layout, where the end is the left edge. A rectangle that is not a number gives the origin, never
 * a menu off the screen.
 */
export function menuPointOf(
  rect: { readonly left: number; readonly right: number; readonly bottom: number },
  rtl: boolean,
): { readonly x: number; readonly y: number } {
  const x = rtl ? rect.left : rect.right;
  return Number.isFinite(x) && Number.isFinite(rect.bottom)
    ? { x, y: rect.bottom }
    : { x: 0, y: 0 };
}
