/**
 * @module
 * What the agent can see (agent chat step 5, docs/features/agent-chat.md section 8): the chips the
 * composer shows and the one context object `app.chat.send` will send, both made from the same
 * pass so that no chip names more blocks than are sent and the See popover lists exactly what goes.
 *
 * `deriveContext` is pure. It reads what the window knows (the vault, the board on screen with its
 * blocks and selection, the vault's boards) and the person's choices (`ContextState`: whether the
 * selection is followed, which live chips were removed, the pinned items) and answers the chips,
 * in order, and the send context. The page sends ids, never block text (section 8.5). Ids that
 * come from outside (a command, a restored chat) are read through the id pattern and dropped by
 * name: prototype names, look-alike characters and oversize lists never reach a chip.
 *
 * ```mermaid
 * flowchart LR
 *   WINDOW["Vault, board, selection, boards"] --> DERIVE["deriveContext"]
 *   CHOICES["ContextState: follow, hidden, pinned"] --> DERIVE
 *   DERIVE --> CHIPS["Chips, in order, with labels as data"]
 *   DERIVE --> SEND["ChatSendContext: ids, scope, other boards"]
 *   CHIPS --> ROW["Chip row, placeholder"]
 *   SEND --> SEE["See popover, app.chat.send"]
 * ```
 */
import { MAX_ASK_CONTEXT } from "@notorious/commands";
import { blockDefinition } from "@notorious/model/blocks";
import { ITEM_ID_PATTERN } from "@notorious/protocol";
import type { ContextState, PinnedItem } from "./chatContextState.ts";

/**
 * A kind of chip.
 */
export type ChipKind = "selection" | "frame" | "board" | "project" | "vault" | "block" | "view";

/**
 * The chips that hold blocks by id, and the chips that are a frame, as sets so no chip kind is
 * compared by name (a chip's "frame" is not a block kind's decision).
 */
export const ID_CHIPS: ReadonlySet<ChipKind> = new Set<ChipKind>([
  "selection",
  "frame",
  "block",
  "view",
]);

/**
 * The chips of a frame.
 */
export const FRAME_CHIPS: ReadonlySet<ChipKind> = new Set<ChipKind>(["frame"]);

/**
 * A block as the context reads it: its place and its kind, no text.
 */
