/**
 * @module
 * What a screen reader hears of the board (#229). The canvas is drawn by Pixi and hidden from
 * assistive technology, so the board's stop holds a visually hidden mirror of the blocks around
 * the selection: each a group named by its title or first line, described by its kind, its place
 * among the blocks it shares a frame with ("3 of 8 in Planning"), who holds it, whether it is
 * collapsed, how many blocks a frame or group holds ("3 blocks") and which match of the find bar it
 * is ("Search match 2 of 5"), at most MIRROR_LIMIT at once. A kind with a block header (design specification §3) is
 * named "Kind, Title, Summary", as its header reads, and the one selected block's header buttons are
 * buttons inside its group, so the keyboard and a screen reader reach them (headerKeys.ts). A kind may give its own name and summary from the index
 * fields (`accessibleName`, `accessibleSummary`), so a pointed block whose content has not loaded
 * is named and summed up all the same (ADR-0434). The board's stop points at the selected block's mirror
 * with `aria-activedescendant`. What is mirrored is always text, never markup: control,
 * zero width and direction-override characters are taken out and each text is cut to MIRROR_TEXT letters.
 *
 * The words said when the selection changes, blocks move, the view zooms or someone joins come
 * from here too, and boardAnnouncer.ts says them.
 */
import type { SceneBlock } from "@notorious/canvas";
import { readingOrder } from "@notorious/commands";
import { lockedMessage } from "@notorious/protocol";
import { kindNoun } from "./blocks/shared/kindNoun.ts";
import { formatsFor, translate } from "./language.ts";
import type { BlockKindView } from "./blocks/shared/contract.ts";
import { viewOf } from "./blocks/registry.ts";
import { type MapFacts, type MapFactsOf, NO_MAP_FACTS } from "./mapMirror.ts";
import {
  type Connection,
  type ConnectionsOf,
  MOST_CONNECTIONS,
  NO_CONNECTIONS,
} from "./lineMirror.ts";

/**
 * Where the mirror finds a kind's own words for a block: its view's accessible name and summary.
 */
export type AccessibleWords = (
  kind: string,
) => Pick<BlockKindView, "accessibleName" | "accessibleSummary" | "accessibleChange"> | undefined;

/**
 * The most blocks mirrored at once.
 */
export const MIRROR_LIMIT = 50;

/**
 * The most letters of one entry's name: its noun, name, facts and count together (#1888).
 */
export const MIRROR_NAME = 300;

/**
 * The most letters of one mirrored text.
 */
export const MIRROR_TEXT = 200;

/**
 * One mirrored block.
 */
export interface MirrorEntry {
  readonly id: string;
  /**
   * The element's id in the page: from its place in the mirror, never from the block's id.
   */
  readonly domId: string;
  /**
   * What kind of thing it is, as `aria-roledescription`: the kind's noun, "sticky".
   */
  readonly role: string;
  readonly name: string;
  readonly description: string;
  /**
   * The header's buttons, for the one selected block whose header offers them; none otherwise.
   */
  readonly buttons: readonly MirrorButton[];
}

/**
 * One header button as the mirror offers it: its id in the pill and its words.
 */
export interface MirrorButton {
  readonly action: string;
  readonly label: string;
}

/**
 * No buttons, made once.
 */
export const NO_MIRROR_BUTTONS: readonly MirrorButton[] = Object.freeze([]);

/**
 * Where the mirror finds the header buttons of a block: none by default.
 */
export type MirrorButtons = (id: string) => readonly MirrorButton[];

/**
 * What the find bar shows now, as the mirror says it: the ids of the blocks it matched in its own
 * order, and the one match shown. None while the bar is closed.
 */
export interface MirrorFind {
  readonly matches: readonly string[];
}

/**
 * The mirror: its entries and the one the board's stop points at.
 */
export interface Mirror {
  readonly entries: readonly MirrorEntry[];
  readonly active: string | null;
}

