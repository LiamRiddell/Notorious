/**
 * @module
 * Other people's and agents' selections, each in their own color (#84, ADR-0148). Every block a
 * collaborator has selected is outlined just outside its edge in their color, faint enough to
 * read through, with their name on a pill at the top left of what they selected, so two people
 * reaching for the same block see each other first. The person's own selection stays the
 * selection blue on the block's edge, and a collaborator's outline moves out a step past it, as
 * it does past a lock's outline.
 * Several collaborators on one block stack outward. A selection too large to outline block by
 * block is drawn as one box around it, and a block someone holds a lock on keeps only the lock's
 * drawing. An outline follows the block's true edge where it has one (#1825, ADR-0689): an oval's
 * curve, a star's points, a stroke's ink, the same kept ring the person's own selection line
 * follows, so an agent's selection reads as a person's does.
 *
 * ```mermaid
 * flowchart LR
 *   PRESENCE["Presence: each session's selection"] -->|"peerSelectionsOf"| SCENE["Scene keeps them"]
 *   SCENE -->|"blocks as drawn, cached by version"| SHAPES["peerSelectionShapes: rings and boxes on screen"]
 *   RINGS["OutlineRings: each block's kept edge"] -->|"edgeOf"| SHAPES
  SHAPES -->|"drawPeerSelections: an edge traced, else its box"| OVERLAY["Overlay canvas"]
 * ```
 */
import type { OutlineRing } from "./blocks/drawing.ts";
import type { Camera, Rect } from "./camera.ts";
import { rectsMeet } from "./connectorDrawing.ts";
import { peerLabel } from "./peerLabels.ts";
import { cssHex } from "./selectionImage.ts";
import { drawNamePill, NAME_PILL, type NamePillContext, namePillWidth } from "./namePills.ts";
import { boundsOf } from "./selectionGeometry.ts";
import { RING_POINT_BUDGET, traceRing } from "./outlineRing.ts";
import { ringCostWithin } from "./overlayLines.ts";

/**
 * How far apart the outlines stacked around a block are, in screen pixels: the first sits this
 * far outside the block's edge, the next twice as far.
 */
export const PEER_RING_GAP = 3;

/**
 * The most outlines stacked around one block, the person's own selection or a lock on it
 * counting as the first step.
 */
export const MAX_PEER_RINGS = 3;

/**
 * The most blocks one collaborator's selection is outlined one by one; a larger selection is
 * drawn as one box around it.
 */
export const MAX_PEER_BLOCKS = 500;

/**
 * The most collaborators' outlines one frame draws; past it, each further selection is drawn as
 * its box.
 */
export const MAX_PEER_OUTLINES = 2_000;

/**
 * The most ids of one collaborator's selection read; presence carries at most 1,000.
 */
export const MAX_PEER_SELECTION_IDS = 10_000;

/**
 * How opaque a collaborator's outline is drawn.
 */
export const PEER_SELECTION_ALPHA = 0.6;

/**
 * The width of a collaborator's outline, in screen pixels.
 */
export const PEER_OUTLINE_WIDTH = 2;

/**
 * The name chip's height, in screen pixels (`block-chip-height`).
 */
const PILL_HEIGHT = NAME_PILL.height;

/**
 * A collaborator's selection as presence brings it: who they are and the ids they selected.
 */
export interface PeerSelection {
  readonly session: string;
  readonly name: string;
  readonly selection: readonly string[];
  /**
   * Whether an agent made it (#1809); a person's when absent.
   */
  readonly agent?: boolean;
}

/**
 * A peer as the scene is given it, of which only the session, name and selection are read here.
 */
interface SelectingPeer {
  readonly session: string;
  readonly name: string;
  readonly selection?: readonly string[];
  readonly kind?: "person" | "agent";
}

/**
 * Everyone else with something selected, in the order presence lists them: the person's own
 * session left out, a selection that is no list read as none, its ids that are not text dropped,
 * and at most `MAX_PEER_SELECTION_IDS` of them read.
 */