export interface ContextBlock {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The board on screen as the context reads it.
 */
export interface ContextBoard {
  readonly id: string;
  readonly name: string;
  readonly blocks: readonly ContextBlock[];
  readonly selection: readonly string[];
  /**
   * The project the board sits in, or null for a board at the vault's top.
   */
  readonly project: { readonly id: string; readonly name: string } | null;
}

/**
 * What the window knows now, which the chips are made from.
 */
export interface ContextInput {
  readonly vault: { readonly id: string; readonly name: string } | null;
  readonly board: ContextBoard | null;
  /**
   * The vault's boards by id, to name a pinned board and to tell that one is gone.
   */
  readonly boards: ReadonlyMap<string, string>;
  /**
   * The project Home selects while no board is on screen (a project's home; null for the vault's
   * own, and for Settings, which is never sent as context). Left out on a board, whose own
   * project is the one asked about.
   */
  readonly project?: { readonly id: string; readonly name: string } | null;
}

/**
 * The project the window is about: the board's, or the one Home selects, or null.
 */
export function openProject(
  input: Pick<ContextInput, "board" | "project">,
): { readonly id: string; readonly name: string } | null {
  return input.board === null ? input.project ?? null : input.board.project;
}

/**
 * How many blocks of one kind.
 */
export type KindCount = readonly [kind: string, count: number];

/**
 * What a chip says, as data; `chipLabel` turns it into words in the language shown.
 */
export type ChipLabel =
  | { readonly tag: "kinds"; readonly kinds: readonly KindCount[]; readonly board?: string }
  | { readonly tag: "capped"; readonly sent: number; readonly total: number }
  | {
    readonly tag: "someRemoved";
    readonly kinds: readonly KindCount[];
    readonly count: number;
  }
  | { readonly tag: "allRemoved" }
  | { readonly tag: "removedBoard" }
  | { readonly tag: "otherVault" }
  | { readonly tag: "name"; readonly name: string }
  | { readonly tag: "boardCount"; readonly name: string; readonly count: number }
  | { readonly tag: "view"; readonly count: number };

/**
 * One chip of the composer.
 */
export interface ContextChipData {
  /**
   * `selection`, `frame`, `board`, `project` or `vault` for a live chip; `pin-N` for a pinned one.
   */
  readonly id: string;
  readonly kind: ChipKind;
  readonly label: ChipLabel;
  readonly live: boolean;
  readonly pinned: boolean;
  /**
   * Whether the chip sends nothing and says why (removed blocks, a removed board, another vault).
   */
  readonly warning: boolean;
  /**
   * How many of the chip's blocks go with the message, and how many it holds.
   */
  readonly sent: number;
  readonly total: number;
  /**
   * The kinds of the blocks that go with the message, for the See popover; none for a chip that
   * holds a name and no blocks.
   */
  readonly kinds: readonly KindCount[];
}

/**
 * Blocks of other boards a message asks to read, by board.
 */
export interface OtherBoardContext {
  readonly board: string;
  readonly ids: readonly string[];
}

/**
 * What `app.chat.send` sends of the context (section 8.5): ids, never text.
 */
export interface ChatSendContext {
  /**
   * The board that sets the run's scope, or null when no board is part of the message.
   */
  readonly board: string | null;
  readonly ids: readonly string[];
  /**
   * How many selected blocks were left out for the cap; the agent is told.
   */
  readonly omitted: number;
  readonly frame: string | null;
  readonly project: { readonly id: string; readonly name: string } | null;
  readonly vault: { readonly id: string; readonly name: string } | null;
  readonly others: readonly OtherBoardContext[];
}

/**
 * The chips and the context they stand for.
 */
export interface DerivedContext {
  readonly chips: readonly ContextChipData[];
  readonly send: ChatSendContext;
}

/**
 * The most chips drawn before "+N" (section 8.1).
 */
export const MAX_VISIBLE_CHIPS = 3;

/**
 * The most frames' worth of selection checked for the frame chip: a selection of more blocks has no
 * frame chip, which keeps settling fast and never claims a frame holds a selection it was not
 * checked against.
 */
export const MAX_FRAME_CHECK = MAX_ASK_CONTEXT;

/**
 * Whether `id` is an id the board could have given: letters, digits, `_` and `-`, 1 to 64, and no
 * name a plain object inherits.
 */
export function isBlockId(id: unknown): id is string {
  return typeof id === "string" && ITEM_ID_PATTERN.test(id) && !(id in Object.prototype);
}

/**
 * `ids` as a clean list: each valid id once, in order, at most `limit` of them. `dropped` is how
 * many were dropped, for any reason, and `distinct` how many different values `ids` held, invalid
 * ones included (it is the size of a set of the raw values, as the chip's total always was),
 * counted in the same pass so a caller that needs it builds no second set. Once `limit` ids are
 * kept the rest are counted but never checked against the pattern, which is what holds the
 * `chat.context.settle` budget at 10,000 selected blocks.
 */
export function cleanIds(
  ids: readonly unknown[],
  limit: number = MAX_ASK_CONTEXT,
): { readonly ids: readonly string[]; readonly dropped: number; readonly distinct: number } {
  const seen = new Set<unknown>();
  const kept: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (kept.length < limit && isBlockId(id)) kept.push(id);
  }
  return { ids: kept, dropped: ids.length - kept.length, distinct: seen.size };
}

/**
 * The kinds of `ids` on `blocks`, most first. A kind this build does not know counts as a block.
 */
export function kindCounts(
  ids: ReadonlySet<string>,
  blocks: readonly ContextBlock[],
  known: ReadonlySet<string>,
): readonly KindCount[] {
  const counts = new Map<string, number>();
  for (const block of blocks) {
    if (!ids.has(block.id)) continue;
    const kind = known.has(block.kind) ? block.kind : "block";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].sort((one, other) => other[1] - one[1] || (one[0] < other[0] ? -1 : 1));
}

/**
 * The kind counts as a snapshot a pin keeps, so a chip on another board can still say what it holds.
 */
export function snapshotKinds(
  ids: readonly string[],
  blocks: readonly ContextBlock[],
  known: ReadonlySet<string>,
): readonly KindCount[] {
  return kindCounts(new Set(ids), blocks, known);
}

