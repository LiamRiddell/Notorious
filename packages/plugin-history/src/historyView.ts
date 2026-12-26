/**
 * @module
 * What the board's History panel draws (#453, ADR-0191, the history plugin's, ADR-0378), without
 * React: a board's timeline (`replay.timeline`) as the lane graph's points, newest first. The
 * main line (lane 0) holds the people's changes; each agent gets a lane of its own, splitting off at its first change and
 * merging back where its thread was accepted; more agents than lanes share the last one. Every
 * name is cleaned before it is drawn and looked up through a `Map`, so a writer called
 * `constructor` or `__proto__` is only text.
 *
 * ```mermaid
 * flowchart LR
 *   TIMELINE["replay.timeline: one entry per change"] --> LANES["laneOf: people on 0, an agent each"]
 *   STANDING["Thread standings"] --> MERGE["a merge point where a thread was accepted"]
 *   LANES & MERGE --> POINTS["historyPoints: newest first, day labels, at most 499 rows"]
 *   POINTS --> GRAPH["HistoryGraph"]
 *   GRAPH -->|"a click"| INDEX["indexOfPoint: the change to open read-only"]
 * ```
 */
import {
  changeText,
  cleanName,
  clockOf,
  dayLabel,
  formatsFor,
  plainText,
  type ThreadStanding,
  type TimelineChange,
  writerOf,
} from "@notorious/app/plugin";
import { translate } from "./historyWords.ts";

/**
 * One point of the lane graph, in the shape the kit's `HistoryGraph` takes.
 */
export interface GraphPoint {
  readonly id: string;
  readonly kind: "change" | "merge" | "branch" | "label";
  readonly lane: number;
  readonly from?: number;
  readonly author?: string;
  readonly text: string;
  readonly time?: string;
  readonly selected?: boolean;
}

/**
 * The most rows the graph is given: the kit draws 500 and counts the rest, and one row is kept
 * for the line that counts the changes before these.
 */
export const MAX_GRAPH_ROWS = 499;

/**
 * The last lane: the main line is lane 0 and the kit draws six.
 */
export const LAST_LANE = 5;

/**
 * The lane each writer draws on: people on the main line, each agent on the next free lane in
 * the order its first change appears (oldest first), and agents past the last lane on it.
 */
export function laneAssignments(
  oldestFirst: readonly TimelineChange[],
): Map<string, number> {
  const lanes = new Map<string, number>();
  let next = 1;
  for (const change of oldestFirst) {
    const key = laneKey(change.author);
    if (lanes.has(key)) continue;
    if (change.author?.kind !== "agent") {
      lanes.set(key, 0);
    } else {
      lanes.set(key, Math.min(next, LAST_LANE));
      next++;
    }
  }
  return lanes;
}

/**
 * What a writer is told apart by: their kind and cleaned name.
 */
function laneKey(author: TimelineChange["author"]): string {
  if (author === null) return "board";
  return `${author.kind}:${cleanName(author.name, "")}`;
}

/**
 * A writer as the graph's `author` text, "Name:tone".
 */
function personText(author: TimelineChange["author"]): string {
  const writer = writerOf(author);
  return `${writer.name}:${writer.tone}`;
}

/**
 * The id a change is drawn under.
 */
export function pointId(index: number): string {
  return `change-${index}`;
}

/**
 * The change index behind a point's id, or null for a label, a merge, or anything else.
 */
export function indexOfPoint(id: string): number | null {
  const match = /^change-(0|[1-9][0-9]{0,15})$/.exec(id);
  if (match === null) return null;
  const index = Number(match[1]);
  return Number.isSafeInteger(index) ? index : null;
}

/**
 * The characters that draw nothing or only a gap: the spaces, the invisible ones, and the two signs
 * whose picture is blank.
 */
const UNSEEN = /[\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cf}\u2800\u{1d159}]/gu;

/**
 * What a reader sees of a text, to compare it with another: no case, no gaps, nothing that draws
 * nothing, and wide or styled letters as the plain ones. Never shown, since an emoji and several
 * scripts need some of what it takes out.
 */
function seen(text: string): string {
  return text.normalize("NFKC").replace(UNSEEN, "").toLowerCase();
}

/**
 * Whether a row that names another device reads like the row of this one. A name padded with
 * characters that draw nothing is cut where they are, so for a cut name its start is enough.
 */
function readsAs(named: string, here: string): boolean {
  const row = seen(named);
  const own = seen(here);
  // The "…" of a cut is three dots once `seen` has made it plain.
  return row === own || (row.endsWith("...") && own.startsWith(row.replace(/\.+$/, "")));
}

/**
 * The words for a change on its row, "moved 40 blocks · from this device".
 *
 * The author a change names is its writer's word; the device that signed it is the ledger's, so the
 * row says where the change is from (ADR-0404 §4, the security review's S3). The change and the name
 * are each cut to length before they meet, so a long change never pushes the device off its row.
 */
function wordsOf(change: TimelineChange): string {
  const words = changeText({ note: change.note, counts: change.counts });
  const here = translate("his.fromHere", { change: words });
  if (change.thisDevice === true) return here;
  const device = cleanName(change.device ?? "", "");
  if (seen(device) === "") {
    return change.thisDevice === false ? translate("his.fromElsewhere", { change: words }) : words;
  }
  const named = translate("his.fromDevice", { change: words, device });
  // Another device may be named "this device", and its row must not pass for one from here.
  return readsAs(named, here) ? translate("his.fromElsewhere", { change: words }) : named;
}