export function peerSelectionsOf(
  peers: readonly SelectingPeer[],
  session: string,
): readonly PeerSelection[] {
  return peers.flatMap((peer) => {
    if (peer.session === session || !Array.isArray(peer.selection)) return [];
    const selection: string[] = [];
    for (const id of peer.selection) {
      if (selection.length >= MAX_PEER_SELECTION_IDS) break;
      if (typeof id === "string") selection.push(id);
    }
    if (selection.length === 0) return [];
    const agent = peer.kind === "agent" ? { agent: true } : {};
    return [{ session: peer.session, name: peer.name, selection, ...agent }];
  });
}

/**
 * Whether two lists of selections draw the same: the same sessions and names in the same order,
 * each with the same ids in the same order.
 */
export function sameSelections(
  one: readonly PeerSelection[],
  other: readonly PeerSelection[],
): boolean {
  if (one.length !== other.length) return false;
  return one.every((peer, index) => {
    const next = other[index];
    return next !== undefined && next.session === peer.session && next.name === peer.name &&
      next.agent === peer.agent &&
      next.selection.length === peer.selection.length &&
      next.selection.every((id, at) => peer.selection[at] === id);
  });
}

/**
 * A selected block as the board draws it now, in board units.
 */
export interface PeerSelectionBlock {
  readonly id: string;
  readonly rect: Rect;
  /**
   * The block's true edge when it is not its box (#1825), in the block's own coordinates from the
   * top left of `rect`. Absent for a block whose edge is its box, a turned block and a group.
   */
  readonly edge?: OutlineRing | undefined;
}

/**
 * One collaborator's selection, resolved against the board: the blocks that are on it and shown,
 * where they are drawn, and the box around them all.
 */
export interface PeerSelectionInput {
  readonly session: string;
  readonly label: string;
  readonly color: number;
  readonly blocks: readonly PeerSelectionBlock[];
  readonly bounds: Rect;
  /**
   * Whether an agent made it, drawn in `assistant` with the agent mark (#1809).
   */
  readonly agent?: boolean;
}

/**
 * Resolves a collaborator's selection: `rectOf` answers where a block is drawn, or undefined for
 * a block not on the board or not shown, and `held` the blocks they hold a lock on, which keep
 * only the lock's drawing. `edgeOf` answers a block's true edge when it has one, read only for a
 * block that is kept. None when nothing of it is left.
 */
