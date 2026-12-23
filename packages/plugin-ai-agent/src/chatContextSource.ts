/**
 * @module
 * Where the chat's context is read from (agent chat step 5): the open vault and its boards from the
 * app's state, the board on screen and its selection from the board's host and the board store. A
 * read is cheap and only ids, kinds and rectangles: no block text is read, and the page never sends
 * any (section 8.5). `useContextInput` keeps the answer for the composer and changes it only when
 * the selection settles (`chatContextSettle.ts`), so a drag, a pan or a zoom draws nothing of the
 * chat; `readContextInput` is the same read for a command that runs outside any component.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  subscribeWindowScreen,
  useAppStore,
  useBoardStore,
  windowScreen,
} from "@notorious/app/plugin";
import { BLOCK_KINDS } from "@notorious/protocol";
import { type ChatBoard, chatBoardFor, subscribeChatBoards } from "./chatBoards.ts";
import type { ContextBlock, ContextBoard, ContextInput } from "./chatContext.ts";
import { createSettler } from "./chatContextSettle.ts";

/**
 * The block kinds this build knows by name; any other counts as "block" (a placeholder, a plugin off).
 */
export const KNOWN_KINDS: ReadonlySet<string> = new Set<string>(BLOCK_KINDS);

/**
 * How long a change waits to settle: `duration-base`, 200 ms (the kit's motion token).
 */
export const SETTLE_DELAY = 200;

/**
 * The host of the board a tree entry names, or null when it is not open.
 */
function hostOf(entry: { readonly documentId: string | null } | null): ChatBoard | null {
  return entry === null ? null : chatBoardFor(entry.documentId);
}

/**
 * The blocks of the board `host` holds, or none when the board cannot say: a board part that throws
 * hands the error to the page's watchdog and the chips carry on from what is known, so the composer
 * never goes blank for a board that failed.
 */
export function blocksOf(host: ChatBoard | null): readonly ContextBlock[] {
  if (host === null || host.blocks === undefined) return [];
  try {
    return host.blocks();
  } catch (error) {
    reportError(error);
    return [];
  }
}

/**
 * The context of the window now.
 */
export function readContextInput(): ContextInput {
  // The vault and its boards from the app's state; the board on screen from its part's host.
  const app = useAppStore.getState().app;
  const entry = useAppStore.getState().board;
  const vault = app?.vault ?? null;
  const boards = new Map<string, string>();
  for (const each of app?.entries ?? []) {
    if (each.kind === "board" && each.documentId !== null) boards.set(each.documentId, each.name);
  }
  const host = hostOf(entry);
  const parentId = entry === null ? null : entry.parent;
  const parent = parentId === null ? undefined : app?.entries.find((each) => each.id === parentId);
  const board: ContextBoard | null = entry === null || host === null || entry.documentId === null
    ? null
    : {
      id: entry.documentId,
      // A rename lands in the vault's list; the entry the board was opened with keeps its old name.
      name: app?.entries.find((each) => each.id === entry.id)?.name ?? entry.name,
      blocks: blocksOf(host),
      selection: useBoardStore.getState().selection,
      project: parent === undefined ? null : { id: parent.id, name: parent.name },
    };
  // Home's project is asked about only on Home; a board has its own and Settings is never sent.
  const screen = board === null ? windowScreen() : null;
  const project = screen !== null && screen.kind === "home" ? screen.project : null;
  return {
    vault: vault === null ? null : { id: vault.id, name: vault.name },
    board,
    boards,
    ...(board === null ? { project } : {}),
  };
}

/**
 * The kind of screen on show, for the empty state: a board, the vault's home, a project's home or
 * Settings.
 */
export type ScreenKind = "board" | "vault" | "project" | "settings";

/**
 * The kind of screen on show now.
 */
export function screenKind(): ScreenKind {
  const screen = windowScreen();
  if (screen.kind === "home") return screen.project === null ? "vault" : "project";
  return screen.kind;
}

/**
 * The screen's kind, drawn again only when it changes.
 */
export function useScreenKind(): ScreenKind {
  return useSyncExternalStore(subscribeWindowScreen, screenKind, screenKind);
}

/**
 * The ids of the blocks the camera shows now, for the "What is in view" chip; none without a board.
 */
