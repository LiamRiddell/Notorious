/**
 * @module
 * A replay index: a board's whole history as plain data, built once from the changes a
 * `BoardHistoryReader` reports and then asked about any point (ADR-0040). It keeps the
 * timeline (when, who, why and how many blocks each change touched), a track per block, per
 * block text (replayTracks.ts) and its format (formatTrack.ts) and per connector, and which
 * changes touched what, so the difference between two points is found from the changes between
 * them.
 *
 * ```mermaid
 * flowchart LR
 *   READER["BoardHistoryReader<br/>one change at a time"] -->|"add"| INDEX["ReplayIndex"]
 *   INDEX --> TIMELINE["Timeline entries"]
 *   INDEX --> TRACKS["Tracks per block, text,<br/>format and connector"]
 *   INDEX --> TOUCHED["What each change touched"]
 *   TRACKS & TOUCHED --> ANSWER["A block, a connector<br/>or a difference at any point"]
 * ```
 */
import {
  cutWhole,
  type HistoryBlock,
  type HistoryChange,
  type HistoryConnector,
  holdsBlocks,
  MAX_TEXT,
  peerTag,
} from "@notorious/model";
import type { TextFormat } from "@notorious/model/blocks";
import type {
  AuthorFilter,
  BlockView,
  ChangeCounts,
  ConnectorTarget,
  ConnectorView,
  Layer,
  Playhead,
  Tag,
  TimelineEntry,
} from "@notorious/protocol";
import { countItem, noCounts } from "./changeCounts.ts";
import { type CommitAuthorship, readCommitGroup, readCommitMessage } from "./commitMessage.ts";
import { FormatTrack, PLAIN } from "./formatTrack.ts";
import { lastAtOrBefore, TextTrack, ValueTrack } from "./replayTracks.ts";

/**
 * How far a recorded change time can be from when the change was made: Loro records it to the
 * nearest second.
 */
export const TIME_ROUNDING_MS = 500;

/**
 * One change as the index keeps it.
 */
interface Point extends CommitAuthorship {
  /**
   * The tag of the replica whose peer made the change, as ten hex digits, or null for a peer that
   * carries none (ADR-0404 §4): the core names the device it stands for.
   */
  readonly writer: string | null;
  readonly time: number;
  /**
   * The group the change names when it is one half of a command over several documents, else null.
   */
  readonly group: string | null;
  readonly blocks: readonly string[];
  readonly connectors: readonly string[];
  readonly tags: readonly string[];
  readonly layers: readonly string[];
  /**
   * How many blocks and connectors the change added, changed and removed.
   */
  readonly counts: ChangeCounts;
}

/**
 * A point in history the playhead resolved to.
 */
export interface ResolvedPoint {
  /**
   * The change shown, -1 before the first.
   */
  readonly index: number;
  /**
   * True when the playhead was outside the history and was moved to its edge.
   */
  readonly clamped: boolean;
}

/**
 * Blocks and connectors touched by a stretch of changes.
 */
export interface Touched {
  readonly blocks: ReadonlySet<string>;
  readonly connectors: ReadonlySet<string>;
}

/**
 * One change's thread, author and the ids it touched, as `ReplayIndex.changeAt` answers it.
 */
export interface ChangeTouched {
  readonly thread: string | null;
  readonly author: CommitAuthorship["author"];
  /**
   * The group the change names when it is one half of a command over several documents (ADR-0404
   * section 5), or null.
   */
  readonly group: string | null;
  readonly blocks: readonly string[];
  readonly connectors: readonly string[];
  /**
   * The ids of the board's tags and layers the change added, changed or removed.
   */
  readonly tags: readonly string[];
  readonly layers: readonly string[];
}

/**
 * The replica tag a change's peer id carries, as ten hex digits like a ledger record's `peers`, or
 * null for a peer id that does not read.
 */
function writerOf(peer: string): string | null {
  const tag = peerTag(peer);
  return tag === null ? null : tag.toString(16).padStart(10, "0");
}

function addTo(index: Map<string, Set<string>>, key: string, member: string): void {
  const members = index.get(key);
  if (members === undefined) index.set(key, new Set([member]));
  else members.add(member);
}

/**
 * A board's history, indexed for replay.
 */
