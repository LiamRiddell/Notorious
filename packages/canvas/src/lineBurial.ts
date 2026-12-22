/**
 * @module
 * Which connectors a card stacked above them covers (#187, ADR-0125). Connectors and cards share
 * one band of the stacking order, so a card added or brought forward after a connector draws over
 * it where the two cross. Most connectors are covered by nothing and draw in one batch over the
 * cards; a covered one (buried) is drawn on its own, between the cards, where its key puts it.
 * On a board with layers (ADR-0134) a connector draws on the higher of its ends' layers, so every
 * block on a higher layer covers it, a frame included, and nothing on a lower layer does.
 *
 * A connector is buried when a card stacked above it overlaps the rectangle its path covers. The
 * blocks it ends on are passed over, since its line stops at their outlines, unless an end is
 * pinned to an exact point of the block, which may lie inside it. The test is wider than the line
 * (a diagonal's rectangle is larger than its stroke), which can only bury a line that needed no
 * burying: it is then drawn between the cards and looks the same.
 *
 * The answers are kept. A connector is tested again only when its path changes, when a card over
 * its rectangle changes, or when the card that buried it changes or goes; the connectors are kept
 * in a grid of their own (rectGrid.ts) so a changed card finds them without a walk
 * over every connector.
 *
 * ```mermaid
 * flowchart LR
 *   PATH["A connector's path changed"] --> STALE["Tested again when asked"]
 *   CARD["A card changed"] -->|"connectors over it, and those it buried"| STALE
 *   STALE --> TEST["A card above it over its rectangle?"]
 *   TEST -->|"yes"| BURIED["Drawn between the cards"]
 *   TEST -->|"no"| OVER["Drawn over the cards"]
 * ```
 */
import {
  compareStack,
  type ConnectorAnchor,
  type ConnectorTarget,
  type KeyedItem,
} from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";
import { rectsMeet } from "./connectorDrawing.ts";
import { RectGrid } from "./rectGrid.ts";

/**
 * A connector as burial reads it: its id and key, the rectangle its path covers, and its ends.
 */
export interface BuriedLine {
  readonly id: string;
  readonly z: string;
  /**
   * The place of the board layer it draws on (ADR-0134), the higher of its ends' layers; 0 when
   * left out.
   */
  readonly level?: number;
  readonly bounds: Rect;
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
  readonly fromAnchor?: ConnectorAnchor;
  readonly toAnchor?: ConnectorAnchor;
}

/**
 * A block as burial reads it: its key and rectangle, the place of its board layer (0 when left
 * out), and whether it is a frame, which buries only connectors on a lower board layer.
 */
export interface BurialCard {
  readonly z: string;
  readonly rect: Rect;
  readonly level?: number;
  readonly frame?: boolean;
}

/**
 * Where burial reads the cards: those whose rectangles meet an area, and each block as burial
 * reads it, or undefined for a block that buries nothing (a hidden block, one gone).
 */
export interface BurialSource {
  cardsIn(area: Rect): Iterable<string>;
  card(id: string): BurialCard | undefined;
}

/**
 * The step a connector's rectangle is widened out to before burial reads it, in board units. A
 * line's rectangle grows and shrinks by a fraction of a unit as the zoom changes its width; on
 * whole steps it stays put, so a zoom never has every connector tested again.
 */
export const BURIAL_STEP = 16;

/**
 * A rectangle widened out to whole BURIAL_STEPs: never smaller, so a card it missed before
 * cannot overlap the line.
 */
