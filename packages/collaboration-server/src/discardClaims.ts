/**
 * @module
 * The parts of a block and a connector a thread changed, and how a change by anyone is noted
 * against them (ADR-0055, ADR-0671). Each block is read as parts that a writer changes on their own;
 * the thread's change claims a part with the point just before it, and another writer's change to
 * the same part spoils the claim, which keeps the part as it is. Split from `threadDiscard.ts`,
 * which walks the changes; `discardPlanWriter.ts` turns the claims into commands.
 */
import { type HistoryConnector } from "@notorious/model";
import {
  sameAnchor,
  sameConnectorStyle,
  sameLabels,
  sameTarget,
  sameWaypoints,
} from "@notorious/protocol";
import { DefinitionClaims, noteUse } from "./discardDefinitions.ts";
import { stylePatch } from "./discardLooks.ts";
import { EXTRA_PARTS, type ExtraPart, extraPartsChanged } from "./discardParts.ts";
import { type ReplayIndex } from "./replayIndex.ts";
import { sameFields } from "./sameFields.ts";

/**
 * The parts of a block a writer changes on their own, each put back on its own.
 */
export type Aspect =
  | "exists"
  | "position"
  | "size"
  | "title"
  | "collapsed"
  | "parent"
  | "text"
  | "style"
  | "rotation"
  | "link"
  | "locked"
  | ExtraPart;

/**
 * Every part of a block but whether it exists.
 */
export const PARTS: readonly Aspect[] = [
  "position",
  "size",
  "title",
  "collapsed",
  "parent",
  "text",
  "style",
  "rotation",
  "link",
  ...EXTRA_PARTS,
];

/**
 * A part the thread changed: the point just before it first changed it, the change it last changed it
 * in, and whether another writer has changed the same part since.
 */
export interface Claim {
  readonly from: number;
  last: number;
  spoiled: boolean;
  /**
   * Set on a text whose formatting another writer changed since the thread's last change to it, and
   * whose words nobody did: the words go back and the formatting that changed since stays
   * (`writtenBack`).
   */
  reformatted?: boolean;
}

/**
 * The parts of each block and each connector the thread changed.
 */
export class Claims {
  readonly blocks = new Map<string, Map<Aspect, Claim>>();
  readonly connectors = new Map<string, Claim>();
  /**
   * The board's own tags and layers the thread changed (ADR-0671).
   */
  readonly definitions = new DefinitionClaims();

  /**
   * Records that the thread changed `aspect` of block `id` after `from`. The first change says what the
   * part goes back to. One to a text another writer formatted since the last keeps that text, since it
   * can't be told any more what of its formatting is whose.
   */
  claimBlock(id: string, aspect: Aspect, from: number): void {
    let parts = this.blocks.get(id);
    if (parts === undefined) this.blocks.set(id, parts = new Map());
    const claim = parts.get(aspect);
    if (claim === undefined) {
      parts.set(aspect, { from, last: from + 1, spoiled: false });
      return;
    }
    claim.last = from + 1;
    if (claim.reformatted === true) claim.spoiled = true;
  }

  /**
   * Records that the thread changed connector `id` after `from`, unless it already had.
   */
  claimConnector(id: string, from: number): void {
    if (this.connectors.has(id)) return;
    this.connectors.set(id, { from, last: from + 1, spoiled: false });
  }

  /**
   * Marks the thread's claim on `aspect` of block `id`, if any, as changed by another writer.
   */
  spoilBlock(id: string, aspect: Aspect): void {
    const claim = this.blocks.get(id)?.get(aspect);
    if (claim !== undefined) claim.spoiled = true;
  }

  /**
   * Marks the thread's claim on the text of block `id`, if any, as formatted by another writer.
   */
  reformatText(id: string): void {
    const claim = this.blocks.get(id)?.get("text");
    if (claim !== undefined) claim.reformatted = true;
  }

  /**
   * Marks the thread's claim on connector `id`, if any, as changed by another writer.
   */
  spoilConnector(id: string): void {
    const claim = this.connectors.get(id);
    if (claim !== undefined) claim.spoiled = true;
  }
}

/**
 * What one change did to a block.
 */
interface BlockChange {
  /**
   * The parts it changed.
   */
  readonly aspects: readonly Aspect[];
  /**
   * Whether it changed the words of the text or only how they are formatted, null when neither. Told of
   * a switch of the block's type too, which writes a list's boxes and a title into the words, and takes
   * off the marks the new type doesn't take.
   */
  readonly writing: "words" | "format" | null;
}