export class ReplayIndex {
  readonly #points: Point[] = [];
  /**
   * The latest time among changes `0..i`, which never falls, so a time finds its point by
   * binary search even when writers' clocks disagree.
   */
  readonly #latestTime: number[] = [];
  readonly #blocks = new Map<string, ValueTrack<HistoryBlock>>();
  readonly #texts = new Map<string, TextTrack>();
  /**
   * A track for each block whose text was ever formatted (ADR-0121); a board of plain text has
   * none.
   */
  readonly #formats = new Map<string, FormatTrack>();
  readonly #connectors = new Map<string, ValueTrack<HistoryConnector>>();
  /**
   * A track per tag and per layer of the board (#834): what taking a thread's work back names
   * them by. A replay that starts from the archive knows only those touched after the cut, which
   * a discard never reads, since it opens the board's history without its archive.
   */
  readonly #tags = new Map<string, ValueTrack<Tag>>();
  readonly #layers = new Map<string, ValueTrack<Layer>>();
  /**
   * Each frame, and every block that ever named it as its parent.
   */
  readonly #children = new Map<string, Set<string>>();
  /**
   * Each block, and every connector that ever named it as an end.
   */
  readonly #attached = new Map<string, Set<string>>();
  /**
   * Whether each block keeps the parent it names, as settled so far at one point (`#keepsParent`).
   * Kept for one point at a time, so a whole frame settles every chain of frames once, however
   * long the chains are, instead of once for each block on them.
   */
  #settled: { readonly point: number; readonly keeps: Map<string, boolean> } | null = null;

  /**
   * Adds the next change. Changes are added in the order the reader reports them.
   */
  add(change: HistoryChange): void {
    // Each track gets this change's value, and the frame and connector indexes learn who named whom.
    const index = this.#points.length;
    this.#settled = null;
    const counts = noCounts();
    for (const [id, fields] of change.blocks) {
      const track = this.#trackOf(this.#blocks, id);
      countItem(counts.blocks, track.last() !== null, fields !== null);
      track.add(index, fields);
      if (fields?.parent !== null && fields?.parent !== undefined) {
        addTo(this.#children, fields.parent, id);
      }
    }
    for (const [id, text] of change.texts) {
      let track = this.#texts.get(id);
      if (track === undefined) this.#texts.set(id, track = new TextTrack());
      track.add(index, text);
      this.#addFormat(id, index, change.formats?.get(id));
    }
    for (const [id, fields] of change.connectors) {
      const track = this.#trackOf(this.#connectors, id);
      countItem(counts.connectors, track.last() !== null, fields !== null);
      track.add(index, fields);
      if (fields === null) continue;
      for (const end of [fields.from, fields.to]) {
        if (typeof end === "string") addTo(this.#attached, end, id);
      }
    }
    for (const [id, tag] of change.tags ?? []) this.#trackOf(this.#tags, id).add(index, tag);
    for (const [id, layer] of change.layers ?? []) {
      this.#trackOf(this.#layers, id).add(index, layer);
    }
    this.#points.push({
      ...readCommitMessage(change.message),
      writer: writerOf(change.peer),
      time: change.time,
      group: readCommitGroup(change.message)?.group ?? null,
      blocks: [...change.blocks.keys()],
      connectors: [...change.connectors.keys()],
      tags: [...(change.tags?.keys() ?? [])],
      layers: [...(change.layers?.keys() ?? [])],
      counts,
    });
    this.#latestTime.push(Math.max(this.#latestTime.at(-1) ?? 0, change.time));
  }