/**
 * Whether a character is never mirrored: a control (tab and line breaks become spaces first), a
 * mark that reorders text, which could make a title read as something else, or one that draws
 * nothing (a zero width space, a word joiner, a soft hyphen, the byte order mark), which could make
 * two different names read the same. The zero width joiner and non-joiner stay: emoji sequences and
 * several scripts need them.
 */
function unsafe(code: number): boolean {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0xad || code === 0x180e ||
    code === 0x200b || code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2064) || (code >= 0x2066 && code <= 0x2069) || code === 0xfeff;
}

/**
 * `text` as it is mirrored: unsafe characters out, spaces collapsed, at most `max` letters.
 */
export function plainText(text: unknown, max = MIRROR_TEXT): string {
  if (typeof text !== "string") return "";
  const kept = [...text.slice(0, max * 4).replace(/\s+/g, " ")]
    .filter((char) => !unsafe(char.codePointAt(0) ?? 0));
  const clean = kept.join("").replace(/ +/g, " ").trim();
  const letters = [...clean];
  return letters.length <= max ? clean : `${letters.slice(0, max - 1).join("").trimEnd()}…`;
}

/**
 * A kind's role description: its noun in lower case, "item" for a kind this build does not know.
 */
export function roleOf(kind: string): string {
  return kindNoun(kind, "bare").toLowerCase();
}

/**
 * A kind's noun to start a sentence with: "Sticky", or "Item" for a kind this build does not
 * know.
 */
function nounOf(kind: string): string {
  return kindNoun(kind, "title");
}

/**
 * A block's name: its title, else its text's first line with words in it, else its kind's noun.
 */
export function blockName(block: Pick<SceneBlock, "kind" | "title" | "text">): string {
  const title = plainText(block.title);
  if (title !== "") return title;
  const line = String(block.text ?? "").split(/\r?\n/).map((each) => plainText(each))
    .find((each) => each !== "");
  return line ?? nounOf(block.kind);
}

/**
 * A block's name as its kind gives it from the index fields, else `blockName`.
 */
export function accessibleNameOf(
  block: SceneBlock,
  lookup: AccessibleWords = viewOf,
): string {
  const named = plainText(lookup(block.kind)?.accessibleName?.(block));
  return named === "" ? blockName(block) : named;
}

/**
 * A block's summary as its kind gives it from the index fields, or "" for none.
 */
export function accessibleSummaryOf(block: SceneBlock, lookup: AccessibleWords = viewOf): string {
  return plainText(lookup(block.kind)?.accessibleSummary?.(block));
}

/**
 * The blocks in the frame `parent` (null: the top of the board) in reading order.
 */
function scopeOrder(blocks: readonly SceneBlock[], parent: string | null): SceneBlock[] {
  // One pass, so a board of 10,000 builds no list of blocks it then filters and maps (#3451).
  const inScope: { id: string; block: SceneBlock; place: Place }[] = [];
  for (const block of blocks) {
    if (block.parent === parent) inScope.push({ id: block.id, block, place: placeOf(block) });
  }
  return readingOrder(inScope).map((each) => each.block);
}

/**
 * Where a block sits, for the reading order.
 */
type Place = Pick<SceneBlock, "x" | "y" | "w" | "h" | "parent" | "z">;

/**
 * Where a block sits, for the reading order.
 */
function placeOf(block: SceneBlock): Place {
  return { x: block.x, y: block.y, w: block.w, h: block.h, parent: block.parent, z: block.z };
}

/**
 * The place in `order` of each block of `wanted`: one pass over the order, so the positions of a
 * window of at most MIRROR_LIMIT blocks cost no map of the whole scope (#3451).
 */