/**
 * Whether a block is one that holds others: the kind's own definition says so, so no kind's name
 * is read here (docs/architecture/block-modules.md).
 */
export function isContainer(block: ContextBlock): boolean {
  return blockDefinition(block.kind)?.canContain === true;
}

/**
 * Whether `inner` lies wholly inside `outer`.
 */
function inside(inner: ContextBlock, outer: ContextBlock): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h;
}

/**
 * The one frame that is the selection (a single selected frame) or holds the whole of it, or null
 * when there is none, more than one, or the selection is too large to have been checked.
 */
export function frameOf(
  board: ContextBoard,
  selected: readonly string[],
): ContextBlock | null {
  if (selected.length === 0 || selected.length > MAX_FRAME_CHECK) return null;
  const chosen = new Set(selected);
  const held = board.blocks.filter((block) => chosen.has(block.id));
  const frames = held.filter(isContainer);
  if (frames.length === 1 && held.length === 1) return frames[0] ?? null;
  if (frames.length > 0) return null;
  const around = board.blocks.filter((block) =>
    isContainer(block) && held.every((each) => inside(each, block))
  );
  return around.length === 1 ? around[0] ?? null : null;
}

/**
 * The ids of the blocks wholly inside `frame`, in the board's order, at most `limit`.
 */
export function childrenOf(
  board: ContextBoard,
  frame: ContextBlock,
  limit: number = MAX_ASK_CONTEXT,
): readonly string[] {
  const ids: string[] = [];
  for (const block of board.blocks) {
    if (block.id !== frame.id && inside(block, frame)) {
      ids.push(block.id);
      if (ids.length >= limit) break;
    }
  }
  return ids;
}

/**
 * A running count of the ids that go with the message: the budget the chips share.
 */
class Allocation {
  readonly ids: string[] = [];
  readonly #held = new Set<string>();
  omitted = 0;

  /**
   * Takes as many of `wanted` as the budget allows; answers how many of them now go with the
   * message, counting those an earlier chip already sent.
   */
  take(wanted: readonly string[]): number {
    let sent = 0;
    for (const id of wanted) {
      if (this.#held.has(id)) {
        sent += 1;
      } else if (this.ids.length < MAX_ASK_CONTEXT) {
        this.#held.add(id);
        this.ids.push(id);
        sent += 1;
      }
    }
    return sent;
  }
}

/**
 * The state of one chip before the label, which the caller finishes.
 */
type Draft = Omit<ContextChipData, "label"> & { readonly label: ChipLabel };

/**
 * The label of an id chip: the kinds when all went, "N of M blocks" when some were left out.
 */
function idsLabel(
  kinds: readonly KindCount[],
  sent: number,
  total: number,
  board?: string,
): ChipLabel {
  if (sent < total) return { tag: "capped", sent, total };
  return board === undefined ? { tag: "kinds", kinds } : { tag: "kinds", kinds, board };
}

/**
 * Everything a derivation reads, gathered once.
 */
interface Pass {
  readonly input: ContextInput;
  readonly state: ContextState;
  readonly known: ReadonlySet<string>;
  readonly allocation: Allocation;
  readonly others: Map<string, string[]>;
}

/**
 * The live selection chip, or null while nothing is followed or selected.
 */
function selectionChip(pass: Pass): Draft | null {
  const { board } = pass.input;
  if (board === null || !pass.state.follow || board.selection.length === 0) return null;
  const pinnedSame = pass.state.pinned.some((item) =>
    item.kind === "selection" && item.board === board.id &&
    item.ids.length === board.selection.length &&
    item.ids.every((id, index) => id === board.selection[index])
  );
  if (pinnedSame) return null;
  const { ids, distinct: total } = cleanIds(board.selection);
  const sent = pass.allocation.take(ids);
  const kinds = kindCounts(new Set(ids.slice(0, sent)), board.blocks, pass.known);
  return {
    id: "selection",
    kinds,
    kind: "selection",
    label: idsLabel(kinds, sent, total),
    live: true,
    pinned: false,
    warning: false,
    sent,
    total,
  };
}

/**
 * The live frame chip, or null.
 */
