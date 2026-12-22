/**
 * @module
 * The small pieces the commands of a discard are built from (ADR-0055, ADR-0180, ADR-0671): text cut
 * into pieces a command takes, the commands that turn a text back, the fields of a part copied from
 * an earlier block, the order parts go back in, the add call of a block that comes back and the
 * follow-up calls that name blocks a few at a time. Split from `threadDiscard.ts`.
 */
import type { HistoryBlock, HistoryConnector } from "@notorious/model";
import { linkCardView } from "@notorious/model/blocks";
import { type CommandCall, MAX_OPERATION_TEXT } from "@notorious/protocol";
import { type Aspect, type Claim } from "./discardClaims.ts";
import { EXTRA_PARTS, withExtraPart } from "./discardParts.ts";
import { spliceBetween } from "./replayTracks.ts";

/**
 * The most blocks one follow-up command names (a fold, a lock or a tag): 20, so a discard's run
 * of MAX_OPERATIONS commands makes at most 10,000 edits, well within the MAX_RUN_OPERATIONS a run
 * makes (ADR-0180).
 */
export const FOLLOW_UP_BLOCKS = 20;

/**
 * `text` cut into pieces a text command takes: each at most MAX_OPERATION_TEXT UTF-16 code
 * units, never splitting a surrogate pair. Empty text has no pieces.
 */
export function textPieces(text: string): string[] {
  const pieces: string[] = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(text.length, offset + MAX_OPERATION_TEXT);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    pieces.push(text.slice(offset, end));
    offset = end;
  }
  return pieces;
}

/**
 * The commands that turn block `id`'s text from `now` into `target`: one delete of what
 * differs, then inserts of what should be there, positions in UTF-16 code units.
 */
export function textCalls(id: string, now: string, target: string): CommandCall[] {
  const splice = spliceBetween(now, target);
  const calls: CommandCall[] = [];
  if (splice.remove > 0) {
    calls.push({
      command: "board.text.delete",
      input: { id, at: splice.at, length: splice.remove },
    });
  }
  let at = splice.at;
  for (const text of textPieces(splice.insert)) {
    calls.push({ command: "board.text.insert", input: { id, at, text } });
    at += text.length;
  }
  return calls;
}

/**
 * The fields of `block` that make up `aspect`.
 */
function pick(block: HistoryBlock, aspect: Aspect): Partial<HistoryBlock> {
  // Each part names the fields a writer changes together.
  switch (aspect) {
    case "position":
      return { x: block.x, y: block.y };
    case "size":
      return { w: block.w, h: block.h };
    case "title":
      return { title: block.title };
    case "collapsed":
      return { collapsed: block.collapsed };
    case "parent":
      return { parent: block.parent };
    case "style":
      return { style: block.style };
    default:
      return {};
  }
}

/**
 * `fields` with the one part `aspect` taken from `earlier`. A rotation or a link `earlier` did
 * not have is taken off, which a plain spread of the fields could not do.
 */
export function withPart(
  fields: HistoryBlock,
  earlier: HistoryBlock,
  aspect: Aspect,
): HistoryBlock {
  if (aspect === "rotation") {
    const { rotation: _rotation, ...rest } = fields;
    return earlier.rotation === undefined ? rest : { ...rest, rotation: earlier.rotation };
  }
  if (aspect === "link") {
    const { href: _href, ...rest } = fields;
    return earlier.href === undefined ? rest : { ...rest, href: earlier.href };
  }
  const extra = EXTRA_PARTS.find((part) => part === aspect);
  if (extra !== undefined) return withExtraPart(fields, earlier, extra);
  return { ...fields, ...pick(earlier, aspect) };
}

/**
 * True when block `now` is a link card in embed view that `target` was not: its size goes back only
 * once the run has taken the embed view off it.
 */
export function leavesEmbed(target: HistoryBlock, now: HistoryBlock): boolean {
  return linkCardView(now) === "embed" && linkCardView(target) !== "embed";
}

/**
 * `claimed` in the order its parts go back: a picture first, since a new picture sizes its block,
 * then a style, then the others as they came, then the extra parts in theirs, and a turn last, since a mirroring
 * turns a block over.
 */
export function inRunOrder<Pair extends readonly [Aspect, Claim]>(
  claimed: readonly Pair[],
): Pair[] {
  const rank = (aspect: Aspect): number => {
    if (aspect === "rotation") return EXTRA_PARTS.length;
    if (aspect === "picture") return -2;
    // A link card in its embed view keeps 16:9 when it is resized, so its style goes back first.
    if (aspect === "style") return -1;
    return EXTRA_PARTS.findIndex((part) => part === aspect);
  };
  return [...claimed].sort(([left], [right]) => rank(left) - rank(right));
}

/**
 * What `board.block.add` takes to put a block back as it was (#834): every field of `fields` the
 * command takes, `text` (its text's first piece) and its frame `parent`. Its layer, its tags, its
 * fold and its lock are put back by the plan apart, since the board names a layer and a tag by a
 * name the history does not hold, and the command takes no fold and no lock.
 */
export function addInput(
  fields: HistoryBlock,
  text: string,
  parent: string | null,
): Record<string, unknown> {
  const { id, kind, x, y, w, h, title, collapsed, z } = fields;
  return {
    id,
    kind,
    x,
    y,
    w,
    h,
    title,
    text,
    collapsed,
    style: { ...fields.style },
    ...(parent === null ? {} : { parent }),
    // Back at its place in the stacking order; one that had no key goes on top (#187).
    ...(z === "" ? {} : { z }),
    ...(fields.target === undefined ? {} : { target: fields.target }),
    ...(fields.preset === undefined ? {} : { preset: fields.preset }),
    ...(fields.contentHidden === undefined ? {} : { contentHidden: fields.contentHidden }),
    ...(fields.clip === undefined ? {} : { clip: fields.clip }),
    ...(fields.rotation === undefined ? {} : { rotation: fields.rotation }),
    // A mirrored block comes back mirrored (ADR-0218).
    ...(fields.flipX === true ? { flipX: true } : {}),
    ...(fields.flipY === true ? { flipY: true } : {}),
    ...(fields.href === undefined ? {} : { href: fields.href }),
    // A frame comes back at its place in the order of frames (ADR-0205).
    ...(fields.frameOrder === undefined ? {} : { frameOrder: fields.frameOrder }),
    ...(fields.points === undefined ? {} : { points: [...fields.points] }),
    ...(fields.image === undefined ? {} : { image: { ...fields.image } }),
  };
}

/**
 * Commands `command` naming `ids`, at most FOLLOW_UP_BLOCKS a command, each with `extra`.
 */
export function idCalls(
  command: string,
  ids: readonly string[],
  extra: Readonly<Record<string, unknown>>,
): CommandCall[] {
  const calls: CommandCall[] = [];
  for (let start = 0; start < ids.length; start += FOLLOW_UP_BLOCKS) {
    calls.push({ command, input: { ...extra, ids: ids.slice(start, start + FOLLOW_UP_BLOCKS) } });
  }
  return calls;
}

/**
 * The command that draws connector `id` as `before` held it: back at its place in the stacking
 * order, one that had no key going on top (#187), and one stored without a shape running straight,
 * which `board.connector.add` would otherwise make elbowed.
 */
export function connectCall(id: string, before: HistoryConnector): CommandCall {
  const { z, style, label: _label, labels, ...ends } = before;
  const input = {
    id,
    ...ends,
    ...(labels === undefined ? {} : { labels }),
    style: { shape: "straight", ...style },
    ...(z === "" ? {} : { z }),
  };
  return { command: "board.connector.add", input };
}