/**
 * What change `point` did to block `id`, found by comparing the block before and after it, so a write
 * of the same value changes nothing.
 */
function changeOf(index: ReplayIndex, id: string, point: number): BlockChange {
  const before = index.fieldsAt(id, point - 1);
  const after = index.fieldsAt(id, point);
  if (before === null && after === null) return { aspects: [], writing: null };
  if (before === null || after === null) return { aspects: ["exists"], writing: null };
  const writing = writingChanged(index, id, point);
  if (before.kind !== after.kind) return { aspects: ["exists"], writing };
  const aspects: Aspect[] = [];
  if (before.x !== after.x || before.y !== after.y) aspects.push("position");
  if (before.w !== after.w || before.h !== after.h) aspects.push("size");
  if (before.title !== after.title) aspects.push("title");
  if (before.collapsed !== after.collapsed) aspects.push("collapsed");
  if (before.parent !== after.parent) aspects.push("parent");
  if (stylePatch(after.style, before.style) !== null) aspects.push("style");
  if ((before.rotation ?? 0) !== (after.rotation ?? 0)) aspects.push("rotation");
  if ((before.href ?? null) !== (after.href ?? null)) aspects.push("link");
  if (before.locked !== after.locked) aspects.push("locked");
  aspects.push(...extraPartsChanged(before, after));
  // How a text is formatted is part of it, so bold put on a word is taken back as a word typed is.
  if (writing !== null) aspects.push("text");
  return { aspects, writing };
}

/**
 * Whether change `point` changed the words of block `id` or only how they are formatted.
 */
function writingChanged(index: ReplayIndex, id: string, point: number): BlockChange["writing"] {
  if (
    index.textEditedBetween(id, point - 1, point) &&
    index.textAt(id, point - 1) !== index.textAt(id, point)
  ) return "words";
  return sameFields(index.formatAt(id, point - 1), index.formatAt(id, point)) ? null : "format";
}

/**
 * True when two connectors, or their absence, are the same.
 */
export function sameConnector(
  left: HistoryConnector | null,
  right: HistoryConnector | null,
): boolean {
  if (left === null || right === null) return left === right;
  return sameTarget(left.from, right.from) && sameTarget(left.to, right.to) &&
    left.z === right.z && left.label === right.label && sameLabels(left.labels, right.labels) &&
    sameWaypoints(left.waypoints, right.waypoints) &&
    sameAnchor(left.fromAnchor, right.fromAnchor) && sameAnchor(left.toAnchor, right.toAnchor) &&
    sameConnectorStyle(left.style, right.style);
}

/**
 * Notes what change `point` did to block `id`. The thread's change claims each part it
 * changed; another writer's change spoils the thread's claims on the same parts, and any
 * change by another writer to a block the thread added, or putting a block in a frame the
 * thread added, keeps that block.
 */
export function noteBlock(
  index: ReplayIndex,
  claims: Claims,
  id: string,
  point: number,
  ours: boolean,
): void {
  const { aspects, writing } = changeOf(index, id, point);
  for (const aspect of aspects) {
    if (ours) claims.claimBlock(id, aspect, point - 1);
    else if (aspect !== "text") claims.spoilBlock(id, aspect);
  }
  if (ours || aspects.length === 0) return;
  // New words of someone else's keep the text, and new formatting alone keeps only itself.
  if (writing === "words") claims.spoilBlock(id, "text");
  if (writing === "format") claims.reformatText(id);
  if (aspects.includes("tags") || aspects.includes("layer")) {
    noteUse(claims.definitions, index.fieldsAt(id, point - 1), index.fieldsAt(id, point));
  }
  claims.spoilBlock(id, "exists");
  const parent = index.fieldsAt(id, point)?.parent ?? null;
  if (parent !== null) claims.spoilBlock(parent, "exists");
}

/**
 * Notes what change `point` did to connector `id`. Another writer connecting to a block the
 * thread added keeps that block.
 */
export function noteConnector(
  index: ReplayIndex,
  claims: Claims,
  id: string,
  point: number,
  ours: boolean,
): void {
  const after = index.connectorFieldsAt(id, point);
  if (sameConnector(index.connectorFieldsAt(id, point - 1), after)) return;
  if (ours) {
    claims.claimConnector(id, point - 1);
    return;
  }
  claims.spoilConnector(id);
  if (after === null) return;
  for (const end of [after.from, after.to]) {
    if (typeof end === "string") claims.spoilBlock(end, "exists");
  }
}