function positionsIn(
  order: readonly SceneBlock[],
  wanted: ReadonlySet<string>,
): Map<string, number> {
  const found = new Map<string, number>();
  // The whole order is walked and a later place wins, as the map of the whole scope did: ids are unique on a
  // real board, and a repeated id (hostile data) is placed at its last place, never refused.
  for (let at = 0; at < order.length; at++) {
    const id = order[at]?.id;
    if (id !== undefined && wanted.has(id)) found.set(id, at);
  }
  return found;
}

/**
 * Where a block sits, who holds it and whether it is collapsed, in words.
 */
function describe(
  block: SceneBlock,
  at: number,
  count: number,
  frame: SceneBlock | undefined,
  more: { readonly match: number; readonly matches: number },
): string {
  const place = frame === undefined
    ? translate("mir.placeBoard", { at: at + 1, count })
    : translate("mir.placeFrame", { at: at + 1, count, name: blockName(frame) });
  const parts = [place];
  if (block.lockedBy !== null) parts.push(plainText(lockedMessage(block.lockedBy)));
  else if (block.locked) parts.push(translate("mir.locked"));
  if (block.collapsed) parts.push(translate("mir.collapsed"));
  // A block the find bar matched says which match it is, in the bar's own order. What a frame or
  // a group holds is counted in its name (`entryName`), not here.
  if (more.match > 0) {
    parts.push(translate("mir.match", { at: more.match, count: more.matches }));
  }
  return parts.join(", ");
}

/**
 * What a selected block counts, in words, for the live region to say once a count settles (#1888):
 * its kind, name and what it counts, "Note, Budget, 13 lines" or "Frame, Planning, 4 blocks". Empty for a block that
 * counts nothing. A frame's or group's blocks are counted from `blocks` for that one block only.
 */
export function countWords(
  block: SceneBlock,
  blocks: readonly SceneBlock[],
  lookup: AccessibleWords = viewOf,
): string {
  // A kind with a change of its own to say (a shape's outline) says only that.
  const change = plainText(lookup(block.kind)?.accessibleChange?.(block));
  if (change !== "") return change;
  const summary = accessibleSummaryOf(block, lookup);
  let held = 0;
  for (const other of blocks) if (other.parent === block.id) held++;
  if (summary === "" && held === 0) return "";
  // Said in the same order as the block's name: its kind, its name, then its counts.
  return entryName(block.kind, { name: accessibleNameOf(block, lookup), summary }, undefined, held);
}

/**
 * What a block counted when it was last looked at: its id and its words (`countWords`).
 */
export interface Counted {
  readonly id: string;
  readonly words: string;
}

/**
 * What to do about a selection's count after a change (#1888): the count now (null when no single
 * block is selected) and the words to say once they settle, null for nothing. Only a change to the
 * count of the same block that was looked at before is said; a first look at a block, another
 * block and no block say nothing, since the selection's own words say what is selected.
 */
export function countedChange(
  was: Counted | null,
  selected: SceneBlock | undefined,
  blocks: readonly SceneBlock[],
  lookup: AccessibleWords = viewOf,
): { readonly now: Counted | null; readonly say: string | null } {
  if (selected === undefined) return { now: null, say: null };
  const now = { id: selected.id, words: countWords(selected, blocks, lookup) };
  const changed = was?.id === selected.id && was.words !== now.words;
  return { now, say: changed && now.words !== "" ? now.words : null };
}

/**
 * The mirror for `selection`: the blocks around the last selected one in its frame's reading
 * order, then the rest of the selection, at most MIRROR_LIMIT; with nothing selected, the first
 * blocks at the top of the board.
 */