export function readViewIds(): readonly string[] {
  const entry = useAppStore.getState().board;
  const host = hostOf(entry);
  const camera = host?.camera?.() ?? null;
  const viewport = host?.viewport?.() ?? null;
  if (host === null || camera === null || viewport === null || camera.zoom <= 0) return [];
  const width = viewport.width / camera.zoom;
  const height = viewport.height / camera.zoom;
  const ids: string[] = [];
  for (const block of blocksOf(host)) {
    if (intersects(block, camera.x, camera.y, width, height)) ids.push(block.id);
  }
  return ids;
}

/**
 * Whether a block touches the rectangle at (x, y) of the given size.
 */
function intersects(block: ContextBlock, x: number, y: number, w: number, h: number): boolean {
  return block.x < x + w && block.x + block.w > x && block.y < y + h && block.y + block.h > y;
}

/**
 * Whether two reads say the same to a chip: the same vault, board, names, selection and set of block ids.
 */
export function sameInput(one: ContextInput, other: ContextInput): boolean {
  if (one.vault?.id !== other.vault?.id || one.vault?.name !== other.vault?.name) return false;
  if (one.project?.id !== other.project?.id || one.project?.name !== other.project?.name) {
    return false;
  }
  if (one.boards.size !== other.boards.size) return false;
  for (const [id, name] of one.boards) if (other.boards.get(id) !== name) return false;
  const left = one.board;
  const right = other.board;
  if (left === null || right === null) return left === right;
  return left.id === right.id && left.name === right.name &&
    left.project?.name === right.project?.name && sameBlockIds(left.blocks, right.blocks) &&
    left.selection.length === right.selection.length &&
    left.selection.every((id, index) => id === right.selection[index]);
}

/**
 * Whether two reads hold the same block ids, in any order. A count alone said a block deleted
 * while another was added in the same beat was the same board, so a pinned chip of the deleted
 * block stayed standing (#3100). Block ids are unique, so comparing as sets is exact and a
 * duplicate cannot arise. The same array, or the same ids in the same order (the usual case),
 * is settled by a scan that allocates nothing; only a reordered read builds a set.
 */
function sameBlockIds(one: readonly ContextBlock[], other: readonly ContextBlock[]): boolean {
  if (one === other) return true;
  if (one.length !== other.length) return false;
  let inOrder = true;
  for (let index = 0; index < one.length && inOrder; index++) {
    inOrder = one[index]?.id === other[index]?.id;
  }
  if (inOrder) return true;
  const ids = new Set<string>();
  for (const block of one) ids.add(block.id);
  for (const block of other) if (!ids.has(block.id)) return false;
  return true;
}

/**
 * The context of the window, drawn again only when the selection settles or the vault, the board or
 * the boards change; `refresh` reads it now, for a press into the field.
 */
export function useContextInput(): { readonly input: ContextInput; readonly refresh: () => void } {
  const [input, setInput] = useState(readContextInput);
  const read = useCallback(() => {
    const next = readContextInput();
    setInput((before) => sameInput(before, next) ? before : next);
  }, []);
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    // Changes of the selection, the app and the boards settle together, and never mid-drag.
    const settler = createSettler(() => latest.current(), SETTLE_DELAY, {
      set: (run, milliseconds) => setTimeout(run, milliseconds),
      clear: (handle) => clearTimeout(typeof handle === "number" ? handle : undefined),
    });
    const down = () => settler.pointer(true);
    const up = () => settler.pointer(false);
    globalThis.addEventListener("pointerdown", down, true);
    globalThis.addEventListener("pointerup", up, true);
    globalThis.addEventListener("pointercancel", up, true);
    globalThis.addEventListener("blur", up);
    const stops = [
      useBoardStore.subscribe((state, before) => {
        if (state.selection !== before.selection) settler.schedule();
      }),
      // A new vault, board or boards is not a gesture to wait out: it is read at once, so the draw
      // it causes comes with the change and not a beat later, in the middle of whatever follows.
      useAppStore.subscribe((state, before) => {
        if (state.app !== before.app || state.board !== before.board) latest.current();
      }),
      subscribeChatBoards(() => latest.current()),
      // Home's project pick, Settings and the tree are not gestures either.
      subscribeWindowScreen(() => latest.current()),
    ];
    return () => {
      settler.stop();
      for (const stop of stops) stop();
      globalThis.removeEventListener("pointerdown", down, true);
      globalThis.removeEventListener("pointerup", up, true);
      globalThis.removeEventListener("pointercancel", up, true);
      globalThis.removeEventListener("blur", up);
    };
  }, []);
  return { input, refresh: read };
}
