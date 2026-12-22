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
 * A part the thread changed: the point just before it first changed it, and whether another
 * writer has changed the same part since.
 */
export interface Claim {
  readonly from: number;
  spoiled: boolean;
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
   * Records that the thread changed `aspect` of block `id` after `from`, unless it already had.
   */
  claimBlock(id: string, aspect: Aspect, from: number): void {
    let parts = this.blocks.get(id);
    if (parts === undefined) this.blocks.set(id, parts = new Map());
    if (!parts.has(aspect)) parts.set(aspect, { from, spoiled: false });
  }

  /**
   * Records that the thread changed connector `id` after `from`, unless it already had.
   */
  claimConnector(id: string, from: number): void {
    if (!this.connectors.has(id)) this.connectors.set(id, { from, spoiled: false });
  }

  /**
   * Marks the thread's claim on `aspect` of block `id`, if any, as changed by another writer.
   */
  spoilBlock(id: string, aspect: Aspect): void {
    const claim = this.blocks.get(id)?.get(aspect);
    if (claim !== undefined) claim.spoiled = true;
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
 * The parts of block `id` that change `point` changed, found by comparing the block before and
 * after it, so a write of the same value changes nothing.
 */
function aspectsChanged(index: ReplayIndex, id: string, point: number): Aspect[] {
  const before = index.fieldsAt(id, point - 1);
  const after = index.fieldsAt(id, point);
  if (before === null && after === null) return [];
  if (before === null || after === null || before.kind !== after.kind) return ["exists"];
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
  if (
    index.textEditedBetween(id, point - 1, point) &&
    index.textAt(id, point - 1) !== index.textAt(id, point)
  ) aspects.push("text");
  return aspects;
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
  const aspects = aspectsChanged(index, id, point);
  for (const aspect of aspects) {
    if (ours) claims.claimBlock(id, aspect, point - 1);
    else claims.spoilBlock(id, aspect);
  }
  if (ours || aspects.length === 0) return;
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