export function mirrorOf(
  blocks: readonly SceneBlock[],
  selection: readonly string[],
  lookup: AccessibleWords = viewOf,
  buttonsOf: MirrorButtons = () => NO_MIRROR_BUTTONS,
  find: MirrorFind | null = null,
  mapOf: MapFactsOf = NO_MAP_FACTS,
  connectionsOf: ConnectionsOf = NO_CONNECTIONS,
  agents: ReadonlySet<string> | null = null,
): Mirror {
  const byId = new Map<string, SceneBlock>();
  // How many blocks each frame or group holds, and where each matched block stands in the find.
  const held = new Map<string, number>();
  for (const block of blocks) {
    byId.set(block.id, block);
    if (block.parent !== null) held.set(block.parent, (held.get(block.parent) ?? 0) + 1);
  }
  const matchAt = new Map((find?.matches ?? []).map((id, index) => [id, index + 1]));
  // Each frame's reading order is worked out once.
  const orders = new Map<string | null, SceneBlock[]>();
  const orderOf = (parent: string | null) => {
    let found = orders.get(parent);
    if (found === undefined) {
      found = scopeOrder(blocks, parent);
      orders.set(parent, found);
    }
    return found;
  };
  const current = selection.findLast((id) => byId.has(id));
  const order = orderOf(current === undefined ? null : byId.get(current)?.parent ?? null);
  // A window round the current block, then what else is selected.
  const span = Math.floor(MIRROR_LIMIT / 2);
  const at = current === undefined ? 0 : order.findIndex((block) => block.id === current);
  const start = Math.max(0, Math.min(Math.max(at, 0) - Math.floor(span / 2), order.length - span));
  const chosen = new Set(order.slice(start, start + span).map((block) => block.id));
  for (const id of selection) {
    if (chosen.size >= MIRROR_LIMIT) break;
    if (byId.has(id)) chosen.add(id);
  }
  const places = placesOf(chosen, byId, orderOf);
  const entries: MirrorEntry[] = [];
  for (const id of chosen) {
    const block = byId.get(id);
    if (block === undefined) continue;
    const index = places.get(id) ?? 0;
    const frame = block.parent === null ? undefined : byId.get(block.parent);
    const place = describe(block, index, orderOf(block.parent).length, frame, {
      match: matchAt.get(id) ?? 0,
      matches: find?.matches.length ?? 0,
    });
    const words = {
      name: accessibleNameOf(block, lookup),
      summary: accessibleSummaryOf(block, lookup),
    };
    entries.push({
      id,
      domId: `board-mirror-${entries.length}`,
      role: roleOf(block.kind),
      name: entryName(block.kind, words, mapOf(id), held.get(id) ?? 0, workingAgent(block, agents)),
      description: entryDescription(place, connectionsOf(id)),
      buttons: id === current && selection.length === 1 ? buttonsOf(id) : NO_MIRROR_BUTTONS,
    });
  }
  const active = entries.find((entry) => entry.id === current)?.domId ?? null;
  return { entries, active };
}

/**
 * The place of each chosen block among the blocks it shares a frame with: each scope's order is
 * walked once for the chosen blocks in it.
 */
function placesOf(
  chosen: ReadonlySet<string>,
  byId: ReadonlyMap<string, SceneBlock>,
  orderOf: (parent: string | null) => readonly SceneBlock[],
): Map<string, number> {
  const wanted = new Map<string | null, Set<string>>();
  for (const id of chosen) {
    const parent = byId.get(id)?.parent;
    if (parent === undefined) continue;
    const group = wanted.get(parent) ?? new Set<string>();
    group.add(id);
    wanted.set(parent, group);
  }
  const places = new Map<string, number>();
  for (const [parent, ids] of wanted) {
    for (const [id, at] of positionsIn(orderOf(parent), ids)) places.set(id, at);
  }
  return places;
}

/**
 * What an entry says after its name: its place and the lines at it, "connected to: Ship (arrow),
 * Fix (arrow)" (#1830).
 */
function entryDescription(
  place: string,
  connections: readonly Connection[],
): string {
  const named = connections.slice(0, MOST_CONNECTIONS).map((one) =>
    one.arrow ? translate("mir.arrow", { name: one.name }) : one.name
  );
  const more = connections.length - named.length;
  if (more > 0) named.push(translate("mir.moreLines", { count: more }));
  const lines = named.length === 0 ? "" : translate("mir.connected", { names: named.join(", ") });
  return joined([place, lines]);
}