export function peerSelectionInput(
  peer: PeerSelection,
  color: number,
  rectOf: (id: string) => Rect | undefined,
  held: ReadonlySet<string>,
  edgeOf: (id: string) => OutlineRing | undefined = () => undefined,
): PeerSelectionInput | null {
  const blocks: PeerSelectionBlock[] = [];
  const seen = new Set<string>();
  for (const id of peer.selection) {
    if (seen.has(id) || held.has(id)) continue;
    seen.add(id);
    const rect = rectOf(id);
    if (rect !== undefined && [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) {
      const edge = edgeOf(id);
      blocks.push(edge === undefined ? { id, rect } : { id, rect, edge });
    }
  }
  const bounds = boundsOf(blocks.map((block) => block.rect));
  if (bounds === undefined) return null;
  const label = peerLabel(peer.name);
  const agent = peer.agent === true ? { agent: true } : {};
  return { session: peer.session, label, color, blocks, bounds, ...agent };
}

/**
 * An outline around a block, `ring` steps of `PEER_RING_GAP` outside its edge: its true edge when
 * it has one (`edge`), else its box.
 */
export interface PeerOutline {
  readonly rect: Rect;
  readonly ring: number;
  readonly edge?: OutlineRing | undefined;
}

/**
 * What the overlay draws of one collaborator's selection: an outline around each of their blocks
 * on screen, or one box around a selection too large to outline block by block, and their name
 * at the top left of `bounds`, above the outermost ring.
 */
export interface OverlayPeerSelection {
  readonly session: string;
  readonly label: string;
  readonly color: number;
  readonly outlines: readonly PeerOutline[];
  readonly box: Rect | null;
  readonly bounds: Rect;
  readonly ring: number;
  /**
   * Whether an agent holds this selection: drawn in `assistant` with the agent mark, and
   * breathing while the agent works (#1809). A person's when absent.
   */
  readonly agent?: boolean;
}

/**
 * What to draw of each collaborator's selection over the board on screen, `view`: nothing of a
 * selection wholly off screen; for the rest, a ring around each block on screen, stacked outward
 * past the blocks whose first step is taken (`taken`: the person's own selection, and the blocks
 * someone holds, whose lock is drawn there) and the collaborators before them, at most
 * `MAX_PEER_RINGS` deep; and one box for a selection past `MAX_PEER_BLOCKS` or past what is left
 * of `MAX_PEER_OUTLINES`.
 */
export function peerSelectionShapes(
  peers: readonly PeerSelectionInput[],
  taken: ReadonlySet<string>,
  view: Rect,
): readonly OverlayPeerSelection[] {
  const rings = new Map<string, number>();
  let left = MAX_PEER_OUTLINES;
  const shapes: OverlayPeerSelection[] = [];
  for (const peer of peers) {
    // A selection wholly off screen draws nothing, not even its name.
    if (!rectsMeet(peer.bounds, view)) continue;
    const look = {
      session: peer.session,
      label: peer.label,
      color: peer.color,
      ...(peer.agent === true ? { agent: true } : {}),
    };
    const onScreen = peer.blocks.length > MAX_PEER_BLOCKS || left === 0
      ? null
      : contains(view, peer.bounds)
      ? peer.blocks
      : peer.blocks.filter((block) => rectsMeet(block.rect, view));
    if (onScreen === null || onScreen.length > left) {
      shapes.push({ ...look, outlines: [], box: peer.bounds, bounds: peer.bounds, ring: 1 });
      continue;
    }
    // Each block's ring is one step past whoever outlined it before, the person first.
    const outlines: PeerOutline[] = [];
    for (const block of onScreen) {
      const ring = (rings.get(block.id) ?? (taken.has(block.id) ? 1 : 0)) + 1;
      if (ring > MAX_PEER_RINGS) continue;
      rings.set(block.id, ring);
      outlines.push(
        block.edge === undefined
          ? { rect: block.rect, ring }
          : { rect: block.rect, ring, edge: block.edge },
      );
    }
    left -= outlines.length;
    const ring = outlines.reduce((most, outline) => Math.max(most, outline.ring), 1);
    shapes.push({ ...look, outlines, box: null, bounds: peer.bounds, ring });
  }
  return shapes;
}

/**
 * Whether `outer` holds the whole of `inner`.
 */
function contains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h;
}

/**
 * Where a ring `ring` steps out from a board rectangle is stroked on screen, on whole pixels so a
 * two pixel line is crisp.
 */
export function ringRect(rect: Rect, ring: number, camera: Camera): Rect {
  const out = PEER_RING_GAP * ring;
  const left = Math.round((rect.x - camera.x) * camera.zoom);
  const top = Math.round((rect.y - camera.y) * camera.zoom);
  const right = Math.round((rect.x + rect.w - camera.x) * camera.zoom);
  const bottom = Math.round((rect.y + rect.h - camera.y) * camera.zoom);
  return { x: left - out, y: top - out, w: right - left + out * 2, h: bottom - top + out * 2 };
}

/**
 * Where a collaborator's name pill is drawn on a screen `width` by `height` pixels, `textWidth`
 * wide for its name: at the top left of their selection, just above its outermost ring, moved in
 * to stay on screen.
 */
export function peerPillRect(
  shape: OverlayPeerSelection,
  textWidth: number,
  camera: Camera,
  screen: { readonly width: number; readonly height: number },
): Rect {
  const around = ringRect(shape.bounds, shape.ring, camera);
  const width = Math.ceil(Number.isFinite(textWidth) ? Math.max(0, textWidth) : 0);
  const x = Math.min(Math.max(around.x - 1, 0), Math.max(0, screen.width - width));
  const y = Math.min(
    Math.max(around.y - PILL_HEIGHT - 2, 0),
    Math.max(0, screen.height - PILL_HEIGHT),
  );
  return { x, y, w: width, h: PILL_HEIGHT };
}