  /**
   * Records how block `id`'s text is formatted after change `index`, undefined for plain text.
   */
  #addFormat(id: string, index: number, format: TextFormat | undefined): void {
    let track = this.#formats.get(id);
    if (track === undefined) {
      if (format === undefined) return;
      this.#formats.set(id, track = new FormatTrack());
    }
    track.add(index, format ?? PLAIN);
  }

  #trackOf<T>(tracks: Map<string, ValueTrack<T>>, id: string): ValueTrack<T> {
    let track = tracks.get(id);
    if (track === undefined) tracks.set(id, track = new ValueTrack<T>());
    return track;
  }

  /**
   * How many changes the index holds.
   */
  get length(): number {
    return this.#points.length;
  }

  /**
   * The point a playhead names. An index outside `-1..length - 1` and a time before the first
   * change or after the last are moved to the nearest edge and marked clamped. Change times
   * are recorded to the nearest second, so a change counts as made by `time` when its recorded
   * second could have been.
   */
  resolve(playhead: Playhead): ResolvedPoint {
    const last = this.#points.length - 1;
    if ("index" in playhead) {
      const index = Math.min(last, Math.max(-1, playhead.index));
      return { index, clamped: index !== playhead.index };
    }
    const time = playhead.time + TIME_ROUNDING_MS;
    const index = lastAtOrBefore(this.#latestTime, time);
    const first = this.#points[0]?.time ?? 0;
    const latest = this.#latestTime.at(-1) ?? 0;
    return { index, clamped: time < first || playhead.time > latest };
  }

  /**
   * When change `index` was made, or 0 for -1 and a change with no time recorded.
   */
  timeOf(index: number): number {
    return this.#points[index]?.time ?? 0;
  }

  /**
   * Timeline entries from index `from` on, at most `limit`, only `author`'s when given and only
   * those made in `thread` when given.
   */
  entries(
    from: number,
    limit: number,
    author: AuthorFilter | null,
    thread: string | null = null,
  ): TimelineEntry[] {
    const out: TimelineEntry[] = [];
    for (let index = from; index < this.#points.length && out.length < limit; index++) {
      const point = this.#points[index];
      if (point === undefined || (author !== null && !matches(point, author))) continue;
      if (thread !== null && point.thread !== thread) continue;
      out.push({
        index,
        time: point.time,
        author: point.author,
        note: point.note,
        thread: point.thread,
        blocks: point.blocks.length,
        counts: point.counts,
        writer: point.writer,
      });
    }
    return out;
  }

  /**
   * The blocks and connectors touched by the changes after `from` and up to `to`, in either
   * order.
   */
  touchedBetween(from: number, to: number): Touched {
    const blocks = new Set<string>();
    const connectors = new Set<string>();
    const end = Math.min(Math.max(from, to), this.#points.length - 1);
    for (let index = Math.min(from, to) + 1; index <= end; index++) {
      const point = this.#points[index];
      if (point === undefined) continue;
      for (const id of point.blocks) blocks.add(id);
      for (const id of point.connectors) connectors.add(id);
    }
    return { blocks, connectors };
  }

  /**
   * Every block and connector id the history ever held.
   */
  ids(): { readonly blocks: Iterable<string>; readonly connectors: Iterable<string> } {
    return { blocks: this.#blocks.keys(), connectors: this.#connectors.keys() };
  }

  /**
   * A block's fields after change `point` (its parent as stored, not settled), or null.
   */
  fieldsAt(id: string, point: number): HistoryBlock | null {
    return this.#blocks.get(id)?.at(point) ?? null;
  }

  /**
   * One of the board's tags after change `point`, or null when the board did not have it.
   */
  tagAt(id: string, point: number): Tag | null {
    return this.#tags.get(id)?.at(point) ?? null;
  }

  /**
   * One of the board's stored layers after change `point`, or null when the board did not have
   * it. The Default layer is null until a change stores it, as the board holds it then.
   */
  layerAt(id: string, point: number): Layer | null {
    return this.#layers.get(id)?.at(point) ?? null;
  }

  /**
   * Every tag the board had after change `point`, in no particular order.
   */
  tagsAt(point: number): Tag[] {
    const tags: Tag[] = [];
    for (const track of this.#tags.values()) {
      const tag = track.at(point);
      if (tag !== null) tags.push(tag);
    }
    return tags;
  }

  /**
   * Every layer the board had stored after change `point`, in no particular order.
   */
  layersAt(point: number): Layer[] {
    const layers: Layer[] = [];
    for (const track of this.#layers.values()) {
      const layer = track.at(point);
      if (layer !== null) layers.push(layer);
    }
    return layers;
  }

  /**
   * A block's text after change `point`.
   */
  textAt(id: string, point: number): string {
    return this.#texts.get(id)?.at(point) ?? "";
  }

  /**
   * The marks over a block's text and its list lines after change `point`, each left out when it
   * has none.
   */
  formatAt(id: string, point: number): TextFormat {
    return this.#formats.get(id)?.at(point) ?? PLAIN;
  }

  /**
   * True when the block's text was edited after `from` and up to `to`, in either order.
   */
  textEditedBetween(id: string, from: number, to: number): boolean {
    return this.#texts.get(id)?.editedBetween(Math.min(from, to), Math.max(from, to)) ?? false;
  }

  /**
   * A block as a frame draws it after change `point`, its parent settled the way the board
   * settles it and its text formatted as it was, or null when it did not exist. Its text is read within the board's limit as the
   * board reads it (`withinLimits`, #810): two replicas that each typed within the limit can
   * merge past it, and the text is then cut at the limit on a whole character.
   */
  blockAt(id: string, point: number): BlockView | null {
    const fields = this.fieldsAt(id, point);
    if (fields === null) return null;
    const parent = this.#keepsParent(id, point) ? fields.parent : null;
    const text = cutWhole(this.textAt(id, point), MAX_TEXT);
    return { ...fields, parent, text, ...this.formatAt(id, point) };
  }

  /**
   * A connector after change `point`, or null when it or the block at either end did not exist.
   * A free end (ADR-0089) always exists.
   */
  connectorAt(id: string, point: number): ConnectorView | null {
    const fields = this.#connectors.get(id)?.at(point) ?? null;
    if (fields === null) return null;
    const gone = (end: ConnectorTarget) =>
      typeof end === "string" && this.fieldsAt(end, point) === null;
    if (gone(fields.from) || gone(fields.to)) return null;
    return { id, ...fields };
  }

  /**
   * What change `point` was: the thread it belongs to, who made it and the ids it touched, or null outside
   * the history.
   */
  changeAt(point: number): ChangeTouched | null {
    const found = this.#points[point];
    if (found === undefined) return null;
    return {
      thread: found.thread,
      author: found.author,
      group: found.group,
      blocks: found.blocks,
      connectors: found.connectors,
      tags: found.tags,
      layers: found.layers,
    };
  }

  /**
   * A connector's fields after change `point` as stored, whether or not its ends exist then,
   * or null.
   */
  connectorFieldsAt(id: string, point: number): HistoryConnector | null {
    return this.#connectors.get(id)?.at(point) ?? null;
  }

  /**
   * Every block that ever named `id` as its parent.
   */
  childrenOf(id: string): Iterable<string> {
    return this.#children.get(id) ?? [];
  }

  /**
   * Every connector that ever named block `id` as an end.
   */
  connectorsOf(id: string): Iterable<string> {
    return this.#attached.get(id) ?? [];
  }

  /**
   * The chain of frames above a block after change `point`, nearest first, as stored. The walk
   * goes until the chain ends or comes back to a block it passed, however long the chain is, as
   * the board's does. A block in `passed` stops it too: the caller walked from there already, so
   * what is above it is known. Every block walked is added to `passed`, so a caller collecting
   * the frames above many blocks at one point walks each frame once.
   */
  framesAbove(id: string, point: number, passed: Set<string> = new Set()): string[] {
    const out: string[] = [];
    let at = this.fieldsAt(id, point)?.parent ?? null;
    while (at !== null && !passed.has(at)) {
      out.push(at);
      passed.add(at);
      at = this.fieldsAt(at, point)?.parent ?? null;
    }
    return out;
  }

  /**
   * The frame a block names after change `point`, when that names an existing frame.
   */
  #frameOf(id: string, point: number): string | null {
    const parent = this.fieldsAt(id, point)?.parent ?? null;
    if (parent === null) return null;
    const kind = this.fieldsAt(parent, point)?.kind;
    return holdsBlocks(kind) ? parent : null;
  }

  /**
   * Whether a block keeps the parent it names after change `point`, by the board's rule
   * (`settleParents`): a parent that is missing or not a frame is dropped, and a loop of frames
   * is broken at its smallest id. The whole chain is walked, however long, until it ends, comes
   * back to a block on it, or reaches a block already settled at this point (#835).
   */
  #keepsParent(id: string, point: number): boolean {
    if (this.#settled?.point !== point) this.#settled = { point, keeps: new Map() };
    const keeps = this.#settled.keeps;
    const known = keeps.get(id);
    if (known !== undefined) return known;
    const path: string[] = [];
    const onPath = new Set<string>();
    let at: string | null = id;
    // Each step names a block not yet on the path, so the walk ends within the number of blocks.
    while (at !== null && !onPath.has(at) && !keeps.has(at)) {
      path.push(at);
      onPath.add(at);
      at = this.#frameOf(at, point);
    }
    settlePath(path, at === null ? null : path.indexOf(at), keeps);
    return keeps.get(id) ?? false;
  }
}

/**
 * Settles every block on one walked chain of frames into `keeps`. `loopStart` is where on the
 * path a loop begins, -1 when the walk reached a block already settled (whose chain above is
 * known, so every block on the path keeps its parent), or null when the chain ended at a block
 * with no frame (which then keeps no parent). On a loop, every block keeps its parent but the
 * smallest id on it, as `settleParents` breaks a loop on the board.
 */
export function settlePath(
  path: readonly string[],
  loopStart: number | null,
  keeps: Map<string, boolean>,
): void {
  for (const member of path) keeps.set(member, true);
  if (loopStart === null) {
    const top = path.at(-1);
    if (top !== undefined) keeps.set(top, false);
    return;
  }
  if (loopStart < 0) return;
  const [smallest] = path.slice(loopStart).sort();
  if (smallest !== undefined) keeps.set(smallest, false);
}

function matches(point: Point, filter: AuthorFilter): boolean {
  if (point.author === null) return false;
  if (filter.kind !== null && point.author.kind !== filter.kind) return false;
  return filter.name === null || point.author.name === filter.name;
}