/**
 * An entry's name: a mind map node's own, else every kind reads the same way (#1888): its noun,
 * its name, its facts, then what it holds, "Sticky, Idea, Yellow" and "Frame, Plan, 4 blocks". A
 * name that is only the noun (an untitled group) is not said twice.
 */
function entryName(
  kind: string,
  words: { readonly name: string; readonly summary: string },
  map: MapFacts | undefined,
  held: number,
  working: string | null = null,
): string {
  if (map !== undefined) return mapName(map, words.name, working);
  const noun = nounOf(kind);
  // A summary that starts with the noun ("Table, 12 rows") does not say it twice.
  const facts = words.summary.toLowerCase().startsWith(`${noun.toLowerCase()},`)
    ? words.summary.slice(noun.length + 1).trim()
    : words.summary;
  return plainText(
    joined([
      noun,
      words.name === noun ? "" : words.name,
      facts,
      held > 0 ? translate("mir.holds", { count: held }) : "",
      working === null ? "" : translate("mir.working", { name: plainText(working, 64) }),
    ]),
    MIRROR_NAME,
  );
}

/**
 * The name of the agent at work on `block`, or null (#3206). Working means the block is locked by
 * an agent that is on the board now: the lock is the one source of truth for "an agent is on this
 * block", and presence says the agent is still there, so an agent that disconnects with its lock
 * held stops working in the sentence at once. With no `agents` set (a caller with no presence),
 * nothing is said to be at work.
 */
export function workingAgent(
  block: Pick<SceneBlock, "lockedBy">,
  agents: ReadonlySet<string> | null,
): string | null {
  const owner = block.lockedBy;
  if (owner === null || owner.kind !== "agent" || agents === null) return null;
  return agents.has(owner.name) ? owner.name : null;
}

/**
 * The blocks an agent is working on, by block id (`workingAgent`).
 */
export function workingBlocks(
  blocks: readonly SceneBlock[],
  agents: ReadonlySet<string> | null,
): Map<string, string> {
  const found = new Map<string, string>();
  for (const block of blocks) {
    const name = workingAgent(block, agents);
    if (name !== null) found.set(block.id, name);
  }
  return found;
}

/**
 * What to say when agents start or stop working on blocks (#3206): once when an agent comes to a
 * block, "Agent Ana is working on Note, Budget", and once when it goes, "Agent Ana is done with
 * Note, Budget". A block that left the board says nothing. The sentence is pure: the live region
 * paces it, and it is said for a change only, never again while the work goes on.
 */
export function workWords(
  was: ReadonlyMap<string, string>,
  now: ReadonlyMap<string, string>,
  blocks: readonly SceneBlock[],
  lookup: AccessibleWords = viewOf,
): string {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const target = (block: SceneBlock): string =>
    entryName(
      block.kind,
      {
        name: accessibleNameOf(block, lookup),
        summary: accessibleSummaryOf(block, lookup),
      },
      undefined,
      0,
    );
  const said: string[] = [];
  for (const [id, name] of now) {
    const block = byId.get(id);
    if (block === undefined || was.get(id) === name) continue;
    said.push(translate("mir.workStart", { name: plainText(name, 64), block: target(block) }));
  }
  for (const [id, name] of was) {
    const block = byId.get(id);
    if (block === undefined || now.has(id)) continue;
    said.push(translate("mir.workEnd", { name: plainText(name, 64), block: target(block) }));
  }
  return said.join(". ");
}

/**
 * A mind map node's name: "Mind map, Topic, 3 branches" for the root and "Branch, Design, level 1,
 * 2 children" for every other node (#1833).
 */
