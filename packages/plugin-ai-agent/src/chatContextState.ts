/**
 * @module
 * What the person chose about the chat's context (agent chat step 5, section 8.3): whether the
 * selection is followed, which live chips they removed, and the pinned items. Every change is a
 * pure function that answers the next state or a refusal by name, so the commands, the keys and
 * the pointer take one path and a refusal reads the same to a person and an agent. The state holds
 * ids and counts only, never block text, and is kept in memory for the window like the chat's shape
 * (ADR-0535).
 */
import { MAX_ASK_CONTEXT } from "@notorious/commands";
import {
  type ChipKind,
  cleanIds,
  type ContextBoard,
  type ContextInput,
  FRAME_CHIPS,
  frameOf,
  isContainer,
  type KindCount,
  openProject,
  snapshotKinds,
} from "./chatContext.ts";

/**
 * The most pinned items one chat holds (section 8.3).
 */
export const MAX_PINNED = 8;

/**
 * The ids a chip is addressed by: a live chip by its kind, a pinned one by `pin-N`. Nothing else
 * matches, so a prototype name or a look-alike id is refused before any lookup.
 */
export const CHIP_ID_PATTERN = /^(selection|frame|board|project|vault|view|pin-[0-9]{1,6})$/;

/**
 * A live chip that can be taken out of the row.
 */
export type LiveChip = "frame" | "board" | "project" | "vault";

/**
 * One pinned item: what the chip held when it was pinned, so it stays as it was.
 */
export interface PinnedItem {
  readonly id: string;
  readonly kind: ChipKind;
  readonly vault: string;
  readonly board: string | null;
  /**
   * The name of the board, project or vault when it was pinned.
   */
  readonly name: string;
  readonly ids: readonly string[];
  /**
   * How many blocks the chip held when pinned; more than `ids` when the cap cut it.
   */
  readonly total: number;
  readonly kinds: readonly KindCount[];
}

/**
 * What the person chose.
 */
export interface ContextState {
  readonly follow: boolean;
  readonly hidden: readonly LiveChip[];
  readonly pinned: readonly PinnedItem[];
  /**
   * The number the next pinned item takes, so ids are never reused in a chat.
   */
  readonly next: number;
}

/**
 * A request the state refuses, and why, by name.
 */
export type ContextRefusal =
  | "pinLimit"
  | "noSuchChip"
  | "noBoard"
  | "noVault"
  | "notOnBoard"
  | "nothingToPin"
  | "needsOneBlock"
  | "notAFrame"
  | "noSuchBoard"
  | "notPinnable";

/**
 * The result of a change: the next state, or the refusal.
 */
export type ContextChange =
  | { readonly ok: true; readonly state: ContextState; readonly said: ChangeSaid }
  | { readonly ok: false; readonly refusal: ContextRefusal };

/**
 * What a change did, for the live region: which chip and how.
 */
export interface ChangeSaid {
  readonly kind: "removed" | "pinned" | "unpinned" | "added" | "followed" | "unfollowed";
  readonly chip: string;
}

/**
 * The state of a chat that has just started: following the selection, nothing pinned.
 */
export const INITIAL_CONTEXT: ContextState = Object.freeze({
  follow: true,
  hidden: Object.freeze([]),
  pinned: Object.freeze([]),
  next: 1,
});

const refuse = (refusal: ContextRefusal): ContextChange => ({ ok: false, refusal });

/**
 * A change that succeeded.
 */
function change(state: ContextState, said: ChangeSaid): ContextChange {
  return { ok: true, state, said };
}

/**
 * The ids of the chips that are a frame, and of the live chips a person can take out of the row.
 */
const FRAME_IDS: ReadonlySet<string> = new Set(["frame"]);
const LIVE_CHIPS: ReadonlySet<string> = new Set(["frame", "board", "project", "vault"]);

/**
 * Whether `id` names a live chip that can be hidden.
 */
function isLiveChip(id: string): id is LiveChip {
  return LIVE_CHIPS.has(id);
}

/**
 * Whether `id` is an id a chip can have.
 */
export function isChipId(id: unknown): id is string {
  return typeof id === "string" && CHIP_ID_PATTERN.test(id);
}

/**
 * Turns following the selection on or off.
 */