/**
 * The newest change of each accepted thread, by thread: where a merge point is drawn.
 */
function mergeSites(
  newestFirst: readonly TimelineChange[],
  standings: readonly ThreadStanding[],
): Map<number, ThreadStanding> {
  const accepted = new Set<string>();
  for (const standing of standings) {
    if (standing.state === "accepted") accepted.add(standing.thread);
  }
  const sites = new Map<number, ThreadStanding>();
  const seen = new Set<string>();
  for (const change of newestFirst) {
    const thread = change.thread;
    if (thread === null || seen.has(thread) || !accepted.has(thread)) continue;
    seen.add(thread);
    const standing = standings.find((candidate) => candidate.thread === thread);
    if (standing !== undefined) sites.set(change.index, standing);
  }
  return sites;
}

/**
 * The graph's points for a board's timeline, newest first. `changes` are as `replay.timeline`
 * lists them (oldest first). `selected` is the change on screen read-only, if any.
 * `earlier` is how many changes of the history come before `changes`.
 */
export function historyPoints(
  changes: readonly TimelineChange[],
  options: {
    readonly standings?: readonly ThreadStanding[];
    readonly selected?: number | null;
    readonly earlier?: number;
    readonly now?: number;
    readonly utc?: boolean;
  } = {},
): GraphPoint[] {
  // Newest first: a day label before a day's first row, a merge above its thread's newest change.
  const { standings = [], selected = null, now = Date.now(), utc = false } = options;
  const oldestFirst = [...changes].sort((one, other) => one.index - other.index);
  const lanes = laneAssignments(oldestFirst);
  const newestFirst = [...oldestFirst].reverse();
  const merges = mergeSites(newestFirst, standings);
  const firsts = firstOfLane(oldestFirst, lanes);
  const points: GraphPoint[] = [];
  let day: string | null = null;
  let shown = 0;
  for (const change of newestFirst) {
    const label = change.time > 0 ? dayLabel(change.time, now, utc) : null;
    const extra = (label !== null && label !== day ? 1 : 0) +
      (merges.has(change.index) ? 1 : 0);
    if (points.length + 1 + extra > MAX_GRAPH_ROWS) break;
    if (label !== null && label !== day) {
      day = label;
      points.push({
        id: `day-${change.index}`,
        kind: "label",
        lane: 0,
        text: label,
      });
    }
    const merged = merges.get(change.index);
    if (merged !== undefined) points.push(mergePoint(change, merged, lanes));
    points.push(changePoint(change, lanes, firsts, selected, utc));
    shown++;
  }
  const hidden = oldestFirst.length - shown + (options.earlier ?? 0);
  if (hidden > 0) {
    points.push({
      id: "earlier",
      kind: "label",
      lane: 0,
      text: translate("his.hidden", { n: hidden }),
    });
  }
  return points;
}

/**
 * The index of each lane's oldest change, so it is drawn as the branch that starts the lane.
 */
function firstOfLane(
  oldestFirst: readonly TimelineChange[],
  lanes: ReadonlyMap<string, number>,
): Set<number> {
  const started = new Set<number>();
  const firsts = new Set<number>();
  for (const change of oldestFirst) {
    const lane = lanes.get(laneKey(change.author)) ?? 0;
    if (lane === 0 || started.has(lane)) continue;
    started.add(lane);
    firsts.add(change.index);
  }
  return firsts;
}

/**
 * One change as a point.
 */
function changePoint(
  change: TimelineChange,
  lanes: ReadonlyMap<string, number>,
  firsts: ReadonlySet<number>,
  selected: number | null,
  utc: boolean,
): GraphPoint {
  const lane = lanes.get(laneKey(change.author)) ?? 0;
  const branch = firsts.has(change.index);
  return {
    id: pointId(change.index),
    kind: branch ? "branch" : "change",
    lane,
    ...(branch ? { from: 0 } : {}),
    author: personText(change.author),
    text: wordsOf(change),
    ...(change.time > 0 ? { time: clockOf(change.time, utc) } : {}),
    ...(selected === change.index ? { selected: true } : {}),
  };
}

/**
 * Where an accepted thread's lane joins the main line, drawn just above the thread's newest
 * change.
 */
function mergePoint(
  change: TimelineChange,
  standing: ThreadStanding,
  lanes: ReadonlyMap<string, number>,
): GraphPoint {
  const writer = writerOf(change.author);
  return {
    id: `merge-${change.index}`,
    kind: "merge",
    lane: 0,
    from: lanes.get(laneKey(change.author)) ?? 0,
    text: plainText(translate("his.merge", { name: writer.name }), 120),
    ...(standing.stateAt !== null && standing.stateAt > 0
      ? { time: clockOf(standing.stateAt) }
      : {}),
  };
}

/**
 * The words the banner over the canvas shows while a moment is viewed, "Viewing 4 Oct, 14:32 ·
 * read only"; "Viewing the start of this board · read only" before the first change.
 */
export function viewingWords(time: number | null, utc = false): string {
  if (time === null || !Number.isFinite(time) || time <= 0) {
    return translate("his.viewingEarlier");
  }
  return translate("his.viewing", {
    when: formatsFor(utc ? "UTC" : undefined).dateTime(time, "monthDay"),
  });
}

/**
 * The line shown under an empty history: a board no one has changed.
 */
export function emptyHistory(): string {
  return translate("his.empty");
}