/**
 * The 2D context calls the selections are drawn with: a page's `CanvasRenderingContext2D`, or a
 * test's stand-in.
 */
export type PeerSelectionContext =
  & Pick<CanvasRenderingContext2D, "globalAlpha" | "strokeRect" | "closePath">
  & NamePillContext;

/**
 * Whether each polygon's numbers are all finite, found once per polygon: one that is not cannot be
 * traced, and its block keeps its box.
 */
const SOUND_EDGES = new WeakMap<readonly number[], boolean>();

/**
 * Whether every coordinate of `edge` is a finite number. Kept per polygon.
 */
function soundEdge(edge: OutlineRing): boolean {
  const known = SOUND_EDGES.get(edge.points);
  if (known !== undefined) return known;
  const sound = edge.points.every(Number.isFinite);
  SOUND_EDGES.set(edge.points, sound);
  return sound;
}

/**
 * Strokes one collaborator's outline round a block and returns the ring points it traced: along
 * the block's true edge, `PEER_RING_GAP` a step outside it, when it has one, `left` points of the
 * frame's budget cover it and the block is large enough on screen to show it (at least
 * `RING_MIN_SCREEN_SIZE`, and twice the offset, under which an offset star folds over itself);
 * else as its box, which costs no points. An outline is never left out.
 */
function strokePeerOutline(
  context: PeerSelectionContext,
  outline: PeerOutline,
  camera: Camera,
  left: number,
): number {
  const out = PEER_RING_GAP * outline.ring;
  const edge = outline.edge;
  const room = Math.max(outline.rect.w, outline.rect.h) * camera.zoom >= out * 2;
  const cost = edge !== undefined && room && soundEdge(edge)
    ? ringCostWithin(outline.rect, edge, left, camera.zoom)
    : 0;
  if (cost === 0 || edge === undefined) {
    const rect = ringRect(outline.rect, outline.ring, camera);
    context.strokeRect(rect.x, rect.y, rect.w, rect.h);
    return 0;
  }
  context.beginPath();
  traceRing(context, camera, outline.rect, edge, out);
  context.stroke();
  return cost;
}

/**
 * Draws each collaborator's outlines faint in their color, then their name on a chip of that
 * color in the text color that reads on it (#1809, K12). An agent's outlines breathe at `breath`
 * (1 when it rests), and its chip starts with the agent mark. An outline follows its block's true
 * edge while the frame's `RING_POINT_BUDGET` points of rings last, then its box (ADR-0689).
 */
export function drawPeerSelections(
  context: PeerSelectionContext,
  shapes: readonly OverlayPeerSelection[],
  font: string,
  camera: Camera,
  screen: { readonly width: number; readonly height: number },
  breath = 1,
): void {
  if (shapes.length === 0) return;
  const breathing = Number.isFinite(breath) ? Math.min(1, Math.max(0, breath)) : 1;
  context.lineWidth = PEER_OUTLINE_WIDTH;
  let left = RING_POINT_BUDGET;
  for (const shape of shapes) {
    // The rings faint, so the block reads through them; the chip opaque, so the name reads.
    const agent = shape.agent === true;
    context.globalAlpha = PEER_SELECTION_ALPHA * (agent ? breathing : 1);
    context.strokeStyle = cssHex(shape.color);
    context.lineWidth = PEER_OUTLINE_WIDTH;
    for (const outline of shape.outlines) {
      left -= strokePeerOutline(context, outline, camera, left);
    }
    if (shape.box !== null) {
      const rect = ringRect(shape.box, 1, camera);
      context.strokeRect(rect.x, rect.y, rect.w, rect.h);
    }
    context.globalAlpha = 1;
    const width = namePillWidth(shape.label, font, agent);
    const pill = peerPillRect(shape, width, camera, screen);
    drawNamePill(context, { x: pill.x, y: pill.y, width }, {
      label: shape.label,
      color: shape.color,
      agent,
    }, font);
  }
}