export function setFollow(state: ContextState, on: boolean): ContextChange {
  return change({ ...state, follow: on }, {
    kind: on ? "followed" : "unfollowed",
    chip: "selection",
  });
}

/**
 * Takes a chip out of the row. A live selection turns following off; a live frame, board, project
 * or vault is hidden; a pinned item goes. A chip that is not there is refused by name.
 */
export function removeChip(state: ContextState, id: string): ContextChange {
  if (!isChipId(id)) return refuse("noSuchChip");
  if (id === "selection") return setFollowOff(state);
  if (isLiveChip(id)) {
    if (state.hidden.includes(id)) return refuse("noSuchChip");
    return change({ ...state, hidden: [...state.hidden, id] }, { kind: "removed", chip: id });
  }
  if (!state.pinned.some((item) => item.id === id)) return refuse("noSuchChip");
  const pinned = state.pinned.filter((item) => item.id !== id);
  return change({ ...state, pinned }, { kind: "removed", chip: id });
}

/**
 * Following off, as removing the live selection chip does.
 */
function setFollowOff(state: ContextState): ContextChange {
  if (!state.follow) return refuse("noSuchChip");
  return change({ ...state, follow: false }, { kind: "removed", chip: "selection" });
}

/**
 * Adds a pinned item, or refuses past the limit.
 */
function withPinned(
  state: ContextState,
  make: (id: string) => PinnedItem,
  said: ChangeSaid["kind"],
): ContextChange {
  if (state.pinned.length >= MAX_PINNED) return refuse("pinLimit");
  const item = make(`pin-${state.next}`);
  return change(
    { ...state, pinned: [...state.pinned, item], next: state.next + 1 },
    { kind: said, chip: item.id },
  );
}

/**
 * What a pinned item of ids is made of.
 */
function idsItem(
  id: string,
  kind: ChipKind,
  input: ContextInput,
  board: ContextBoard,
  wanted: readonly string[],
  known: ReadonlySet<string>,
): PinnedItem {
  const clean = cleanIds(wanted);
  return {
    id,
    kind,
    vault: input.vault?.id ?? "",
    board: board.id,
    name: board.name,
    ids: clean.ids,
    total: clean.ids.length + clean.dropped,
    kinds: snapshotKinds(clean.ids, board.blocks, known),
  };
}

/**
 * Pins a live chip as it is now. The selection and the frame keep their ids and kinds; the board,
 * project and vault keep their names. Pinning something already pinned does nothing and says so.
 */
export function pinLive(
  state: ContextState,
  id: string,
  input: ContextInput,
  known: ReadonlySet<string>,
): ContextChange {
  // Each live chip pins what it holds now; the selection and the frame keep ids, the rest names.
  if (!isChipId(id) || id === "view" || id.startsWith("pin-")) return refuse("noSuchChip");
  const { board, vault } = input;
  if (vault === null) return refuse("noVault");
  if (id === "vault") {
    return withPinned(
      state,
      (own) => namedItem(own, "vault", vault.id, null, vault.name),
      "pinned",
    );
  }
  if (id === "project") {
    const project = openProject(input);
    if (project === null) return refuse("nothingToPin");
    return withPinned(
      state,
      (own) => namedItem(own, "project", vault.id, board?.id ?? null, project.name),
      "pinned",
    );
  }
  if (board === null) return refuse("noBoard");
  if (id === "board") {
    return withPinned(
      state,
      (own) => namedItem(own, "board", vault.id, board.id, board.name),
      "pinned",
    );
  }
  const framed = FRAME_IDS.has(id);
  const selected = framed ? frameIds(board) : board.selection;
  if (selected.length === 0) return refuse("nothingToPin");
  return withPinned(
    state,
    (own) => idsItem(own, framed ? "frame" : "selection", input, board, selected, known),
    "pinned",
  );
}

/**
 * The ids a frame chip holds now: the frame and nothing else, which the pin keeps by id.
 */
function frameIds(board: ContextBoard): readonly string[] {
  const frame = frameOf(board, board.selection);
  return frame === null ? [] : [frame.id];
}

/**
 * A pinned item that holds a name and no blocks.
 */