function mapName(map: MapFacts, name: string, working: string | null): string {
  const at = working === null ? "" : translate("mir.working", { name: plainText(working, 64) });
  if (map.root) {
    return joined([
      translate("mir.map"),
      name,
      translate("mir.branches", { count: map.children }),
      at,
    ]);
  }
  return joined([
    translate("mir.branch"),
    name,
    translate("mir.level", { level: map.level }),
    translate("mir.children", { count: map.children }),
    at,
  ]);
}

/**
 * The parts with words in them, joined by commas.
 */
function joined(parts: readonly string[]): string {
  return parts.filter((part) => part !== "").join(", ");
}

/**
 * What is said when the selection changes: one block's kind and name, how many, or that it was
 * cleared. Null when there is nothing new to say.
 */
export function selectionWords(
  selected: readonly Pick<SceneBlock, "kind" | "title" | "text">[],
  lines: number,
  before: number,
): string | null {
  const count = selected.length + lines;
  if (count === 0) return before > 0 ? translate("mir.cleared") : null;
  const [only] = selected;
  if (count === 1 && only !== undefined) {
    const noun = nounOf(only.kind);
    return translate("mir.one", { noun, name: blockName(only) });
  }
  if (count === 1) return translate("mir.line");
  const what = lines === 0 ? "mir.blocks" : selected.length === 0 ? "mir.lines" : "mir.items";
  return translate(what, { n: count });
}

/**
 * What is said when one line is selected: where it runs, from the name of the block at each end (a
 * free end says it is a point on the board) and its label when it has one: "Line from Review to
 * Ship, label: yes" (#1830).
 */
export function lineWords(
  line: { readonly from: unknown; readonly to: unknown; readonly label: unknown },
  blocks: (id: string) => Pick<SceneBlock, "kind" | "title" | "text"> | undefined,
): string {
  const end = (target: unknown): string => {
    const block = typeof target === "string" ? blocks(target) : undefined;
    return block === undefined ? translate("mir.lineFreeEnd") : blockName(block);
  };
  const label = typeof line.label === "string" ? plainText(line.label) : "";
  return translate(label === "" ? "mir.lineBetween" : "mir.lineLabeled", {
    from: end(line.from),
    to: end(line.to),
    label,
  });
}

/**
 * What is said when selected blocks moved or changed size, or null when none did.
 */
export function changeWords(
  before: ReadonlyMap<string, Pick<SceneBlock, "x" | "y" | "w" | "h">>,
  after: readonly SceneBlock[],
): string | null {
  let moved = 0;
  let resized = 0;
  for (const block of after) {
    const was = before.get(block.id);
    if (was === undefined) continue;
    if (was.w !== block.w || was.h !== block.h) resized++;
    else if (was.x !== block.x || was.y !== block.y) moved++;
  }
  if (resized > 0) {
    return resized === 1 ? translate("mir.resized") : translate("mir.resizedMany", { n: resized });
  }
  if (moved > 0) {
    return moved === 1 ? translate("mir.moved") : translate("mir.movedMany", { n: moved });
  }
  return null;
}

/**
 * What is said when the zoom settles.
 */
export function zoomWords(zoom: number): string | null {
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  return translate("mir.zoom", { percent: formatsFor().percent(Math.round(zoom * 100) / 100) });
}

/**
 * A joining or leaving person's name, cleaned, or the word for someone with none.
 */
function peerName(name: string): string {
  return plainText(name, 64) || translate("act.someone");
}

/**
 * What is said when people join or leave: each name that came or went, by session.
 */
export function peerWords(
  before: readonly { readonly session: string; readonly name: string }[],
  after: readonly { readonly session: string; readonly name: string }[],
): string[] {
  const was = new Set(before.map((peer) => peer.session));
  const now = new Set(after.map((peer) => peer.session));
  const joined = after.filter((peer) => !was.has(peer.session));
  const left = before.filter((peer) => !now.has(peer.session));
  return [
    ...joined.map((peer) => translate("mir.joined", { name: peerName(peer.name) })),
    ...left.map((peer) => translate("mir.left", { name: peerName(peer.name) })),
  ];
}