export function steppedBounds(rect: Rect): Rect {
  const left = Math.floor(rect.x / BURIAL_STEP) * BURIAL_STEP;
  const top = Math.floor(rect.y / BURIAL_STEP) * BURIAL_STEP;
  const right = Math.ceil((rect.x + rect.w) / BURIAL_STEP) * BURIAL_STEP;
  const bottom = Math.ceil((rect.y + rect.h) / BURIAL_STEP) * BURIAL_STEP;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Whether two readings of a connector bury alike: the same key, the same ends and anchors, and
 * the same rectangle.
 */
export function sameLine(one: BuriedLine, other: BuriedLine): boolean {
  const { bounds: first } = one, { bounds: second } = other;
  return one.id === other.id && one.z === other.z && (one.level ?? 0) === (other.level ?? 0) &&
    one.from === other.from &&
    one.to === other.to && one.fromAnchor === other.fromAnchor &&
    one.toAnchor === other.toAnchor && first.x === second.x && first.y === second.y &&
    first.w === second.w && first.h === second.h;
}

/**
 * The blocks a connector ends on that cannot bury it: those its line stops at the outline of.
 * An end pinned to an exact point of its block may run inside it, so that block is kept.
 */
export function endsPassedOver(line: BuriedLine): ReadonlySet<string> {
  const ends = new Set<string>();
  if (typeof line.from === "string" && typeof line.fromAnchor !== "object") ends.add(line.from);
  if (typeof line.to === "string" && typeof line.toAnchor !== "object") ends.add(line.to);
  return ends;
}

/**
 * Whether a block stacks above a connector: any block on a higher board layer (ADR-0134), none on
 * a lower one, and on the same layer a card (never a frame) whose key, then id, stacks over the
 * connector's, with a block under a connector of the same key and id (`compareStack`).
 */
export function stacksAbove(id: string, card: BurialCard, line: BuriedLine): boolean {
  const level = card.level ?? 0;
  const lineLevel = line.level ?? 0;
  if (level !== lineLevel) return level > lineLevel;
  if (card.frame === true) return false;
  const self: KeyedItem = { id: line.id, item: "connector", z: line.z };
  return compareStack({ id, item: "block", z: card.z }, self) > 0;
}

/**
 * The block that buries `line`, the first found, or undefined when no block stacked above it
 * (`stacksAbove`) overlaps its rectangle.
 */
export function buryingCard(line: BuriedLine, source: BurialSource): string | undefined {
  const passed = endsPassedOver(line);
  for (const id of source.cardsIn(line.bounds)) {
    if (passed.has(id)) continue;
    const card = source.card(id);
    if (card === undefined || !rectsMeet(card.rect, line.bounds)) continue;
    if (stacksAbove(id, card, line)) return id;
  }
  return undefined;
}

/**
 * The connectors' grid and each one's answer: buried by a card, or not; a connector with no
 * answer is tested when next asked.
 */
export class LineBurial {
  readonly #lines = new Map<string, BuriedLine>();
  readonly #grid = new RectGrid();
  /**
   * Each answer kept: the card that buries a connector, or null when none does.
   */
  readonly #answers = new Map<string, string | null>();
  /**
   * The connectors each card buries, so a card that changes or goes has them tested again.
   */
  readonly #buriedBy = new Map<string, Set<string>>();
  /**
   * The connectors whose answers were dropped since the scene last asked (`takeStale`), so it
   * looks again at where each is drawn.
   */
  #stale = new Set<string>();
  /**
   * How many connectors were tested since the burial was made, for tests and benchmarks.
   */
  #tests = 0;

  /**
   * How many connectors were tested since the burial was made.
   */
  get tests(): number {
    return this.#tests;
  }

  /**
   * Takes a connector in, or its new path or key: it is tested again when next asked.
   */
  put(line: BuriedLine): void {
    const known = this.#lines.get(line.id);
    if (known !== undefined && sameLine(known, line)) return;
    this.#lines.set(line.id, line);
    this.#grid.set(line.id, line.bounds);
    this.#forget(line.id);
  }

  /**
   * Lets a connector go.
   */
  remove(id: string): void {
    const known = this.#lines.get(id);
    if (known === undefined) return;
    this.#grid.delete(id);
    this.#lines.delete(id);
    this.#forget(id);
  }

  /**
   * Lets go of every connector `ids` does not hold.
   */
  keepOnly(ids: { has(id: string): boolean }): void {
    for (const id of [...this.#lines.keys()]) if (!ids.has(id)) this.remove(id);
  }

  /**
   * Lets every connector go, as loading a whole board again does.
   */
  clear(): void {
    this.#lines.clear();
    this.#grid.clear();
    this.#answers.clear();
    this.#buriedBy.clear();
    this.#stale.clear();
  }

  /**
   * Has the connectors a changed card may bury or free tested again when next asked: those over
   * its rectangle now (`rect`, undefined for a card gone) and those it buried before.
   */
  cardChanged(id: string, rect: Rect | undefined): void {
    for (const line of [...this.#buriedBy.get(id) ?? []]) this.#forget(line);
    if (rect === undefined) return;
    for (const line of this.#grid.query(rect)) this.#forget(line);
  }

  /**
   * Whether connector `id` is buried, tested now if it has no answer; false for a connector it
   * does not hold.
   */
  buried(id: string, source: BurialSource): boolean {
    const known = this.#answers.get(id);
    if (known !== undefined) return known !== null;
    const line = this.#lines.get(id);
    if (line === undefined) return false;
    this.#tests++;
    const card = buryingCard(line, source) ?? null;
    this.#answers.set(id, card);
    if (card !== null) {
      let buried = this.#buriedBy.get(card);
      if (buried === undefined) this.#buriedBy.set(card, buried = new Set());
      buried.add(id);
    }
    return card !== null;
  }

  /**
   * The connectors whose answers were dropped since the last call: put, removed, or near a card
   * that changed. Each may now be drawn elsewhere.
   */
  takeStale(): ReadonlySet<string> {
    const stale = this.#stale;
    this.#stale = new Set();
    return stale;
  }

  /**
   * Drops a connector's answer, and its place under the card that buried it.
   */
  #forget(id: string): void {
    this.#stale.add(id);
    const card = this.#answers.get(id);
    this.#answers.delete(id);
    if (card === undefined || card === null) return;
    const buried = this.#buriedBy.get(card);
    buried?.delete(id);
    if (buried?.size === 0) this.#buriedBy.delete(card);
  }
}