function frameChip(pass: Pass): { readonly chip: Draft; readonly frame: string } | null {
  const { board } = pass.input;
  // A frame chip needs a board, following, and a frame that is the selection or holds all of it.
  if (board === null || !pass.state.follow || pass.state.hidden.includes("frame")) return null;
  const frame = frameOf(board, board.selection);
  if (frame === null) return null;
  const children = childrenOf(board, frame);
  const sent = pass.allocation.take([frame.id, ...children]);
  const total = children.length + 1;
  const label: ChipLabel = sent < total
    ? { tag: "capped", sent, total }
    : { tag: "kinds", kinds: [["frame", 1]] };
  return {
    frame: frame.id,
    chip: {
      id: "frame",
      kind: "frame",
      kinds: [["frame", 1]],
      label,
      live: true,
      pinned: false,
      warning: false,
      sent,
      total,
    },
  };
}

/**
 * The chip of a pinned item that is not on this vault's open board, or a plain one that needs no
 * blocks: another vault, a removed board, a pinned board, project or vault.
 */
function pinnedElsewhere(pass: Pass, item: PinnedItem): Draft {
  const none: readonly KindCount[] = [];
  const base = {
    id: item.id,
    kind: item.kind,
    live: false,
    pinned: true,
    sent: 0,
    total: 0,
    kinds: none,
  };
  const vault = pass.input.vault;
  if (vault === null || item.vault !== vault.id) {
    return { ...base, label: { tag: "otherVault" }, warning: true };
  }
  if (item.kind === "project" || item.kind === "vault") {
    return { ...base, label: { tag: "name", name: item.name }, warning: false };
  }
  const name = item.board === null ? undefined : pass.input.boards.get(item.board);
  if (name === undefined) return { ...base, label: { tag: "removedBoard" }, warning: true };
  if (item.kind === "board") {
    // A pinned board other than this one is asked for, never changed without an approval.
    if (item.board !== null) pass.others.set(item.board, pass.others.get(item.board) ?? []);
    return { ...base, label: { tag: "name", name }, warning: false };
  }
  const sent = item.ids.length;
  const total = Math.max(item.total, sent);
  if (item.board !== null) pass.others.set(item.board, [...item.ids]);
  const label = idsLabel(item.kinds, sent, total, name);
  return { ...base, label, warning: false, sent, total, kinds: item.kinds };
}

/**
 * The chip of a pinned item that sits on the board on screen: its blocks are checked against the
 * board now, so one deleted by someone reads as removed and sends nothing of itself.
 */
function pinnedHere(pass: Pass, item: PinnedItem, board: ContextBoard): Draft {
  const none: readonly KindCount[] = [];
  const base = { id: item.id, kind: item.kind, live: false, pinned: true, kinds: none };
  // Which of the pinned blocks the board still holds.
  const present = new Set(board.blocks.map((block) => block.id));
  const alive = item.ids.filter((id) => present.has(id));
  const removed = item.ids.length - alive.length;
  if (alive.length === 0) {
    return { ...base, label: { tag: "allRemoved" }, warning: true, sent: 0, total: item.total };
  }
  const sent = pass.allocation.take(alive);
  const kinds = kindCounts(new Set(alive), board.blocks, pass.known);
  const total = alive.length + Math.max(0, item.total - item.ids.length);
  const label: ChipLabel = removed > 0
    ? { tag: "someRemoved", kinds, count: removed }
    : idsLabel(kinds, sent, total);
  return { ...base, label, warning: false, sent, total, kinds };
}

/**
 * The chip of one pinned item, in the place the window is in now.
 */
function pinnedChip(pass: Pass, item: PinnedItem): Draft {
  const board = pass.input.board;
  const vault = pass.input.vault;
  // A pin of blocks is checked against the board when it is the one on screen, in this vault.
  const idKind = ID_CHIPS.has(item.kind);
  if (idKind && board !== null && item.board === board.id && vault?.id === item.vault) {
    return pinnedHere(pass, item, board);
  }
  if (
    item.kind === "board" && board !== null && item.board === board.id && vault?.id === item.vault
  ) {
    return {
      id: item.id,
      kind: "board",
      label: { tag: "name", name: board.name },
      live: false,
      pinned: true,
      warning: false,
      sent: 0,
      total: 0,
      kinds: [],
    };
  }
  return pinnedElsewhere(pass, item);
}