function namedItem(
  id: string,
  kind: ChipKind,
  vault: string,
  board: string | null,
  name: string,
): PinnedItem {
  return { id, kind, vault, board, name, ids: [], total: 0, kinds: [] };
}

/**
 * Takes the pin off an item. The live chip comes back: a pinned selection turns following on.
 */
export function unpin(state: ContextState, id: string): ContextChange {
  const item = isChipId(id) ? state.pinned.find((each) => each.id === id) : undefined;
  if (item === undefined) return refuse("noSuchChip");
  const pinned = state.pinned.filter((each) => each.id !== id);
  const follow = item.kind === "selection" ? true : state.follow;
  return change({ ...state, pinned, follow }, { kind: "unpinned", chip: id });
}

/**
 * What `app.chat.context.add` asks for.
 */
export interface AddRequest {
  readonly kind: "selection" | "frame" | "block" | "view" | "board" | "project" | "vault";
  readonly ids?: readonly string[];
  readonly board?: string;
}

/**
 * Adds context the person (or an agent) asked for, always pinned. Ids must be blocks on the board
 * on screen: an id from elsewhere is refused by name, so a chip never names a block it cannot hold.
 */
export function addContext(
  state: ContextState,
  request: AddRequest,
  input: ContextInput,
  inView: readonly string[],
  known: ReadonlySet<string>,
): ContextChange {
  const { board, vault } = input;
  if (vault === null) return refuse("noVault");
  if (request.kind === "vault" || request.kind === "project") {
    return restoreLive(state, request.kind, input);
  }
  if (request.kind === "board") return addBoard(state, request.board, input);
  if (board === null) return refuse("noBoard");
  const present = new Set(board.blocks.map((block) => block.id));
  const wanted = request.kind === "view"
    ? inView.slice(0, MAX_ASK_CONTEXT)
    : request.ids ?? (request.kind === "selection" ? board.selection : []);
  const clean = cleanIds(wanted);
  if (clean.ids.length === 0) return refuse("nothingToPin");
  if (!clean.ids.every((id) => present.has(id))) return refuse("notOnBoard");
  const refusal = kindRefusal(request.kind, clean.ids, board);
  if (refusal !== null) return refuse(refusal);
  const total = request.kind === "view" ? inView.length : clean.ids.length + clean.dropped;
  return withPinned(
    state,
    (own) => ({ ...idsItem(own, request.kind, input, board, clean.ids, known), total }),
    "added",
  );
}

/**
 * Why `ids` cannot be a chip of `kind`, or null: a block chip is one block, a frame chip a frame.
 */
function kindRefusal(
  kind: AddRequest["kind"],
  ids: readonly string[],
  board: ContextBoard,
): ContextRefusal | null {
  if (kind === "block" && ids.length !== 1) return "needsOneBlock";
  if (!FRAME_CHIPS.has(kind)) return null;
  const frame = board.blocks.find((block) => block.id === ids[0]);
  return ids.length === 1 && frame !== undefined && isContainer(frame) ? null : "notAFrame";
}

/**
 * Brings back a removed live project or vault chip.
 */
function restoreLive(
  state: ContextState,
  kind: "project" | "vault",
  input: ContextInput,
): ContextChange {
  if (kind === "project" && openProject(input) === null) return refuse("nothingToPin");
  if (!state.hidden.includes(kind)) return refuse("nothingToPin");
  const hidden = state.hidden.filter((each) => each !== kind);
  return change({ ...state, hidden }, { kind: "added", chip: kind });
}

/**
 * Adds a board: the one on screen when none is named (bringing back a removed chip), or another
 * board of the vault, pinned.
 */
function addBoard(
  state: ContextState,
  named: string | undefined,
  input: ContextInput,
): ContextChange {
  const { board, vault } = input;
  if (vault === null) return refuse("noVault");
  if (named === undefined || named === board?.id) {
    if (board === null) return refuse("noBoard");
    if (!state.hidden.includes("board")) return refuse("nothingToPin");
    const hidden = state.hidden.filter((each) => each !== "board");
    return change({ ...state, hidden }, { kind: "added", chip: "board" });
  }
  const name = input.boards.get(named);
  if (name === undefined) return refuse("noSuchBoard");
  return withPinned(state, (own) => namedItem(own, "board", vault.id, named, name), "added");
}