/**
 * The live board, project and vault chips.
 */
function plainChips(pass: Pass): Draft[] {
  const { board, vault } = pass.input;
  const project = openProject(pass.input);
  // Each is live until the person removes it; they hold names and send no blocks of their own.
  const hidden = pass.state.hidden;
  const chips: Draft[] = [];
  const plain = (id: ChipKind, label: ChipLabel): Draft => ({
    id,
    kind: id,
    label,
    live: true,
    pinned: false,
    warning: false,
    sent: 0,
    total: 0,
    kinds: [],
  });
  if (board !== null && !hidden.includes("board")) {
    const quiet = board.selection.length === 0 || !pass.state.follow;
    chips.push(
      plain(
        "board",
        quiet
          ? { tag: "boardCount", name: board.name, count: board.blocks.length }
          : { tag: "name", name: board.name },
      ),
    );
  }
  if (project !== null && !hidden.includes("project")) {
    chips.push(plain("project", { tag: "name", name: project.name }));
  }
  if (vault !== null && !hidden.includes("vault")) {
    chips.push(plain("vault", { tag: "name", name: vault.name }));
  }
  return chips;
}

/**
 * The chips for `input` under `state`, and the context they send.
 */
export function deriveContext(
  input: ContextInput,
  state: ContextState,
  known: ReadonlySet<string>,
): DerivedContext {
  // One pass: the selection takes its ids first, then the frame, the pins in order, the plain chips.
  const pass: Pass = {
    input,
    state,
    known,
    allocation: new Allocation(),
    others: new Map<string, string[]>(),
  };
  const drafts: Draft[] = [];
  const selection = selectionChip(pass);
  if (selection !== null) drafts.push(selection);
  const framed = frameChip(pass);
  if (framed !== null) drafts.push(framed.chip);
  for (const item of state.pinned) drafts.push(pinnedChip(pass, item));
  const plain = plainChips(pass);
  drafts.push(...plain);
  const chips: ContextChipData[] = inRowOrder(drafts);
  return { chips, send: sendOf(pass, chips, framed?.frame ?? null) };
}

/**
 * The chips in the order the row shows them: the selection and the frame first (a pinned one before
 * a live one, so pinning a chip leaves it where it was), then the other pinned items in the order
 * they were pinned, then the live board, project and vault. Three show, so a pinned item and the
 * selection are never folded before the board, project and vault (section 8.1).
 */
function inRowOrder(drafts: readonly Draft[]): Draft[] {
  const rank = (chip: Draft): number => {
    if (chip.kind === "selection") return chip.pinned ? 0 : 1;
    if (FRAME_CHIPS.has(chip.kind)) return chip.pinned ? 2 : 3;
    return chip.pinned ? 4 : 5;
  };
  // A stable sort keeps the pins in the order they were made.
  return drafts
    .map((chip, index) => ({ chip, index }))
    .sort((one, other) => rank(one.chip) - rank(other.chip) || one.index - other.index)
    .map((each) => each.chip);
}

/**
 * The send context the chips stand for. The board is part of it when its chip is, or when a chip
 * sends blocks of it; a removed chip takes its piece out.
 */
function sendOf(
  pass: Pass,
  chips: readonly ContextChipData[],
  frame: string | null,
): ChatSendContext {
  const { board, vault } = pass.input;
  const has = (kind: ChipKind) => chips.some((chip) => chip.kind === kind && !chip.warning);
  const onBoard = board !== null && (has("board") || pass.allocation.ids.length > 0);
  const project = has("project") ? openProject(pass.input) : null;
  const omitted = chips.reduce(
    (sum, chip) => chip.kind === "selection" ? sum + (chip.total - chip.sent) : sum,
    0,
  );
  return {
    board: onBoard ? board.id : null,
    ids: Object.freeze([...pass.allocation.ids]),
    omitted: Math.max(0, omitted),
    frame,
    project,
    vault: has("vault") ? vault : null,
    others: Object.freeze(
      [...pass.others].map(([id, ids]) => ({ board: id, ids: Object.freeze(ids) })),
    ),
  };
}
