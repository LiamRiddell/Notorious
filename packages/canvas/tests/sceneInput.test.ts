/**
 * @module
 * Tests for the gesture engine in ../src/sceneInput.ts. A fake InputHost keeps a map of
 * rectangles with kinds and parents, answers hit tests with the real selection geometry and
 * the real SnapTargets, applies commits to its own blocks and logs every intent the gestures
 * hand to it, so each test reads as a list of what the app was asked to do.
 */
import "#sticky-drawing";
import "./frameStandInJoined.ts";
import "./strokeStandIn.ts";
import { baselineHeight } from "../src/baselineSnapping.ts";
import { addTools, isAddTool } from "../src/addTools.ts";
import { definitionOf, KNOWN_KINDS } from "./knownKinds.ts";
import { containsPoint, segmentDistance } from "@notorious/common";
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
} from "#test-kit";
import {
  type Camera,
  MAX_ZOOM,
  overlaps,
  type Point,
  type Rect,
  screenToBoard,
} from "../src/camera.ts";
import {
  BLOCK_DEFINITIONS,
  blockDefinition,
  type ConnectorAnchor,
  type ConnectorTarget,
  isBlockKind,
  type LassoLoop,
  MAX_LASSO_POINTS,
  type StrokePoint,
} from "@notorious/model/blocks";
import { drawingOf, joinBlockDrawings } from "../src/blocks/registry.ts";
import { FALLBACK_DRAWING } from "../src/blocks/drawing.ts";
import { CONNECT_EDGE_PIXELS, dotAt, nearDots } from "../src/connectionDots.ts";
import { type BlockRules, gripHolds, offeredHandle, rulesOf } from "../src/blocks/rules.ts";
import {
  CLICK_LINE,
  COMMENT_CURSOR,
  type ConnectorEnds,
  type Decorations,
  DRAG_THRESHOLD,
  EDGE_SPEED,
  EDGE_ZONE,
  edgePanSpeed,
  edgesOf,
  ERASER_CURSOR,
  type InputHost,
  LASSO_STEP,
  lassoChanged,
  type LassoTaken,
  type LeftOut,
  type LinePreview,
  lockableTool,
  LONG_PRESS_MS,
  MAX_INK_SAMPLES,
  type Modifiers,
  NO_DECORATIONS,
  NO_MODIFIERS,
  type PointerKind,
  pointerKindOf,
  type PreviewPlace,
  type ReconnectPreview,
  type Reshape,
  SceneInput,
  toGrid,
  type Tool,
  toolAfterPlacing,
  TOUCH_DRAG_THRESHOLD,
} from "../src/sceneInput.ts";
import { keptRatio, scaleBox, scaledTypeSize } from "../src/resizeScaling.ts";
import {
  boundsOf,
  type Handle,
  handleAt,
  handlePoints,
  HANDLES,
  type MarqueeCandidate,
} from "../src/selectionGeometry.ts";
import { type SnapGuide, SnapTargets } from "../src/snapping.ts";
import { ROTATE_CURSOR, rotateHandlePoint } from "../src/rotateHandle.ts";
import { startsTurn } from "../src/rotateHandle.ts";
import type { GroupTurnTarget } from "../src/selectionRotation.ts";
import { defineBlock, GROUP, turnedBounds, turnPoint } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import {
  type SceneGesture,
  SelectionFrameReporter,
  selectionScreenRect,
} from "../src/selectionReport.ts";
import type { WheelInput } from "../src/wheel.ts";
import type { BendTarget } from "../src/bendInput.ts";
import type { ReactionPill } from "../src/reactionPills.ts";

/**
 * A stand-in for the stamp's definition, the stamps plugin's model part (ADR-0368), joined as the
 * app's composition joins the plugin's: a kind with no text that places one at every click.
 */
const STAND_IN_STAMP = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "stamp",
  noun: { bare: "stamp", indefinite: "a stamp", plural: "stamps" },
  fields: { title: "none", body: false, collapsible: false, target: false, stamp: true },
});
assertEquals(
  joinModelParts([{
    plugin: "stamps",
    release: "0.15.0",
    version: 1,
    blockKinds: ["stamp"],
    commands: { names: [], prefixes: [] },
    kinds: [STAND_IN_STAMP],
    migrations: [],
  }]),
  [],
);

/**
 * A stand-in for the shape's definition and drawing, the shapes plugin's (ADR-0368, ADR-0364
 * addendum), joined as the app's composition joins them: a card drawn by dragging a box, resized
 * freely down to 8 by 8, that turns and flips and is 200 square when placed with a click.
 */
const STAND_IN_SHAPE = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "shape",
  interaction: { ...BLOCK_DEFINITIONS.note.interaction, typing: "replace", drawToAdd: "box" },
  noun: { bare: "shape", indefinite: "a shape", plural: "shapes" },
  defaultSize: { w: 200, h: 200 },
  minimumSize: { w: 8, h: 8 },
  resize: "free",
  rotatable: true,
  flips: true,
  originalSize: () => ({ w: 200, h: 200 }),
  fields: { title: "none", body: true, collapsible: false, target: false },
});
assertEquals(
  joinModelParts([{
    plugin: "shapes",
    release: "0.15.0",
    version: 1,
    blockKinds: ["shape"],
    commands: { names: [], prefixes: [] },
    kinds: [STAND_IN_SHAPE],
    migrations: [],
  }]),
  [],
);
assertEquals(
  joinBlockDrawings([Object.freeze({
    ...FALLBACK_DRAWING,
    kind: "shape",
    clickEdits: true,
    addTool: Object.freeze({ cursor: "crosshair" }),
  })]),
  [],
);
/**
 * One block of the fake board: where it is drawn, what kind it is and the frame holding it.
 */
interface FakeBlock {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /**
   * How far it is turned, in degrees (ADR-0104); not turned when left out.
   */
  readonly rotation?: number;
  /**
   * A kind's name: one the protocol lists, the test-only `hologram`, or any other text.
   */
  readonly kind: string;
  readonly parent?: string;
  /**
   * A text block's type size; 24 when left out.
   */
  readonly fontSize?: number;
  /**
   * The height a note's content needs, as its card measured it (ADR-0087); unknown when left out.
   */
  readonly content?: number;
  /**
   * Whether the block is folded to its header.
   */
  readonly collapsed?: boolean;
  /**
   * A text block's first baseline and, with more lines, its last, each below its top (#1877).
   */
  readonly baseline?: { readonly first: number; readonly last?: number };
}

/**
 * A fourth kind that exists only in these tests, to prove the gestures follow a kind's rules
 * rather than its name: a card that keeps its proportions, is at least 30 by 30, is selected by
 * a marquee only when held completely, and never joins a frame.
 */
const HOLOGRAM_RULES: BlockRules = Object.freeze({
  layer: 1,
  marquee: "contain",
  minimumSize: Object.freeze({ w: 30, h: 30 }),
  resize: "keep-ratio",
  dots: "hover",
  hoverOutline: true,
  cornersOnly: false,
  joinsFrames: false,
  canContain: false,
  clickEdits: true,
  grip: null,
  addDrag: null,
  addCursor: "crosshair",
  rotatable: false,
  gathers: false,
  selectionOffset: "inset",
  selectionRadius: 0,
});

/**
 * The rules of a kind as the scene resolves them, with the test-only `hologram` beside the real
 * kinds and the fallback's for any other name.
 */
function rulesFor(kind: string): BlockRules {
  if (kind === "hologram") return HOLOGRAM_RULES;
  return rulesOf(blockDefinition(kind), drawingOf(kind));
}

/**
 * The size of the fake board on screen, in pixels.
 */
const VIEWPORT = { width: 800, height: 600 };

/**
 * Shift held alone.
 */
const SHIFT: Modifiers = { shift: true, alt: false, command: false };

/**
 * Ctrl (Command on macOS) held alone.
 */
const COMMAND: Modifiers = { shift: false, alt: false, command: true };

/**
 * Alt held alone.
 */
const ALT: Modifiers = { shift: false, alt: true, command: false };

/**
 * What the fake host recorded while the gestures ran.
 */
interface Records {
  /**
   * Every intent, as text: selections, commits, creations, connections, edits and menus.
   */
  readonly log: string[];
  readonly previews: (ReadonlyMap<string, PreviewPlace> | null)[];
  /**
   * Every set of copies an Alt drag showed, or null when they were cleared.
   */
  readonly copies: (ReadonlyMap<string, Rect> | null)[];
  readonly decorations: Decorations[];
  readonly cursors: string[];
  readonly pointers: (Point | null)[];
  readonly connectorPreviews: (LinePreview | null)[];
  /**
   * Every edit asked for, with the board point the caret goes nearest.
   */
  readonly edits: { readonly id: string; readonly at: Point }[];
  /**
   * Every number handed to a commit, a creation or the camera that was not finite.
   */
  readonly nonFinite: string[];
  /**
   * Every gesture start (its kind) and end (null) the app was told of, oldest first.
   */
  readonly gestures: (SceneGesture | null)[];
}

/**
 * The state the fake host keeps between calls.
 */
interface HostState {
  /**
   * What each read of the selection's handle asked: true for a hover, which hit tests the handles
   * as last drawn, false for a press (#3212).
   */
  handleReads?: boolean[];
  camera: Camera;
  tool: Tool;
  /**
   * Whether the tool stays after a placement (#175).
   */
  toolLocked?: boolean;
  selection: readonly string[];
  /**
   * Who holds a lock on each locked block: another person or an agent.
   */
  readonly locks: Map<string, string>;
  /**
   * The blocks locked in place (#136).
   */
  readonly lockedInPlace: Set<string>;
  /**
   * The grid a moved block's corner snaps to, in board units, or 0 when it is off.
   */
  grid: number;
  /**
   * The size a click with the add tool places from the pointer (a frame preset, #86), or null.
   */
  placeSize?: {
    readonly w: number;
    readonly h: number;
    readonly centered?: boolean;
    readonly fill?: number;
  } | null;
  /**
   * The connectors as straight lines between two board points, and those selected (#44).
   */
  readonly lines: Map<string, readonly [Point, Point]>;
  connectors: readonly string[];
  /**
   * The blocks at each connector's ends, for dragging an end (#48).
   */
  readonly ends: Map<string, ConnectorEnds>;
  /**
   * The block under the pointer, which shows its connection dots (#113), or null.
   */
  hover: string | null;
  /**
   * The bend handle a press at a point grabs, as the scene answers it (#102), or none.
   */
  bendAt?: (point: Point) => BendTarget | undefined;
}

/**
 * A fake scene: the host the gestures drive, the engine itself and what it recorded.
 */
interface FakeScene extends Records {
  readonly host: InputHost;
  readonly input: SceneInput;
  readonly blocks: Map<string, FakeBlock>;
  readonly state: HostState;
}

/**
 * Records `label` when any of `numbers` is not finite.
 */
function checkFinite(records: Records, label: string, numbers: readonly number[]): void {
  if (numbers.some((value) => !Number.isFinite(value))) records.nonFinite.push(label);
}

/**
 * The block a press acts on: the topmost card under the point, or a frame by its grip (its name
 * band or its border), read from the frame's real drawing at the zoom. The inside of a frame is
 * board, as in the real scene.
 */
function targetAt(
  blocks: ReadonlyMap<string, FakeBlock>,
  point: Point,
  zoom = 1,
  edgePixels = 0,
): string | undefined {
  const ids = [...blocks.keys()].reverse();
  const card = ids.find((id) => {
    const block = blocks.get(id);
    // A group is never hit, as in the real scene, which keeps it out of the index (ADR-0126).
    return block !== undefined && block.kind !== "frame" && block.kind !== GROUP.kind &&
      containsPoint(block, point);
  });
  if (card !== undefined) return card;
  const base = rulesFor("frame").grip;
  const grip = base === null ? null : { ...base, edge: Math.max(base.edge, edgePixels) };
  return ids.find((id) => {
    const block = blocks.get(id);
    return block?.kind === "frame" && grip !== null && gripHolds(grip, block, point, zoom);
  });
}

/**
 * Whether a frame of the fake board holds any block.
 */
function holds(blocks: ReadonlyMap<string, FakeBlock>, id: string): boolean {
  for (const block of blocks.values()) if (block.parent === id) return true;
  return false;
}

/**
 * The innermost frame holding the point, leaving out `except`.
 */
function frameAt(
  blocks: ReadonlyMap<string, FakeBlock>,
  point: Point,
  except: LeftOut,
): string | undefined {
  let found: { id: string; area: number } | undefined;
  for (const [id, block] of blocks) {
    if (except.has(id) || block.kind !== "frame" || !containsPoint(block, point)) continue;
    const area = block.w * block.h;
    if (found === undefined || area < found.area) found = { id, area };
  }
  return found?.id;
}

/**
 * The blocks and everything inside the frames among them, at any depth.
 */
function withContents(blocks: ReadonlyMap<string, FakeBlock>, ids: readonly string[]): string[] {
  const result = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, block] of blocks) {
      if (block.parent !== undefined && result.has(block.parent) && !result.has(id)) {
        result.add(id);
        grew = true;
      }
    }
  }
  return [...result];
}

/**
 * The rectangle of a block, or undefined when the block is gone.
 */
function rectOf(blocks: ReadonlyMap<string, FakeBlock>, id: string): Rect | undefined {
  const block = blocks.get(id);
  return block === undefined ? undefined : { x: block.x, y: block.y, w: block.w, h: block.h };
}

/**
 * The rotate handle of a block that turns, selected alone, as the scene answers it (#97), and the
 * turns the gestures ask for, written into the log.
 */
function rotateQueries(
  blocks: ReadonlyMap<string, FakeBlock>,
  state: HostState,
  records: Records,
): Pick<
  InputHost,
  | "rotateTarget"
  | "rotationOf"
  | "previewRotation"
  | "commitRotate"
  | "rotateGroupTarget"
  | "commitRotateGroup"
> {
  return {
    rotateGroupTarget: (point) => groupTargetAt(blocks, state, point),
    commitRotateGroup: (turn) => {
      const moves = turn.moves.map(({ id, x, y }) => `${id}@${x},${y}`).join(" ");
      const turns = turn.turns.map(({ id, rotation }) => `${id}:${rotation}`).join(" ");
      records.log.push(`rotate group moves ${moves} turns ${turns}`);
    },
    rotateTarget: (point) => {
      const [only] = state.selection;
      const found = only === undefined || state.selection.length !== 1
        ? undefined
        : blocks.get(only);
      if (only === undefined || found === undefined || state.lockedInPlace.has(only)) {
        return undefined;
      }
      if (!rulesFor(found.kind).rotatable) return undefined;
      return startsTurn(found, found.rotation ?? 0, point, state.camera.zoom) ? only : undefined;
    },
    rotationOf: (id) => blocks.get(id)?.rotation ?? 0,
    previewRotation: (id, degrees) => records.log.push(`turn ${id} ${degrees ?? "back"}`),
    commitRotate: (id, degrees) => records.log.push(`rotate ${id} ${degrees}`),
  };
}

/**
 * What a press at `point` turns together, as the scene answers it (#103): several blocks
 * selected, the outermost of them none locked in place and one at least of a kind that turns, and
 * the point on the rotate handle of their box or just outside one of its corners.
 */
function groupTargetAt(
  blocks: ReadonlyMap<string, FakeBlock>,
  state: HostState,
  point: Point,
): GroupTurnTarget | undefined {
  if (state.selection.length < 2) return undefined;
  const selected = new Set(state.selection);
  const inside = (id: string) => {
    let parent = blocks.get(id)?.parent;
    while (parent !== undefined) {
      if (selected.has(parent)) return true;
      parent = blocks.get(parent)?.parent;
    }
    return false;
  };
  const ids = state.selection.filter((id) => !inside(id));
  if (ids.some((id) => state.lockedInPlace.has(id))) return undefined;
  if (!ids.some((id) => rulesFor(blocks.get(id)?.kind ?? "").rotatable)) return undefined;
  const box = boundsOf(state.selection.flatMap((id) => {
    const rect = rectOf(blocks, id);
    return rect === undefined ? [] : [turnedBounds(rect, blocks.get(id)?.rotation ?? 0)];
  }));
  if (box === undefined || !startsTurn(box, 0, point, state.camera.zoom)) return undefined;
  return { ids, center: { x: box.x + box.w / 2, y: box.y + box.h / 2 } };
}

/**
 * The parts of the host that read the board: hit tests, rectangles, candidates and snapping.
 */
function boardQueries(
  blocks: Map<string, FakeBlock>,
  state: HostState,
): Pick<
  InputHost,
  | "target"
  | "connectTarget"
  | "frameAt"
  | "holdsBlocks"
  | "handle"
  | "moving"
  | "rect"
  | "rules"
  | "kindRules"
  | "typeScale"
  | "contentHeight"
  | "candidates"
  | "snapTargets"
  | "baselineOf"
  | "baselineOffsetOf"
  | "placeSize"
  | "parentOf"
> {
  return {
    target: (point) => targetAt(blocks, point, state.camera.zoom),
    connectTarget: (point) => targetAt(blocks, point, state.camera.zoom, CONNECT_EDGE_PIXELS),
    parentOf: (id) => blocks.get(id)?.parent ?? null,
    // Only the frame tool places a preset's size, when a test gives one (#86).
    placeSize: (kind) => kind === "frame" || kind === "sticky" ? state.placeSize ?? null : null,
    frameAt: (point, except) => frameAt(blocks, point, except),
    holdsBlocks: (id) => holds(blocks, id),
    handle: (point, asDrawn) => {
      state.handleReads?.push(asDrawn === true);
      if (state.tool !== "select") return undefined;
      // Several blocks share one box, a turned one by the box it covers, as the scene draws it.
      const group = state.selection.length > 1;
      const rects = state.selection.flatMap((id) => {
        const rect = rectOf(blocks, id);
        if (rect === undefined) return [];
        return group ? [turnedBounds(rect, blocks.get(id)?.rotation ?? 0)] : [rect];
      });
      const bounds = boundsOf(rects);
      return bounds === undefined ? undefined : handleAt(bounds, point, state.camera.zoom);
    },
    moving: (ids) => withContents(blocks, ids),
    rect: (id) => rectOf(blocks, id),
    rules: (id) => {
      const block = blocks.get(id);
      return block === undefined ? undefined : rulesFor(block.kind);
    },
    kindRules: (kind) => rulesFor(kind),
    typeScale: (id) => {
      const block = blocks.get(id);
      if (block === undefined || rulesFor(block.kind).resize !== "width-or-scale") return;
      return { size: block.fontSize ?? 24, smallest: 1, largest: 1000 };
    },
    contentHeight: (id) => {
      const block = blocks.get(id);
      return block?.collapsed === true ? undefined : block?.content;
    },
    *candidates(area): Iterable<MarqueeCandidate> {
      for (const [id, block] of blocks) {
        const rect = { x: block.x, y: block.y, w: block.w, h: block.h };
        if (block.kind !== GROUP.kind && overlaps(area, rect)) {
          yield { id, rect, rule: rulesFor(block.kind).marquee };
        }
      }
    },
    snapTargets: (excluding) => {
      const ids = [...blocks.keys()].filter((id) => !excluding.has(id));
      const baselines = ids.flatMap((id) => {
        const rect = rectOf(blocks, id);
        const lines = blocks.get(id)?.baseline;
        if (rect === undefined || lines === undefined) return [];
        const upright = turnedBounds(rect, blocks.get(id)?.rotation ?? 0);
        return [lines.first, ...(lines.last === undefined ? [] : [lines.last])].flatMap((offset) =>
          baselineHeight(rect, blocks.get(id)?.rotation ?? 0, offset) ?? []
        ).map((y) => ({ y, from: upright.x, to: upright.x + upright.w }));
      });
      return new SnapTargets(ids.flatMap((id) => rectOf(blocks, id) ?? []), baselines);
    },
    baselineOf: (id) => {
      const rect = rectOf(blocks, id);
      const first = blocks.get(id)?.baseline?.first;
      if (rect === undefined || first === undefined) return undefined;
      return baselineHeight(rect, blocks.get(id)?.rotation ?? 0, first) ?? undefined;
    },
    baselineOffsetOf: (id) =>
      (blocks.get(id)?.rotation ?? 0) % 360 === 0 ? blocks.get(id)?.baseline?.first : undefined,
  };
}

/**
 * The parts of the host that commit: each logs its intent and applies it to the fake board.
 */
function boardCommits(
  blocks: Map<string, FakeBlock>,
  records: Records,
): Pick<
  InputHost,
  "commitMove" | "commitNudge" | "commitDuplicate" | "commitReshape" | "create" | "connect" | "edit"
> {
  // Each commit logs its intent, records numbers that are not finite and applies itself, so a
  // later gesture sees the board the app would have after it.
  return {
    commitMove: (moves) => {
      records.log.push(`move ${moves.map((move) => `${move.id}@${move.x},${move.y}`).join(" ")}`);
      for (const move of moves) {
        checkFinite(records, `move ${move.id}`, [move.x, move.y]);
        const block = blocks.get(move.id);
        if (block !== undefined) blocks.set(move.id, { ...block, x: move.x, y: move.y });
      }
    },
    commitNudge: (moves) => {
      records.log.push(`nudge ${moves.map((move) => `${move.id}@${move.x},${move.y}`).join(" ")}`);
      for (const move of moves) {
        checkFinite(records, `nudge ${move.id}`, [move.x, move.y]);
        const block = blocks.get(move.id);
        if (block !== undefined) blocks.set(move.id, { ...block, x: move.x, y: move.y });
      }
    },
    commitDuplicate: (ids, offset) => {
      records.log.push(`duplicate ${ids.join(",")} by ${offset.x},${offset.y}`);
      checkFinite(records, "duplicate", [offset.x, offset.y]);
    },
    commitReshape: (changes: readonly Reshape[]) => {
      const text = changes.map((change) => {
        const scale = change.scale === undefined
          ? ""
          : ` scale ${change.scale.factor} ${change.scale.handle}${
            change.scale.fromCenter ? " center" : ""
          }`;
        const fixed = change.fixesWidth === true ? " fixed" : "";
        return `${change.id} ${change.x},${change.y} ${change.w}x${change.h}${scale}${fixed}`;
      });
      records.log.push(`reshape ${text.join(" ")}`);
      for (const change of changes) {
        checkFinite(records, `reshape ${change.id}`, [change.x, change.y, change.w, change.h]);
        const block = blocks.get(change.id);
        if (block !== undefined) blocks.set(change.id, { ...block, ...change });
      }
    },
    create: (kind, point, width, height) => {
      const drawn = `${width === undefined ? "" : ` w${width}`}${
        height === undefined ? "" : ` h${height}`
      }`;
      records.log.push(`create ${kind} ${point.x},${point.y}${drawn}`);
      checkFinite(records, `create ${kind}`, [point.x, point.y, width ?? 0, height ?? 0]);
    },
    connect: (from, to, anchors) => {
      const ends = `${JSON.stringify(anchors.fromAnchor)}>${JSON.stringify(anchors.toAnchor)}`;
      logEnd(records, `connect ${endText(from)}>${endText(to)} ${ends}`, to);
    },
    edit: (id, at) => {
      records.log.push(`edit ${id}`);
      records.edits.push({ id, at });
      checkFinite(records, `edit ${id}`, [at.x, at.y]);
    },
  };
}

/**
 * The bend part of the fake host (#102): the handle a press grabs, and a log line for each preview
 * and each bend the input asks for.
 */
function bendHost(state: HostState, log: string[]) {
  return {
    bendHandleAt: (point: Point) => (state.tool === "select" ? state.bendAt?.(point) : undefined),
    previewBend: (preview: { connector: string; points: readonly unknown[] } | null) =>
      log.push(
        preview === null
          ? "bend preview off"
          : `bend preview ${preview.connector} ${JSON.stringify(preview.points)}`,
      ),
    bend: (id: string, points: readonly unknown[]) =>
      log.push(`bend ${id} ${JSON.stringify(points)}`),
  };
}

/**
 * The hit tests for lines: a line under the pointer, and a selected line's end handle.
 */
function lineHits(
  blocks: ReadonlyMap<string, FakeBlock>,
  state: HostState,
): Pick<InputHost, "connectorAt" | "endHandleAt"> {
  return {
    // A line is taken within 6 screen pixels, under no block, as the scene takes one (#44).
    connectorAt: (point) => {
      const over = [...blocks.values()].some((block) =>
        block.kind !== "frame" && containsPoint(block, point)
      );
      if (over) return undefined;
      const reach = 6 / state.camera.zoom;
      for (const [id, [start, end]] of state.lines) {
        if (segmentDistance(point.x, point.y, start.x, start.y, end.x, end.y) <= reach) return id;
      }
      return undefined;
    },
    // A selected line's end handle is taken within 6 screen pixels of the end (#48).
    endHandleAt: (point) => {
      for (const id of state.connectors) {
        const [start, end] = state.lines.get(id) ?? [];
        for (const [name, at] of [["from", start], ["to", end]] as const) {
          if (at !== undefined && Math.hypot(at.x - point.x, at.y - point.y) <= 6) {
            return { connector: id, end: name };
          }
        }
      }
      return undefined;
    },
  };
}

/**
 * A fake scene over `entries`, with the camera at the origin, zoom 1 and the select tool.
 */
function fakeScene(entries: readonly (readonly [string, FakeBlock])[] = []): FakeScene {
  const blocks = new Map<string, FakeBlock>(entries);
  const state: HostState = {
    camera: { x: 0, y: 0, zoom: 1 },
    tool: "select",
    selection: [],
    locks: new Map(),
    lockedInPlace: new Set(),
    grid: 0,
    lines: new Map(),
    connectors: [],
    ends: new Map(),
    hover: null,
  };
  const records: Records = {
    log: [],
    previews: [],
    copies: [],
    decorations: [],
    cursors: [],
    pointers: [],
    connectorPreviews: [],
    edits: [],
    nonFinite: [],
    gestures: [],
  };
  // The host keeps its state in `state`, writes what the gestures ask for into `records` and
  // answers hit tests from `blocks` with the real geometry.
  const host: InputHost = {
    camera: () => state.camera,
    setCamera: (camera) => {
      checkFinite(records, "camera", [camera.x, camera.y, camera.zoom]);
      state.camera = camera;
    },
    zoomSmoothly: (screen, factor) => records.log.push(`zoom ${screen.x},${screen.y} ${factor}`),
    viewport: () => VIEWPORT,
    tool: () => state.tool,
    setTool: (tool) => (state.tool = tool),
    placed: () => void (state.tool = toolAfterPlacing(state.tool, state.toolLocked === true)),
    selection: () => state.selection,
    selected: (id) => state.selection.includes(id),
    select: (ids) => {
      state.selection = [...ids];
      records.log.push(`select ${ids.join(",")}`);
    },
    showSelection: (ids) => {
      state.selection = [...ids];
      records.log.push(`show ${ids.join(",")}`);
    },
    lockedBy: (id) => state.locks.get(id),
    locked: (id) => state.lockedInPlace.has(id),
    gridSize: () => state.grid,
    preview: (positions) => records.previews.push(positions === null ? null : new Map(positions)),
    previewCopies: (positions) =>
      records.copies.push(positions === null ? null : new Map(positions)),
    previewConnector: (line) => records.connectorPreviews.push(line),
    // A dot of the hovered or selected block, as the scene answers it (#113).
    dotAt: (point) => {
      for (const id of [state.hover, ...state.selection.slice(0, 1)]) {
        const found = id === null || id === undefined ? undefined : blocks.get(id);
        const side = found === undefined ? undefined : dotAt(found, point, state.camera.zoom);
        if (id !== null && id !== undefined && side !== undefined) return { block: id, side };
      }
      return undefined;
    },
    decorate: (decorations) => records.decorations.push(decorations),
    setCursor: (cursor) => records.cursors.push(cursor),
    contextMenu: (_screen, id, connector) =>
      records.log.push(`menu ${connector === undefined ? id ?? "board" : `line ${connector}`}`),
    ...lineHits(blocks, state),
    connectorSelection: () => state.connectors,
    selectConnectors: (ids, tell = true) => {
      state.connectors = [...ids];
      records.log.push(`${tell ? "lines" : "show lines"} ${ids.join(",")}`);
    },
    connectorEnds: (id) => state.ends.get(id),
    outlined: (id) => {
      const found = blocks.get(id);
      return found === undefined ? undefined : { ...found };
    },
    previewReconnect: (preview) => records.log.push(previewText(preview)),
    ...bendHost(state, records.log),
    dropLine: (from, anchor, point, screen) => logDrop(records, from, anchor, point, screen),
    quickCreate: (block, side) => records.log.push(`quick ${block} ${side}`),
    reconnect: (id, end, to, anchor) =>
      logEnd(records, `reconnect ${id} ${end} ${endText(to)} ${JSON.stringify(anchor)}`, to),
    removeConnector: (id) => records.log.push(`remove ${id}`),
    connectorsIn: (area) =>
      [...state.lines].filter(([, ends]) => ends.every((point) => containsPoint(area, point))).map((
        [id],
      ) => id),
    pointer: (point) => records.pointers.push(point),
    gesture: (kind) => records.gestures.push(kind),
    ...rotateQueries(blocks, state, records),
    ...boardQueries(blocks, state),
    ...boardCommits(blocks, records),
  };
  return { ...records, host, input: new SceneInput(host), blocks, state };
}

/**
 * A note, sticky or frame block.
 */
function block(
  kind: string,
  x: number,
  y: number,
  w: number,
  h: number,
  parent?: string,
): FakeBlock {
  return parent === undefined ? { kind, x, y, w, h } : { kind, x, y, w, h, parent };
}

/**
 * A left button press and release at one point.
 */
function click(input: SceneInput, at: Point, modifiers: Modifiers = NO_MODIFIERS): void {
  input.down(at, 0, modifiers);
  input.up(at, modifiers);
}

/**
 * A double click as the browser sends it: two clicks at a point, then the double click.
 */
function doubleClick(input: SceneInput, at: Point): void {
  click(input, at);
  click(input, at);
  input.doubleClick(at);
}

/**
 * A left button drag from one point to another, released there.
 */
function drag(
  input: SceneInput,
  from: Point,
  to: Point,
  modifiers: Modifiers = NO_MODIFIERS,
): void {
  input.down(from, 0, modifiers);
  input.move(to, modifiers);
  input.up(to, modifiers);
}

/**
 * The last preview drawn, or undefined when there was none.
 */
function lastPreview(scene: FakeScene): ReadonlyMap<string, PreviewPlace> | null | undefined {
  return scene.previews.at(-1);
}

/**
 * The last decorations drawn, or NO_DECORATIONS when there were none.
 */
function lastDecorations(scene: FakeScene): Decorations {
  return scene.decorations.at(-1) ?? NO_DECORATIONS;
}

/**
 * The commits in the log: moves and reshapes.
 */
function commits(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("move") || line.startsWith("reshape"));
}

/**
 * A wheel event with no modifier, in pixels, at time 0, changed by `fields`.
 */
function wheelInput(fields: Partial<WheelInput>): WheelInput {
  return {
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    time: 0,
    ...fields,
  };
}

/**
 * Throws unless the last decorations draw no marquee, no guides and no drop target.
 */
function assertGestureDecorationsCleared(scene: FakeScene): void {
  const decorations = lastDecorations(scene);
  assertEquals(decorations.marquee, null);
  assertEquals(decorations.guides, []);
  assertEquals(decorations.dropTarget, null);
}

Deno.test("scene input: edge pan speed rises towards each edge of the axis", () => {
  assertEquals(edgePanSpeed(400, 800), 0);
  assertEquals(edgePanSpeed(0, 800), -EDGE_SPEED);
  assertAlmostEquals(edgePanSpeed(EDGE_ZONE / 2, 800), -EDGE_SPEED / 2);
  assertEquals(edgePanSpeed(EDGE_ZONE, 800), 0);
  assertEquals(edgePanSpeed(800, 800), EDGE_SPEED);
  assertAlmostEquals(edgePanSpeed(800 - EDGE_ZONE / 2, 800), EDGE_SPEED / 2);
  assertEquals(edgePanSpeed(800 - EDGE_ZONE, 800), 0);
});

Deno.test("scene input: edge pan speed is held at full speed beyond the board", () => {
  assertEquals(edgePanSpeed(-100, 800), -EDGE_SPEED);
  assertEquals(edgePanSpeed(5000, 800), EDGE_SPEED);
  assertEquals(edgePanSpeed(-Number.MAX_VALUE, 800), -EDGE_SPEED);
  assertEquals(edgePanSpeed(Number.MAX_VALUE, 800), EDGE_SPEED);
});

Deno.test("scene input: edge pan speed is zero on an axis too small for two edge zones", () => {
  assertEquals(edgePanSpeed(0, EDGE_ZONE * 2), 0);
  assertEquals(edgePanSpeed(0, EDGE_ZONE * 2 + 1), -EDGE_SPEED);
  assertEquals(edgePanSpeed(0, 0), 0);
  assertEquals(edgePanSpeed(0, -800), 0);
});

Deno.test("scene input: edge pan speed is finite and bounded for every numeric edge", () => {
  for (const position of NUMERIC_EDGES) {
    for (const size of NUMERIC_EDGES) {
      const speed = edgePanSpeed(position, size);
      assert(Number.isFinite(speed), `speed for ${position} on ${size}`);
      assert(Math.abs(speed) <= EDGE_SPEED, `speed for ${position} on ${size}`);
    }
  }
  assertEquals(edgePanSpeed(Number.NaN, 800), 0);
  assertEquals(edgePanSpeed(Number.POSITIVE_INFINITY, 800), 0);
  assertEquals(edgePanSpeed(Number.NEGATIVE_INFINITY, 800), 0);
  assertEquals(edgePanSpeed(10, Number.POSITIVE_INFINITY), 0);
  assertEquals(edgePanSpeed(10, Number.NaN), 0);
});

Deno.test("scene input: toGrid rounds to the nearest multiple of the grid", () => {
  assertEquals(toGrid(13, 10), 10);
  assertEquals(toGrid(15, 10), 20);
  assertEquals(toGrid(-16, 10), -20);
  assertEquals(toGrid(0.3, 0.5), 0.5);
  assertEquals(toGrid(40, 10), 40);
});

Deno.test("scene input: toGrid leaves the value alone for a grid that is not usable", () => {
  for (const grid of [0, -0, -10, Number.NaN, Number.POSITIVE_INFINITY, -Infinity]) {
    assertEquals(toGrid(13, grid), 13, String(grid));
  }
  assert(Number.isNaN(toGrid(Number.NaN, 10)));
  assertEquals(toGrid(Number.POSITIVE_INFINITY, 10), Number.POSITIVE_INFINITY);
});

// Regression, now fixed: toGrid (packages/canvas/src/sceneInput.ts:293-296) divides before it rounds, so a
// finite value on a finite, positive grid can overflow: toGrid(Number.MAX_VALUE,
// Number.MIN_VALUE) is Infinity, not a finite multiple or the value itself, although the
// function documents that it gives back `value` when it cannot use the grid.
Deno.test("scene input: toGrid gives a finite result for every finite value and grid", {}, () => {
  for (const value of NUMERIC_EDGES.filter(Number.isFinite)) {
    for (const grid of NUMERIC_EDGES.filter((number) => Number.isFinite(number) && number > 0)) {
      assert(Number.isFinite(toGrid(value, grid)), `${value} on ${grid}`);
    }
  }
});

Deno.test("scene input: each handle drags the edges it names", () => {
  const expected: Record<Handle, [boolean, boolean, boolean, boolean]> = {
    nw: [true, false, true, false],
    "n": [false, false, true, false],
    ne: [false, true, true, false],
    "e": [false, true, false, false],
    se: [false, true, false, true],
    "s": [false, false, false, true],
    sw: [true, false, false, true],
    "w": [true, false, false, false],
  };
  for (const handle of HANDLES) {
    const [left, right, top, bottom] = expected[handle];
    assertEquals(edgesOf(handle), { left, right, top, bottom }, handle);
  }
});

Deno.test("scene input: a name that is not a handle drags no edge it does not name", () => {
  // Names that are not handles go around the types, as a stale pointer's could.
  const edgesOfName = (name: string) => Reflect.apply(edgesOf, undefined, [name]);
  assertEquals(edgesOfName(""), { left: false, right: false, top: false, bottom: false });
  for (const name of PROTOTYPE_WORDS) {
    const edges: ReturnType<typeof edgesOf> = edgesOfName(name);
    assertEquals(Object.keys(edges).sort(), ["bottom", "left", "right", "top"], name);
    assert(Object.values(edges).every((value) => typeof value === "boolean"), name);
  }
  assertEquals(edgesOfName("__proto__"), {
    left: false,
    right: false,
    top: false,
    bottom: false,
  });
});

Deno.test("scene input: the smallest sizes suit each kind and every add tool is a kind", () => {
  assertEquals(rulesFor("note").minimumSize, { w: 160, h: 40 });
  assertEquals(rulesFor("sticky").minimumSize, { w: 80, h: 40 });
  assertEquals(rulesFor("frame").minimumSize, { w: 80, h: 80 });
  for (const kind of KNOWN_KINDS) {
    const size = rulesFor(kind).minimumSize;
    assert(Number.isFinite(size.w) && size.w >= 1);
    assert(Number.isFinite(size.h) && size.h >= 1);
  }
  assert(Object.isFrozen(NO_MODIFIERS));
  assert(Object.isFrozen(NO_DECORATIONS));
  // The stamp's tool adds once its definition, the stamps plugin's model part, joins (ADR-0368).
  assertEquals([...addTools()].sort(), [
    "frame",
    "note",
    "shape",
    "stamp",
    "sticky",
    "stroke",
    "textBlock",
  ]);
  for (const tool of addTools()) assert(isBlockKind(tool) && isAddTool(tool), tool);
  assert(isAddTool("stamp"));
  assertFalse(isAddTool("image"));
  for (const word of PROTOTYPE_WORDS) assertFalse(isAddTool(word), word);
});

// Regression, now fixed: MIN_SIZES and NO_DECORATIONS (packages/canvas/src/sceneInput.ts:75-80 and :116-121)
// are frozen only one level deep. The per kind size objects and the shared `guides` array
// stay writable at run time, so one caller that writes `MIN_SIZES.note.w = 1` or pushes onto
// `NO_DECORATIONS.guides` changes the minimum sizes and the "nothing drawn" decorations for
// every board in the app.
Deno.test(
  "scene input: the shared constants cannot be changed at run time",
  {},
  () => {
    for (const kind of KNOWN_KINDS) assert(Object.isFrozen(rulesFor(kind).minimumSize));
    assert(Object.isFrozen(NO_DECORATIONS.guides));
  },
);

Deno.test("scene input: a click selects, Shift and Ctrl toggle, the empty board clears", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 200, 0, 100, 100)],
  ]);
  const { input } = scene;
  click(input, { x: 50, y: 50 });
  click(input, { x: 250, y: 50 }, SHIFT);
  click(input, { x: 50, y: 50 }, COMMAND);
  click(input, { x: 50, y: 50 }, COMMAND);
  click(input, { x: 500, y: 500 }, SHIFT);
  click(input, { x: 500, y: 500 });
  assertEquals(scene.log, ["select a", "select a,b", "select b", "select b,a", "select "]);
  assertEquals(input.busy, false);
});

Deno.test("scene input: a click on one block of a selection selects only that block", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 200, 0, 100, 100)],
  ]);
  scene.state.selection = ["a", "b"];
  click(scene.input, { x: 50, y: 50 });
  assertEquals(scene.log, ["select a"]);
});

Deno.test("scene input: a press that travels less than the threshold is a click", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 10, y: 10 }, 0, NO_MODIFIERS);
  input.move({ x: 10 + DRAG_THRESHOLD - 1, y: 10 }, NO_MODIFIERS);
  input.up({ x: 10 + DRAG_THRESHOLD - 1, y: 10 }, NO_MODIFIERS);
  assertEquals(scene.log, ["select a"]);
  assertEquals(scene.previews, []);
});

Deno.test("scene input: a drag moves the selection and frame contents once, on release", () => {
  const scene = fakeScene([
    ["frame", block("frame", 0, 0, 400, 400)],
    ["inner", block("note", 50, 300, 100, 50, "frame")],
  ]);
  const { input } = scene;

  // The frame is pressed by its name band, above its top edge.
  input.down({ x: 10, y: -10 }, 0, NO_MODIFIERS);
  input.move({ x: 11, y: -10 }, NO_MODIFIERS);
  assertEquals(scene.previews, []);
  input.move({ x: 40.4, y: 9.6 }, NO_MODIFIERS);
  assertEquals(commits(scene), []);

  // The preview is unrounded; the commit is at whole units.
  const preview = lastPreview(scene);
  assert(preview !== null && preview !== undefined);
  assertAlmostEquals(preview.get("frame")?.x ?? Number.NaN, 30.4);
  assertAlmostEquals(preview.get("frame")?.y ?? Number.NaN, 19.6);
  assertAlmostEquals(preview.get("inner")?.x ?? Number.NaN, 80.4);
  assertAlmostEquals(preview.get("inner")?.y ?? Number.NaN, 319.6);
  input.up({ x: 40.4, y: 9.6 }, NO_MODIFIERS);
  assertEquals(scene.log, ["select frame", "move frame@30,20 inner@80,320"]);
  assertEquals(lastPreview(scene), null);
  assertGestureDecorationsCleared(scene);
});

Deno.test("scene input: a drag at another zoom moves by board units, not pixels", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  scene.state.camera = { x: -100, y: -50, zoom: 2 };
  // Board (50, 50) is screen (300, 200) at this camera.
  drag(scene.input, { x: 300, y: 200 }, { x: 360, y: 240 });
  assertEquals(commits(scene), ["move a@30,20"]);
});

Deno.test("scene input: a drag that ends where it started commits nothing", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 50 }, NO_MODIFIERS);
  input.move({ x: 50.2, y: 49.7 }, NO_MODIFIERS);
  input.up({ x: 50.2, y: 49.7 }, NO_MODIFIERS);
  assertEquals(commits(scene), []);
  assertEquals(lastPreview(scene), null);
});

Deno.test("scene input: dragging an unselected card with Shift adds it to the selection", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 300, 300, 100, 100)],
  ]);
  scene.state.selection = ["b"];
  scene.input.down({ x: 50, y: 50 }, 0, COMMAND);
  scene.input.move({ x: 70, y: 80 }, COMMAND);
  scene.input.up({ x: 70, y: 80 }, COMMAND);
  assertEquals(scene.log, ["select b,a", "move b@320,330 a@20,30"]);
});

Deno.test("scene input: Shift keeps a drag on the axis it moved along most", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  drag(scene.input, { x: 50, y: 50 }, { x: 90, y: 60 }, SHIFT);
  drag(scene.input, { x: 90, y: 50 }, { x: 95, y: 120 }, SHIFT);
  assertEquals(commits(scene), ["move a@40,0", "move a@40,70"]);
});

Deno.test("scene input: pressing Shift mid-drag locks the axis at once", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 60 }, NO_MODIFIERS);
  assertEquals(lastPreview(scene)?.get("a"), { x: 40, y: 10, w: 100, h: 100 });
  input.setModifiers(SHIFT);
  assertEquals(lastPreview(scene)?.get("a"), { x: 40, y: 0, w: 100, h: 100 });
  input.setModifiers(NO_MODIFIERS);
  assertEquals(lastPreview(scene)?.get("a"), { x: 40, y: 10, w: 100, h: 100 });
  input.setModifiers(SHIFT);
  input.up({ x: 90, y: 60 }, SHIFT);
  assertEquals(commits(scene), ["move a@40,0"]);
});

Deno.test("scene input: setModifiers with no gesture under way draws nothing", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  scene.input.setModifiers(SHIFT);
  scene.input.refollow();
  assertEquals(scene.previews, []);
  assertEquals(scene.log, []);
});

Deno.test("scene input: a dragged card snaps to the lines of others and shows the guides", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 300, 0, 100, 100)],
  ]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  // The raw drag leaves a's right edge 3 short of b's left and its top 3 below b's.
  input.move({ x: 247, y: 53 }, NO_MODIFIERS);
  const guides: SnapGuide[] = [
    { axis: "x", position: 300, from: 0, to: 100 },
    { axis: "y", position: 0, from: 200, to: 400 },
    { axis: "y", position: 50, from: 200, to: 400 },
    { axis: "y", position: 100, from: 200, to: 400 },
  ];
  assertEquals(lastDecorations(scene).guides, guides);
  input.up({ x: 247, y: 53 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@200,0"]);
  assertGestureDecorationsCleared(scene);
});

Deno.test("scene input: Ctrl turns snapping off for a drag", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 300, 0, 100, 100)],
  ]);
  scene.state.selection = ["a"];
  scene.input.down({ x: 50, y: 50 }, 0, COMMAND);
  scene.input.move({ x: 247, y: 53 }, COMMAND);
  assertEquals(lastDecorations(scene).guides, []);
  scene.input.up({ x: 247, y: 53 }, COMMAND);
  assertEquals(commits(scene), ["move a@197,3"]);
});

Deno.test("scene input: a dragged block's corner snaps to the grid when it is on", () => {
  const scene = fakeScene([["a", block("note", 3, 7, 100, 100)]]);
  scene.state.grid = 10;
  drag(scene.input, { x: 50, y: 50 }, { x: 71, y: 62 });
  assertEquals(commits(scene), ["move a@20,20"]);

  // Ctrl turns the grid off with the guides, and Shift keeps the locked axis where it was.
  drag(scene.input, { x: 50, y: 50 }, { x: 53, y: 54 }, COMMAND);
  drag(scene.input, { x: 50, y: 50 }, { x: 74, y: 52 }, SHIFT);
  assertEquals(commits(scene).slice(1), ["move a@23,24", "move a@50,24"]);
});

Deno.test("scene input: a guide to a block wins over the grid on its axis", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 300, 3, 100, 100)],
  ]);
  scene.state.grid = 10;
  // a's right edge is caught by b's left on x; on y no line is near, so the grid places it.
  drag(scene.input, { x: 50, y: 50 }, { x: 247, y: 70 });
  assertEquals(commits(scene), ["move a@200,20"]);
});

Deno.test("scene input: the snap reach is in screen pixels, so it shrinks on the board", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 300, 0, 100, 100)],
  ]);
  scene.state.camera = { x: 0, y: 0, zoom: 2 };
  // At zoom 2 the reach is 3 board units; a's right edge stops 4 short of b's left.
  drag(scene.input, { x: 100, y: 100 }, { x: 492, y: 100 });
  assertEquals(commits(scene), ["move a@196,0"]);
});

Deno.test("scene input: a card dragged over a frame shows the frame it will join", () => {
  const scene = fakeScene([
    ["frame", block("frame", 500, 0, 400, 400)],
    ["card", block("note", 0, 0, 100, 100)],
  ]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 60, y: 60 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).dropTarget, null);
  input.move({ x: 650, y: 150 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).dropTarget, "frame");
  input.up({ x: 650, y: 150 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move card@600,100"]);
  assertEquals(lastDecorations(scene).dropTarget, null);
});

Deno.test("scene input: a frame being moved never shows a frame to join", () => {
  const scene = fakeScene([
    ["outer", block("frame", 500, 0, 400, 400)],
    ["moved", block("frame", 0, 0, 100, 100)],
    ["inside", block("sticky", 10, 10, 50, 50, "moved")],
  ]);
  const { input } = scene;
  input.down({ x: 50, y: -10 }, 0, NO_MODIFIERS);
  input.move({ x: 650, y: 140 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).dropTarget, null);
  input.up({ x: 650, y: 140 }, NO_MODIFIERS);
  assertEquals(scene.decorations.some((decoration) => decoration.dropTarget !== null), false);
  assertEquals(commits(scene).length, 1);
});

/**
 * The board for the marquee tests: two cards, a frame and a card inside it.
 */
function marqueeScene(): FakeScene {
  return fakeScene([
    ["a", block("note", 100, 100, 50, 50)],
    ["b", block("note", 300, 100, 50, 50)],
    ["frame", block("frame", 100, 300, 200, 200)],
    ["inner", block("note", 150, 350, 50, 50, "frame")],
  ]);
}

Deno.test("scene input: a marquee selects cards it touches and frames it holds", () => {
  const scene = marqueeScene();
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 200, y: 400 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a", "inner"]);
  assertEquals(lastDecorations(scene).marquee, { x: 50, y: 50, w: 150, h: 350 });
  input.move({ x: 350, y: 550 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a", "b", "frame", "inner"]);
  input.up({ x: 350, y: 550 }, NO_MODIFIERS);
  // The marquee shows the selection while it grows and tells the app once, on release.
  assertEquals(scene.log, ["show a,inner", "show a,b,frame,inner", "select a,b,frame,inner"]);
  assertEquals(commits(scene), []);
  assertEquals(lastDecorations(scene), NO_DECORATIONS);
});

/**
 * The board the story "Precise marquee" draws (a frame over six cards), at zoom 1: the marquee over
 * the right-hand cards clips the two notes beside the stickies by ten units.
 */
function tripScene(): FakeScene {
  return fakeScene([
    ["frame-trip", block("frame", 0, 0, 1040, 620)],
    ["note-budget", block("note", 40, 60, 320, 260)],
    ["note-days", block("note", 400, 60, 300, 220)],
    ["note-plan", block("note", 400, 320, 300, 200)],
    ["sticky-pack", block("sticky", 740, 60, 240, 180)],
    ["sticky-ask", block("sticky", 740, 280, 240, 180)],
  ]);
}

Deno.test("scene input: a marquee over four blocks takes all four however the drag is timed (#2824)", () => {
  const from = { x: 690, y: 20 };
  const to = { x: 1020, y: 500 };
  const four = ["note-days", "note-plan", "sticky-ask", "sticky-pack"];
  // One move and a release at once (a quick drag), a few moves, and a slow drag of 30 moves.
  for (const moves of [1, 2, 8, 30]) {
    const scene = tripScene();
    const { input } = scene;
    input.down(from, 0, NO_MODIFIERS);
    for (let step = 1; step <= moves; step++) {
      const at = {
        x: from.x + ((to.x - from.x) * step) / moves,
        y: from.y + ((to.y - from.y) * step) / moves,
      };
      input.move(at, NO_MODIFIERS);
    }
    input.up(to, NO_MODIFIERS);
    assertEquals([...scene.state.selection].sort(), four, `${moves} moves`);
    // The pointer rests over the frame's inside, so the frame's name is hovered; no marquee is left.
    assertEquals(
      [lastDecorations(scene).marquee, lastDecorations(scene).gesture],
      [null, null],
      `${moves} moves leave no marquee`,
    );
  }
});

Deno.test("scene input: a marquee's release ends the gesture, so Ctrl+G right after it runs", () => {
  const scene = marqueeScene();
  drag(scene.input, { x: 50, y: 50 }, { x: 400, y: 200 });
  assertEquals(scene.state.selection, ["a", "b"]);
  // The page's keys wait while the scene is busy; the release leaves it idle and says so.
  assertFalse(scene.input.busy);
  assertEquals(scene.gestures, ["marquee", null]);
});

Deno.test("scene input: a marquee drawn inside a frame never selects the frame", () => {
  const scene = marqueeScene();
  drag(scene.input, { x: 110, y: 310 }, { x: 210, y: 410 });
  assertEquals(scene.state.selection, ["inner"]);
});

Deno.test("scene input: a click on a frame's empty inside clears the selection when it holds blocks", () => {
  const scene = marqueeScene();
  scene.state.selection = ["a"];
  click(scene.input, { x: 120, y: 320 });
  assertEquals(scene.log, ["select "]);
  assertEquals(scene.state.selection, []);
  // Shift keeps the selection, as on the empty board.
  const kept = marqueeScene();
  kept.state.selection = ["a"];
  click(kept.input, { x: 120, y: 320 }, SHIFT);
  assertEquals(kept.log, []);
});

Deno.test("scene input: a click on a frame's name or border selects it, and a drag moves it", () => {
  // The name band above the frame, and the border within 6 pixels either side of its edge.
  for (
    const at of [{ x: 200, y: 290 }, { x: 103, y: 400 }, { x: 96, y: 400 }, { x: 200, y: 497 }]
  ) {
    const scene = marqueeScene();
    click(scene.input, at);
    assertEquals(scene.log, ["select frame"], JSON.stringify(at));
  }
  const scene = marqueeScene();
  drag(scene.input, { x: 103, y: 400 }, { x: 123, y: 420 }, COMMAND);
  assertEquals(commits(scene), ["move frame@120,320 inner@170,370"]);
  const added = marqueeScene();
  added.state.selection = ["a"];
  click(added.input, { x: 200, y: 290 }, SHIFT);
  assertEquals(added.log, ["select a,frame"]);
});

Deno.test("scene input: a click inside a frame holding nothing clears the selection, its name takes it (S1)", () => {
  const scene = fakeScene([
    ["empty", block("frame", 100, 100, 300, 200)],
    ["a", block("note", 600, 100, 50, 50)],
  ]);
  scene.state.selection = ["a"];
  click(scene.input, { x: 250, y: 200 });
  assertEquals(scene.state.selection, [], "the inside is board, as in the reference whiteboard");
  // The frame is reached by its name or its border, so it is never out of reach.
  click(scene.input, { x: 200, y: 90 });
  assertEquals(scene.state.selection, ["empty"]);
  scene.state.selection = [];
  const dragged = fakeScene([["empty", block("frame", 100, 100, 300, 200)]]);
  drag(dragged.input, { x: 150, y: 150 }, { x: 160, y: 160 });
  assertEquals(commits(dragged), []);
  assertEquals(dragged.state.selection, []);
  // Selected, it stays selected by a click inside it, and a drag there moves it.
  const again = fakeScene([["empty", block("frame", 100, 100, 300, 200)]]);
  again.state.selection = ["empty"];
  click(again.input, { x: 250, y: 200 });
  assertEquals(again.log, ["select empty"]);
  drag(again.input, { x: 250, y: 200 }, { x: 270, y: 210 }, COMMAND);
  assertEquals(commits(again), ["move empty@120,110"]);
});

Deno.test("scene input: a drag inside a selected frame's empty inside moves it", () => {
  const scene = marqueeScene();
  scene.state.selection = ["frame"];
  drag(scene.input, { x: 120, y: 320 }, { x: 140, y: 340 }, COMMAND);
  assertEquals(commits(scene), ["move frame@120,320 inner@170,370"]);
});

Deno.test("scene input: a click on a selected frame's empty inside clears the selection", () => {
  const scene = marqueeScene();
  scene.state.selection = ["frame"];
  click(scene.input, { x: 120, y: 420 });
  assertEquals(scene.log, ["select "]);
  // Shift keeps it, as on the empty board.
  const kept = marqueeScene();
  kept.state.selection = ["frame"];
  click(kept.input, { x: 120, y: 420 }, SHIFT);
  assertEquals(kept.log, []);
});

Deno.test("scene input: a marquee inside a frame takes the stickies it touches and not the frame", () => {
  const scene = fakeScene([
    ["frame", block("frame", 0, 0, 1000, 600)],
    ["one", block("sticky", 100, 100, 200, 160, "frame")],
    ["two", block("sticky", 400, 100, 200, 160, "frame")],
    ["far", block("sticky", 700, 400, 200, 160, "frame")],
  ]);
  drag(scene.input, { x: 50, y: 50 }, { x: 450, y: 150 });
  assertEquals(scene.state.selection, ["one", "two"]);
  assertEquals(commits(scene), []);
});

Deno.test("scene input: a frame's border is 6 pixels on screen at 25%, 100% and 400%", () => {
  for (const zoom of [0.25, 1, 4]) {
    // Just inside and just past 6 screen pixels inside the left edge, halfway down.
    // The camera sits at the board's origin, so a board point is its screen point times the zoom.
    const inside = (pixels: number) => ({ x: (100 + pixels / zoom) * zoom, y: 400 * zoom });
    const onBorder = marqueeScene();
    onBorder.state.camera = { x: 0, y: 0, zoom };
    click(onBorder.input, inside(5.9));
    assertEquals(onBorder.log, ["select frame"], `${zoom} on the border`);
    const past = marqueeScene();
    past.state.camera = { x: 0, y: 0, zoom };
    click(past.input, inside(6.5));
    assertEquals(past.log, ["select "], `${zoom} inside the border`);
  }
});

Deno.test("scene input: hovering a frame's name or border outlines it with the move cursor", () => {
  const scene = marqueeScene();
  const { input } = scene;
  input.move({ x: 200, y: 290 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "frame");
  assertEquals(scene.cursors.at(-1), "move");
  input.move({ x: 297, y: 400 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "frame");
  // The empty inside of a frame holding blocks is board: no outline, but its name turns blue.
  input.move({ x: 120, y: 420 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, null);
  assertEquals(lastDecorations(scene).inside, "frame");
  assertEquals(scene.cursors.at(-1), "default");
  // A card inside it is the card's.
  input.move({ x: 160, y: 360 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "inner");
  assertEquals(lastDecorations(scene).inside, null);
});

Deno.test("scene input: hovering inside a frame holding nothing outlines nothing, but its name turns blue (S1)", () => {
  const scene = fakeScene([["empty", block("frame", 100, 100, 300, 200)]]);
  scene.input.move({ x: 250, y: 200 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, null, "a click there takes no frame");
  assertEquals(lastDecorations(scene).inside, "empty");
  // Once selected, nothing extra is outlined over it.
  scene.state.selection = ["empty"];
  scene.input.move({ x: 251, y: 200 }, NO_MODIFIERS);
  scene.input.refresh();
  assertEquals(lastDecorations(scene).hover, null);
});

Deno.test("scene input: Alt over a block measures the selection to it, and stops on release", () => {
  const scene = marqueeScene();
  const { input } = scene;
  scene.state.selection = ["a"];
  input.move({ x: 320, y: 120 }, ALT);
  assertEquals(lastDecorations(scene).measure, "b");
  // Over the selection itself there is nothing to measure.
  input.move({ x: 120, y: 120 }, ALT);
  assertEquals(lastDecorations(scene).measure, null);
  // Alt let go without the pointer moving stops measuring.
  input.move({ x: 320, y: 120 }, ALT);
  input.setModifiers(NO_MODIFIERS);
  assertEquals(lastDecorations(scene).measure, null);
  // Alt pressed over the block measures at once.
  input.setModifiers(ALT);
  assertEquals(lastDecorations(scene).measure, "b");
});

Deno.test("scene input: Alt inside a frame measures to it; nothing selected measures nothing", () => {
  const scene = marqueeScene();
  const { input } = scene;
  scene.state.selection = ["inner"];
  input.move({ x: 120, y: 420 }, ALT);
  assertEquals(lastDecorations(scene).measure, "frame");
  scene.state.selection = [];
  input.move({ x: 320, y: 121 }, ALT);
  assertEquals(lastDecorations(scene).measure ?? null, null);
  // Without Alt, hovering measures nothing.
  scene.state.selection = ["a"];
  input.move({ x: 321, y: 121 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).measure ?? null, null);
});

Deno.test("scene input: moving the pointer within one block decorates once", () => {
  const scene = marqueeScene();
  for (let step = 0; step < 50; step++) {
    scene.input.move({ x: 160 + step / 10, y: 360 }, NO_MODIFIERS);
  }
  assertEquals(scene.decorations.filter((decoration) => decoration.hover === "inner").length, 1);
  for (let step = 0; step < 50; step++) {
    scene.input.move({ x: 120 + step / 10, y: 420 }, NO_MODIFIERS);
  }
  assertEquals(scene.decorations.filter((decoration) => decoration.inside === "frame").length, 1);
});

Deno.test("scene input: each gesture says which it is, so the selection is drawn for it", () => {
  const scene = twoCards();
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 70, y: 70 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).gesture, "move");
  input.up({ x: 70, y: 70 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).gesture, null);
  scene.state.selection = ["a"];
  const corner = rectOf(scene.blocks, "a");
  assert(corner !== undefined);
  input.down({ x: corner.x + corner.w, y: corner.y + corner.h }, 0, NO_MODIFIERS);
  input.move({ x: corner.x + corner.w + 30, y: corner.y + corner.h + 30 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).gesture, "resize");
  input.up({ x: corner.x + corner.w + 30, y: corner.y + corner.h + 30 }, NO_MODIFIERS);
  input.down({ x: 700, y: 500 }, 0, NO_MODIFIERS);
  input.move({ x: 650, y: 450 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).gesture, "marquee");
  assert(input.cancel());
  assertEquals(lastDecorations(scene), NO_DECORATIONS);
});

Deno.test("scene input: a frame hit test with points that are not numbers presses nothing", () => {
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    const scene = marqueeScene();
    click(scene.input, { x: value, y: 400 });
    click(scene.input, { x: 103, y: value });
    scene.input.move({ x: value, y: value }, NO_MODIFIERS);
    assertEquals(scene.log, [], String(value));
    assertEquals(scene.nonFinite, []);
  }
});

Deno.test("scene input: a block someone else holds a lock on shows it cannot be taken", () => {
  const scene = twoCards();
  scene.state.locks.set("b", "agent");
  scene.input.move({ x: 250, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "not-allowed");
  assertEquals(lastDecorations(scene).hover, "b");
  scene.input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "default");
});

Deno.test("scene input: a locked block stays put while the rest of the selection moves", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  scene.state.locks.set("b", "agent");
  drag(scene.input, { x: 50, y: 50 }, { x: 60, y: 70 }, COMMAND);
  assertEquals(commits(scene), ["move a@10,20"]);
  assertEquals(scene.blocks.get("b"), block("note", 200, 0, 100, 100));
});

Deno.test("scene input: a locked block stays its size while the rest of the selection resizes", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  scene.state.locks.set("a", "agent");
  // The box drawn round both, 300 by 100, grows by a fifth from its bottom right corner.
  drag(scene.input, { x: 300, y: 100 }, { x: 360, y: 120 }, COMMAND);
  assertEquals(commits(scene), ["reshape b 240,0 120x120"]);
  assertEquals(scene.blocks.get("a"), block("note", 0, 0, 100, 100));
});

// #473: the handle grabbed belongs to the box drawn round the whole selection, but the resize
// worked on the box of the free blocks alone, so the free card took the pointer's travel as its
// own and landed at the wrong size and place.
Deno.test("scene input: a mixed selection resizes from the box its handles are on (#473)", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  scene.state.locks.set("b", "agent");
  scene.input.down({ x: 300, y: 100 }, 0, NO_MODIFIERS);
  // The first move scales the box by a hair, so the free card changes by a hair: no jump.
  scene.input.move({ x: 303, y: 101 }, COMMAND);
  const first = lastPreview(scene)?.get("a");
  assert(first !== undefined);
  assert(Math.abs(first.x) < 0.01 && Math.abs(first.y) < 0.01, JSON.stringify(first));
  assert(first.w > 100 && first.w < 102, JSON.stringify(first));
  assertFalse(lastPreview(scene)?.has("b") ?? true);
  // Twice the box takes the free card to twice its size, in proportion, where it was.
  scene.input.move({ x: 600, y: 200 }, COMMAND);
  scene.input.up({ x: 600, y: 200 }, COMMAND);
  assertEquals(commits(scene), ["reshape a 0,0 200x200"]);
  assertEquals(scene.blocks.get("b"), block("note", 200, 0, 100, 100));
});

Deno.test("scene input: a block locked in place keeps the box its group resizes from", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  scene.state.lockedInPlace.add("a");
  // From the top left corner, the corner opposite stays: the box doubles about 300,100.
  drag(scene.input, { x: 0, y: 0 }, { x: -300, y: -100 }, COMMAND);
  assertEquals(commits(scene), ["reshape b 100,-100 200x200"]);
  assertEquals(scene.blocks.get("a"), block("note", 0, 0, 100, 100));
});

Deno.test("scene input: a turned block's box counts in its group's resize box", () => {
  const scene = fakeScene([
    ["turned", { ...block("shape", 0, 0, 100, 100), rotation: 45 }],
    ["note", block("note", 200, 0, 100, 100)],
  ]);
  scene.state.selection = ["turned", "note"];
  scene.state.locks.set("turned", "agent");
  // At 45 degrees the turned block covers a box taller than itself: the drawn box's corner.
  const corner = { x: 300, y: 50 + 50 * Math.SQRT2 };
  // The drawn box, from about -20.7 to that corner, doubles about its top left corner.
  const start = -50 * Math.SQRT2 + 50;
  drag(scene.input, corner, { x: 2 * corner.x - start, y: 2 * corner.y - start }, COMMAND);
  assertEquals(commits(scene), ["reshape note 421,21 200x200"]);
});

// Regression, now fixed: #maybeStartDrag (packages/canvas/src/sceneInput.ts:478) calls #startMove
// and then this.move again, which assumes #startMove replaced the press gesture. #startMove
// returns early and leaves the press in place when the card is locked by someone else
// (:501-504) or when no dragged block has a rectangle (:518), so move calls
// #maybeStartDrag again forever and the drag throws "Maximum call stack size exceeded".
// Any drag on a card an agent holds a lock on crashes the gesture engine.
Deno.test("scene input: a drag on a card someone else has locked is an honest refusal", {}, () => {
  const scene = twoCards();
  scene.state.locks.set("a", "agent");
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 90, y: 50 }, NO_MODIFIERS);
  scene.input.up({ x: 90, y: 50 }, NO_MODIFIERS);
  assertFalse(scene.input.busy);
  assertEquals(commits(scene), []);
  assertEquals(scene.cursors.at(-1), "not-allowed");
});

// #471: a drag on a block someone else holds was read as the empty board, so a marquee started
// there and cleared the selection, which may be the held blocks the person selected on purpose.
Deno.test("scene input: a drag on a held selection keeps it and draws no marquee (#471)", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  scene.state.locks.set("a", "agent");
  scene.state.locks.set("b", "agent");
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 150, y: 150 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "not-allowed");
  assertEquals(scene.gestures, []);
  assert(scene.decorations.every((drawn) => drawn.marquee === null));
  scene.input.move({ x: 250, y: 150 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "not-allowed");
  scene.input.up({ x: 250, y: 150 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a", "b"]);
  assertEquals(scene.log, []);
  assertFalse(scene.input.busy);
});

Deno.test("scene input: a drag on a held block that is not selected leaves the selection", () => {
  for (const modifiers of [NO_MODIFIERS, SHIFT, COMMAND]) {
    const scene = twoCards();
    scene.state.selection = ["b"];
    scene.state.locks.set("a", "agent");
    drag(scene.input, { x: 50, y: 50 }, { x: 150, y: 150 }, modifiers);
    assertEquals(scene.state.selection, ["b"], JSON.stringify(modifiers));
    assertEquals(scene.log, [], JSON.stringify(modifiers));
  }
});

Deno.test("scene input: a drag on a held block moves the free rest of the selection", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  scene.state.locks.set("a", "agent");
  drag(scene.input, { x: 50, y: 50 }, { x: 60, y: 70 }, COMMAND);
  assertEquals(commits(scene), ["move b@210,20"]);
  assertEquals(scene.blocks.get("a"), block("note", 0, 0, 100, 100));
  assertEquals(scene.state.selection, ["a", "b"]);
});

Deno.test("scene input: Escape or a lost release ends a refused drag with nothing changed", () => {
  const scene = twoCards();
  scene.state.selection = ["a"];
  scene.state.locks.set("a", "agent");
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 150, y: 50 }, NO_MODIFIERS);
  assert(scene.input.busy);
  assert(scene.input.cancel());
  assertFalse(scene.input.busy);
  // The hold ends while the button is still down: the release after it still changes nothing.
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 150, y: 50 }, NO_MODIFIERS);
  scene.state.locks.delete("a");
  scene.input.move({ x: 250, y: 50 }, NO_MODIFIERS);
  scene.input.up({ x: 250, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a"]);
  assertEquals(scene.log, []);
});

Deno.test("scene input: a drag on a block locked in place still draws a marquee", () => {
  const scene = twoCards();
  scene.state.selection = ["b"];
  scene.state.lockedInPlace.add("a");
  drag(scene.input, { x: 50, y: 50 }, { x: 150, y: 150 });
  assertEquals(scene.gestures.includes("marquee"), true);
  assertEquals(scene.log[0], "show ");
});

Deno.test("scene input: a marquee replaces the selection, and Shift adds to it", () => {
  const replaced = marqueeScene();
  replaced.state.selection = ["b"];
  drag(replaced.input, { x: 50, y: 50 }, { x: 200, y: 200 });
  assertEquals(replaced.log, ["show ", "show a", "select a"]);

  const added = marqueeScene();
  added.state.selection = ["b"];
  drag(added.input, { x: 50, y: 50 }, { x: 200, y: 200 }, SHIFT);
  assertEquals(added.log, ["show b,a", "select b,a"]);
});

Deno.test("scene input: Escape during a marquee gives back the selection before it", () => {
  for (const modifiers of [NO_MODIFIERS, SHIFT]) {
    const scene = marqueeScene();
    scene.state.selection = ["b"];
    scene.input.down({ x: 50, y: 50 }, 0, modifiers);
    scene.input.move({ x: 200, y: 200 }, modifiers);
    assert(scene.input.cancel());
    assertEquals(scene.state.selection, ["b"]);
    assertGestureDecorationsCleared(scene);
    scene.input.up({ x: 200, y: 200 }, modifiers);
    assertEquals(scene.state.selection, ["b"]);
    assertEquals(commits(scene), []);
    assertEquals(scene.log.filter((line) => line.startsWith("select")), []);
  }
});

/**
 * Where each handle of the box (100, 100, 200, 100) sits, and the box after dragging that
 * handle by (-30, -20).
 */
const HANDLE_CASES: readonly { handle: Handle; at: Point; result: string; cursor: string }[] = [
  { handle: "nw", at: { x: 100, y: 100 }, result: "70,80 230x120", cursor: "nwse-resize" },
  { handle: "n", at: { x: 200, y: 100 }, result: "100,80 200x120", cursor: "ns-resize" },
  { handle: "ne", at: { x: 300, y: 100 }, result: "100,80 170x120", cursor: "nesw-resize" },
  { handle: "e", at: { x: 300, y: 150 }, result: "100,100 170x100", cursor: "ew-resize" },
  { handle: "se", at: { x: 300, y: 200 }, result: "100,100 170x80", cursor: "nwse-resize" },
  { handle: "s", at: { x: 200, y: 200 }, result: "100,100 200x80", cursor: "ns-resize" },
  { handle: "sw", at: { x: 100, y: 200 }, result: "70,100 230x80", cursor: "nesw-resize" },
  { handle: "w", at: { x: 100, y: 150 }, result: "70,100 230x100", cursor: "ew-resize" },
];

Deno.test("scene input: each of the 8 handles resizes one block from its own side", () => {
  for (const { handle, at, result, cursor } of HANDLE_CASES) {
    const scene = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
    scene.state.selection = ["frame"];
    scene.input.down(at, 0, NO_MODIFIERS);
    assertEquals(scene.cursors.at(-1), cursor, handle);
    scene.input.move({ x: at.x - 30, y: at.y - 20 }, NO_MODIFIERS);
    assertEquals(commits(scene), [], handle);
    scene.input.up({ x: at.x - 30, y: at.y - 20 }, NO_MODIFIERS);
    assertEquals(commits(scene), [`reshape frame ${result}`], handle);
    assertEquals(lastPreview(scene), null, handle);
    assertEquals(scene.log.filter((line) => line.startsWith("select")), [], handle);
  }
});

Deno.test("scene input: a resize stops at the smallest size of the block's kind", () => {
  const cases: [string, number, number, string, string][] = [
    ["note", 200, 60, "0,0 160x40", "40,20 160x40"],
    // A sticky keeps its shape down to its smallest width (ADR-0086).
    ["sticky", 100, 100, "0,0 80x80", "20,20 80x80"],
    ["frame", 200, 200, "0,0 80x80", "120,120 80x80"],
  ];
  for (const [kind, w, h, shrunk, shrunkFromTopLeft] of cases) {
    const scene = fakeScene([["block", block(kind, 0, 0, w, h)]]);
    scene.state.selection = ["block"];
    drag(scene.input, { x: w, y: h }, { x: -300, y: -300 });
    const fromCorner = fakeScene([["block", block(kind, 0, 0, w, h)]]);
    fromCorner.state.selection = ["block"];
    drag(fromCorner.input, { x: 0, y: 0 }, { x: 900, y: 900 });
    assertEquals(commits(scene), [`reshape block ${shrunk}`], kind);
    assertEquals(commits(fromCorner), [`reshape block ${shrunkFromTopLeft}`], kind);
  }
});

Deno.test("scene input: Shift keeps a block's proportions and Alt resizes from its center", () => {
  const corner = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  corner.state.selection = ["frame"];
  drag(corner.input, { x: 300, y: 200 }, { x: 400, y: 210 }, SHIFT);
  assertEquals(commits(corner), ["reshape frame 100,100 300x150"]);

  const edge = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  edge.state.selection = ["frame"];
  drag(edge.input, { x: 300, y: 150 }, { x: 400, y: 150 }, SHIFT);
  assertEquals(commits(edge), ["reshape frame 100,75 300x150"]);

  const centered = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  centered.state.selection = ["frame"];
  drag(centered.input, { x: 300, y: 200 }, { x: 320, y: 210 }, ALT);
  assertEquals(commits(centered), ["reshape frame 80,90 240x120"]);
});

Deno.test("scene input: a resized edge snaps to another block's line unless Ctrl is held", () => {
  const entries: [string, FakeBlock][] = [
    ["frame", block("frame", 100, 100, 200, 100)],
    ["other", block("note", 400, 0, 100, 300)],
  ];
  const snapped = fakeScene(entries);
  snapped.state.selection = ["frame"];
  snapped.input.down({ x: 300, y: 150 }, 0, NO_MODIFIERS);
  snapped.input.move({ x: 397, y: 150 }, NO_MODIFIERS);
  assertEquals(lastDecorations(snapped).guides, [{ axis: "x", position: 400, from: 0, to: 300 }]);
  snapped.input.up({ x: 397, y: 150 }, NO_MODIFIERS);
  assertEquals(commits(snapped), ["reshape frame 100,100 300x100"]);

  const free = fakeScene(entries);
  free.state.selection = ["frame"];
  drag(free.input, { x: 300, y: 150 }, { x: 397, y: 150 }, COMMAND);
  assertEquals(commits(free), ["reshape frame 100,100 297x100"]);
});

Deno.test("scene input: a resize takes a neighbor's width and marks both blocks, unless Ctrl is held (#1818)", () => {
  const entries: [string, FakeBlock][] = [
    ["frame", block("frame", 100, 100, 200, 100)],
    ["other", block("note", 700, 400, 150, 300)],
  ];
  const snapped = fakeScene(entries);
  snapped.state.selection = ["frame"];
  snapped.input.down({ x: 300, y: 150 }, 0, NO_MODIFIERS);
  snapped.input.move({ x: 247, y: 150 }, NO_MODIFIERS);
  // The right edge asked for a width of 147; the note is 150 wide and takes it, the left staying.
  const marks = lastDecorations(snapped).sizes ?? [];
  assertEquals(marks.map((mark) => [mark.axis, mark.size, mark.boxes.length]), [["x", 150, 2]]);
  snapped.input.up({ x: 247, y: 150 }, NO_MODIFIERS);
  assertEquals(commits(snapped), ["reshape frame 100,100 150x100"]);
  assertEquals(lastDecorations(snapped).sizes ?? [], [], "the marks end with the gesture");

  const free = fakeScene(entries);
  free.state.selection = ["frame"];
  drag(free.input, { x: 300, y: 150 }, { x: 247, y: 150 }, COMMAND);
  assertEquals(commits(free), ["reshape frame 100,100 147x100"]);
  assertEquals((lastDecorations(free).sizes ?? []).length, 0);
});

Deno.test("scene input: a corner scales a selection of several blocks together", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 200, 0, 100, 100)],
  ]);
  scene.state.selection = ["a", "b"];
  drag(scene.input, { x: 300, y: 100 }, { x: 600, y: 100 });
  assertEquals(commits(scene), ["reshape a 0,0 200x200 b 400,0 200x200"]);
});

Deno.test("scene input: a group resize commits only the blocks that changed", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 200, 0, 100, 100)],
  ]);
  scene.state.selection = ["a", "b"];
  // One unit on a 300 wide box rounds a's sides back to where they were.
  drag(scene.input, { x: 300, y: 50 }, { x: 301, y: 50 });
  assertEquals(commits(scene), ["reshape b 201,0 100x100"]);
});

Deno.test("scene input: a press on a handle released without travel commits nothing", () => {
  const scene = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  scene.state.selection = ["frame"];
  click(scene.input, { x: 300, y: 200 });
  assertEquals(scene.log, []);
  assertEquals(lastPreview(scene), null);
});

// Regression, now fixed: #updateResize (packages/canvas/src/sceneInput.ts:649) scales a selection of several
// blocks with scaleRects(..., MIN_SIZES.sticky), whatever the kinds selected, and
// #startResize (:609) bounds the group box by MIN_SIZES.sticky too. Shrinking a group of
// notes commits notes 80 wide, below MIN_SIZES.note.w (160), and a frame in a group can be
// committed 80 by 40, below MIN_SIZES.frame (80 by 80), although MIN_SIZES is documented as
// the smallest each kind may be resized to.
Deno.test(
  "scene input: a group resize keeps every block at least the smallest size of its kind",
  {},
  () => {
    const scene = fakeScene([
      ["first", block("note", 0, 0, 200, 100)],
      ["second", block("note", 300, 0, 200, 100)],
      ["frame", block("frame", 600, 0, 200, 200)],
    ]);
    scene.state.selection = ["first", "second", "frame"];
    drag(scene.input, { x: 800, y: 200 }, { x: -500, y: -500 });
    for (const [id, rect] of scene.blocks) {
      const minimum = rulesFor(rect.kind).minimumSize;
      assert(rect.w >= minimum.w && rect.h >= minimum.h, `${id} is ${rect.w}x${rect.h}`);
    }
  },
);

Deno.test("scene input: the middle button, Space and the hand tool pan the board", () => {
  const middle = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  middle.input.down({ x: 100, y: 100 }, 1, NO_MODIFIERS);
  middle.input.move({ x: 150, y: 120 }, NO_MODIFIERS);
  assertEquals(middle.cursors.at(-1), "grabbing");
  middle.input.up({ x: 150, y: 120 }, NO_MODIFIERS);
  assertEquals(middle.state.camera, { x: -50, y: -20, zoom: 1 });

  const space = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  space.input.setSpace(true);
  drag(space.input, { x: 50, y: 50 }, { x: 80, y: 50 });
  space.input.setSpace(false);
  assertEquals(space.state.camera, { x: -30, y: 0, zoom: 1 });

  const hand = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  hand.state.tool = "hand";
  drag(hand.input, { x: 50, y: 50 }, { x: 50, y: 10 });
  assertEquals(hand.state.camera, { x: 0, y: 40, zoom: 1 });
  assertEquals(hand.state.tool, "hand");

  for (const scene of [middle, space, hand]) {
    assertEquals(scene.log, []);
    assertEquals(scene.input.busy, false);
  }
});

Deno.test("scene input: a right drag pans and suppresses exactly the next context menu", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 2, NO_MODIFIERS);
  input.move({ x: 52, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 });
  input.move({ x: 100, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.state.camera, { x: -50, y: 0, zoom: 1 });
  input.up({ x: 100, y: 50 }, NO_MODIFIERS);
  input.contextMenu({ x: 100, y: 50 });
  assertEquals(scene.log, []);
  input.contextMenu({ x: 100, y: 50 });
  assertEquals(scene.log, ["menu a"]);
});

Deno.test("scene input: a right click without travel opens the menu and selects nothing", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 2, NO_MODIFIERS);
  input.move({ x: 51, y: 51 }, NO_MODIFIERS);
  input.up({ x: 51, y: 51 }, NO_MODIFIERS);
  input.contextMenu({ x: 51, y: 51 });
  input.down({ x: 500, y: 500 }, 2, NO_MODIFIERS);
  input.up({ x: 500, y: 500 }, NO_MODIFIERS);
  input.contextMenu({ x: 500, y: 500 });
  assertEquals(scene.log, ["menu a", "menu board"]);
  assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 });
});

Deno.test("scene input: a right click opens the menu for what a left click there would take", () => {
  const scene = fakeScene([
    ["full", block("frame", 0, 0, 400, 300)],
    ["inside", block("sticky", 40, 40, 100, 100, "full")],
    ["empty", block("frame", 600, 0, 300, 300)],
  ]);
  const { input } = scene;
  // A frame is taken by its name or border only, its empty inside, held blocks or not, being
  // board (S1); a card inside is the card's.
  input.contextMenu({ x: 750, y: 150 });
  input.contextMenu({ x: 300, y: 250 });
  input.contextMenu({ x: 90, y: 90 });
  input.contextMenu({ x: 200, y: -10 });
  assertEquals(scene.log, ["menu board", "menu board", "menu inside", "menu full"]);
  // The inside of a selected frame holding blocks is board for the menu, as for a click.
  scene.state.selection = ["full"];
  input.contextMenu({ x: 300, y: 250 });
  assertEquals(scene.log.at(-1), "menu board");
});

Deno.test("scene input: a double click edits a target and adds nothing on the empty board (#1887)", () => {
  const scene = fakeScene([
    ["card", block("note", 0, 0, 100, 100)],
    ["frame", block("frame", 200, 0, 300, 300)],
  ]);
  scene.state.camera = { x: 10, y: 10, zoom: 2 };
  const { input } = scene;
  // Screen (x, y) is board (x / 2 + 10, y / 2 + 10).
  for (const at of [{ x: 20, y: 20 }, { x: 500, y: -30 }, { x: 600, y: 200 }]) {
    doubleClick(input, at);
  }
  doubleClick(input, { x: 2000, y: 2000 });
  // The note edits on its second click, being selected alone by the first, and again on the
  // double click, which the app takes as the same edit.
  assertEquals(scene.log.filter((line) => !line.startsWith("select")), [
    "edit card",
    "edit card",
    "edit frame",
  ]);
  assertEquals(scene.state.tool, "select");
  // Each edit carries the board point double clicked, where the caret goes.
  assertEquals(scene.edits, [{ id: "card", at: { x: 20, y: 20 } }, {
    id: "card",
    at: { x: 20, y: 20 },
  }, {
    id: "frame",
    at: { x: 260, y: -5 },
  }]);
});

/**
 * The log of a scene without its selections, previews and hovers: what the person asked the
 * app to make or open.
 */
function intents(scene: FakeScene): string[] {
  return scene.log.filter((line) => /^(create|edit|move|connect)/.test(line));
}

Deno.test("scene input: a double click with the sticky tool adds one sticky and no note", () => {
  const scene = fakeScene();
  scene.state.tool = "sticky";
  const { input } = scene;
  // The first click adds the sticky and picks the select tool; the second lands where the
  // sticky is on its way.
  click(input, { x: 400, y: 300 });
  click(input, { x: 400, y: 300 });
  input.doubleClick({ x: 400, y: 300 });
  assertEquals(intents(scene), ["create sticky 400,300"]);
});

Deno.test("scene input: the stamp tool stamps at every click, over a card too, and stays (#1310)", () => {
  const scene = fakeScene([["a", block("sticky", 0, 0, 200, 200)]]);
  scene.state.tool = "stamp";
  const { input } = scene;
  // On the empty board, twice, then on the sticky: a stamp each time, the tool still the stamp's.
  click(input, { x: 400, y: 300 });
  click(input, { x: 460, y: 300 });
  click(input, { x: 100, y: 100 });
  assertEquals(intents(scene), [
    "create stamp 400,300",
    "create stamp 460,300",
    "create stamp 100,100",
  ]);
  assertEquals(scene.state.tool, "stamp");
  // A double click stamps twice and opens nothing; no note is made.
  input.doubleClick({ x: 600, y: 300 });
  assertFalse(intents(scene).some((line) => line.startsWith("create note")));
  assertEquals(scene.state.tool, "stamp");
  // A one-time tool still goes back to Select, and the stamp tool stays whether or not locked.
  assertEquals(toolAfterPlacing("sticky", false), "select");
  assertEquals(toolAfterPlacing("sticky", true), "sticky");
  assertEquals(toolAfterPlacing("stamp", false), "stamp");
  assertEquals(toolAfterPlacing("stroke", false), "stroke");
});

Deno.test("scene input: a double click with the hand tool or Space held pans and adds nothing", () => {
  const scene = twoCards();
  const { input } = scene;
  scene.state.tool = "hand";
  for (const at of [{ x: 600, y: 400 }, { x: 20, y: 20 }]) doubleClick(input, at);
  scene.state.tool = "select";
  input.setSpace(true);
  for (const at of [{ x: 600, y: 400 }, { x: 20, y: 20 }]) doubleClick(input, at);
  input.setSpace(false);
  assertEquals(intents(scene), []);
});

Deno.test("scene input: a second press that drags a card is a move, not a double click", () => {
  const scene = twoCards();
  const { input } = scene;
  click(input, { x: 20, y: 20 });
  drag(input, { x: 20, y: 20 }, { x: 420, y: 320 });
  // The browser counts the two presses as a double click wherever the second one ended.
  input.doubleClick({ x: 420, y: 320 });
  assertEquals(intents(scene).filter((line) => !line.startsWith("edit")), ["move a@400,300"]);
  assertEquals(intents(scene).filter((line) => line.startsWith("edit")).length, 0);
});

Deno.test("scene input: a double click after a click stopped by Escape adds nothing", () => {
  const scene = twoCards();
  const { input } = scene;
  click(input, { x: 600, y: 400 });
  input.down({ x: 600, y: 400 }, 0, NO_MODIFIERS);
  input.cancel();
  input.up({ x: 600, y: 400 }, NO_MODIFIERS);
  input.doubleClick({ x: 600, y: 400 });
  // A real double click right after still adds nothing on the empty board, as in the reference
  // whiteboard (#1887).
  doubleClick(input, { x: 700, y: 500 });
  assertEquals(intents(scene), []);
});

Deno.test("scene input: a click on the only selected block edits it where it was clicked", () => {
  const scene = fakeScene([
    ["sticky", block("sticky", 0, 0, 220, 200)],
    ["note", block("note", 300, 0, 320, 180)],
    ["frame", block("frame", 0, 400, 300, 300)],
  ]);
  const { input } = scene;
  // The first click selects; the second, on the block selected before it, edits.
  click(input, { x: 50, y: 60 });
  click(input, { x: 51, y: 61 });
  assertEquals(scene.log, ["select sticky", "edit sticky"]);
  assertEquals(scene.edits.at(-1), { id: "sticky", at: { x: 51, y: 61 } });
  assertEquals(scene.state.selection, ["sticky"], "editing keeps the block selected");
  // A note edits the same way; a frame's name selects it and never edits it.
  click(input, { x: 400, y: 50 });
  click(input, { x: 400, y: 50 });
  click(input, { x: 100, y: 390 });
  click(input, { x: 100, y: 390 });
  assertEquals(scene.log.slice(2), ["select note", "edit note", "select frame", "select frame"]);
});

Deno.test("scene input: a click that drags, adds, or meets a lock or a group never edits", () => {
  const scene = fakeScene([
    ["a", block("sticky", 0, 0, 220, 200)],
    ["b", block("sticky", 300, 0, 220, 200)],
  ]);
  const { input } = scene;
  click(input, { x: 50, y: 50 });
  // A press that travels past the drag threshold moves the block instead.
  drag(input, { x: 50, y: 50 }, { x: 50 + DRAG_THRESHOLD + 5, y: 50 });
  assertEquals(scene.edits, []);
  assert(scene.log.some((line) => line.startsWith("move a")));
  // Shift or Ctrl toggle the block out of the selection rather than editing it.
  click(input, { x: 60, y: 60 }, SHIFT);
  assertEquals(scene.state.selection, []);
  click(input, { x: 60, y: 60 });
  click(input, { x: 60, y: 60 }, COMMAND);
  assertEquals(scene.edits, []);
  // With two selected, a click selects the one clicked.
  scene.state.selection = ["a", "b"];
  click(input, { x: 60, y: 60 });
  assertEquals([scene.state.selection, scene.edits], [["a"], []]);
  // A block someone else holds is selected but never edited.
  scene.state.locks.set("a", "Sam");
  click(input, { x: 60, y: 60 });
  assertEquals(scene.edits, []);
  // The selection changed under the press (the block was removed): it selects, nothing else.
  scene.state.locks.clear();
  scene.state.selection = ["a"];
  input.down({ x: 60, y: 60 }, 0, NO_MODIFIERS);
  scene.blocks.delete("a");
  input.up({ x: 60, y: 60 }, NO_MODIFIERS);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: hostile: a broken point and prototype ids edit nothing out of place", async () => {
  await expectPrototypeUntouched(() => {
    const scene = fakeScene(
      PROTOTYPE_WORDS.map((word, i) => [word, block("sticky", i * 300, 0, 220, 200)] as const),
    );
    const { input } = scene;
    for (const value of NUMERIC_EDGES) {
      input.doubleClick({ x: value, y: 10 });
      click(input, { x: value, y: value });
    }
    assertEquals(scene.nonFinite, []);
    click(input, { x: 10, y: 10 });
    click(input, { x: 10, y: 10 });
    assertEquals(scene.edits.at(-1)?.id, PROTOTYPE_WORDS[0]);
  });
});

/**
 * Two notes, a at 0,0 and b at 100,0, 50 units square, with the line tool picked (#73).
 */
function lineToolScene(): FakeScene {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 50, 50)],
    ["b", block("note", 100, 0, 50, 50)],
  ]);
  scene.state.tool = "connect";
  return scene;
}

Deno.test("scene input: the line tool joins the card pressed to the card released on, once", () => {
  const scene = lineToolScene();
  const { input } = scene;
  input.down({ x: 10, y: 10 }, 0, NO_MODIFIERS);
  assert(input.busy);
  input.move({ x: 120, y: 10 }, NO_MODIFIERS);
  const line = scene.connectorPreviews.at(-1);
  assertEquals([line?.from, line?.fromAnchor, line?.point], ["a", "auto", { x: 120, y: 10 }]);
  assertEquals(line?.target?.block, "b");
  input.up({ x: 120, y: 10 }, NO_MODIFIERS);
  assertEquals(scene.connectorPreviews.at(-1), null);
  assertEquals(connected(scene), ['connect a>b "auto">"top"']);
  // The tool is one-time, as the reference whiteboard's: back to Select once a line is drawn.
  assertEquals(scene.state.tool, "select");
});

Deno.test("scene input: the line tool's start snaps as an end does, and a drop on the board asks the app", () => {
  // Pressed beside a's right side's middle: the line starts from that side.
  const sided = lineToolScene();
  drag(sided.input, { x: 48, y: 26 }, { x: 400, y: 300 });
  assertEquals(dropped(sided), ['drop a {"x":400,"y":300} "right"']);
  assertEquals(sided.state.tool, "select");
  // A drop on the card it starts from draws nothing, and the tool stays.
  const own = lineToolScene();
  drag(own.input, { x: 10, y: 10 }, { x: 25, y: 25 });
  assertEquals([connected(own), dropped(own), own.state.tool], [[], [], "connect"]);
});

Deno.test("scene input: the line tool draws from the empty board, both ends free (#73)", () => {
  const scene = lineToolScene();
  drag(scene.input, { x: 300, y: 300 }, { x: 500, y: 400 });
  assertEquals(connected(scene), ['connect {"x":300,"y":300}>{"x":500,"y":400} "auto">"auto"']);
  assertEquals(scene.state.tool, "select");
  // From the board to a card, the end snaps to it.
  const toCard = lineToolScene();
  drag(toCard.input, { x: 300, y: 25 }, { x: 148, y: 25 });
  assertEquals(connected(toCard), ['connect {"x":300,"y":25}>b "auto">"right"']);
  // Shift holds it to 45 degree steps from the free start.
  const held = lineToolScene();
  drag(held.input, { x: 300, y: 300 }, { x: 500, y: 310 }, { ...NO_MODIFIERS, shift: true });
  assertEquals(connected(held), ['connect {"x":300,"y":300}>{"x":500,"y":300} "auto">"auto"']);
});

Deno.test("scene input: a line tool click on the board draws a 200 unit line; on a card nothing", () => {
  const board = lineToolScene();
  board.input.down({ x: 300, y: 300 }, 0, NO_MODIFIERS);
  board.input.up({ x: 301, y: 300 }, NO_MODIFIERS);
  assertEquals(connected(board), [
    `connect {"x":300,"y":300}>{"x":${300 + CLICK_LINE},"y":300} "auto">"auto"`,
  ]);
  assertEquals(board.state.tool, "select");
  const card = lineToolScene();
  card.input.down({ x: 10, y: 10 }, 0, NO_MODIFIERS);
  card.input.up({ x: 10, y: 10 }, NO_MODIFIERS);
  assertEquals([connected(card), dropped(card), card.state.tool], [[], [], "connect"]);
});

/**
 * The line tool's scene with the dots answered as the scene answers them: those of the block the
 * last decorations hover, and none on a block locked in place or held by someone else (ADR-0697).
 */
function lineToolDots(
  overrides: Partial<InputHost> = {},
  scene: FakeScene = lineToolScene(),
): {
  readonly scene: FakeScene;
  readonly input: SceneInput;
} {
  const input = inputWith(scene, {
    dotAt: (point) => {
      const id = scene.decorations.at(-1)?.hover ?? null;
      const found = id === null ? undefined : scene.blocks.get(id);
      if (id === null || found === undefined) return undefined;
      if (scene.state.lockedInPlace.has(id) || scene.state.locks.has(id)) return undefined;
      const side = dotAt(found, point, scene.state.camera.zoom);
      return side === undefined ? undefined : { block: id, side };
    },
    nearDots: (id, point) => {
      const found = scene.blocks.get(id);
      return found !== undefined && nearDots(found, point, scene.state.camera.zoom);
    },
    ...overrides,
  });
  return { scene, input };
}

Deno.test("line tool dots: pointing at a block hovers it, and the hover lasts across the gap to a dot", () => {
  const { scene, input } = lineToolDots();
  input.move({ x: 25, y: 25 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "a");
  // Down from a's bottom side to its dot, 20 pixels out, a pixel at a time.
  for (let y = 25; y <= 70; y++) {
    input.move({ x: 25, y }, NO_MODIFIERS);
    assertEquals(lastDecorations(scene).hover, "a", `at ${y}`);
    assertEquals(scene.cursors.at(-1), "crosshair");
  }
  assertEquals(lastDecorations(scene).hoverDot, { block: "a", side: "bottom" });
  // Past the dots nothing is hovered, and the empty board alone hovers nothing.
  input.move({ x: 25, y: 90 }, NO_MODIFIERS);
  assertEquals([lastDecorations(scene).hover, lastDecorations(scene).hoverDot], [null, null]);
  input.move({ x: 25, y: 62 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, null);
});

Deno.test("line tool dots: the block under the pointer takes the hover from the one left", () => {
  const { scene, input } = lineToolDots();
  input.move({ x: 25, y: 25 }, NO_MODIFIERS);
  input.move({ x: 110, y: 25 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "b");
});

/**
 * The line tool over a note `a`, 200 units square at 0,0, in a frame whose right border is `gap`
 * units from the note and whose top border is 4 units above it, with a note `b` far outside.
 */
function noteByBorder(gap: number, zoom: number) {
  const scene = fakeScene([
    ["frame", block("frame", -400, -4, 600 + gap, 1000)],
    ["a", block("note", 0, 0, 200, 200)],
    ["b", block("note", 2000, 0, 200, 200)],
  ]);
  scene.state.tool = "connect";
  scene.state.camera = { ...scene.state.camera, zoom };
  return lineToolDots({}, scene);
}

Deno.test("line tool dots: a frame's border in the gap does not take the dots from a block", () => {
  // Each gap in board units: the border lies on the way to the dot, on it, or just past it.
  const gaps: [zoom: number, gaps: number[]][] = [
    [1, [0, 8, 16, 20, 24, 50]],
    [0.25, [0, 10, 40, 80, 100, 200]],
  ];
  for (const [zoom, each] of gaps) {
    for (const gap of each) {
      const at = `a gap of ${gap} at ${zoom}`;
      const { scene, input } = noteByBorder(gap, zoom);
      const screen = (x: number) => ({ x: x * zoom, y: 100 * zoom });
      const dot = 200 + 20 / zoom;
      for (let x = 100; x <= dot; x += 1) {
        input.move(screen(x), NO_MODIFIERS);
        assertEquals(lastDecorations(scene).hover, "a", `${at}, pointer at ${x}`);
      }
      assertEquals(lastDecorations(scene).hoverDot, { block: "a", side: "right" }, at);
      drag(input, screen(dot), screen(2100));
      assertEquals(connected(scene), ['connect a>b "right">"auto"'], at);
    }
  }
});

Deno.test("line tool dots: a frame's name in the gap does not take the dots from a block", () => {
  const { scene, input } = noteByBorder(300, 1);
  for (let y = 100; y >= -20; y--) {
    input.move({ x: 100, y }, NO_MODIFIERS);
    assertEquals(lastDecorations(scene).hover, "a", `pointer at ${y}`);
  }
  assertEquals(lastDecorations(scene).hoverDot, { block: "a", side: "top" });
});

Deno.test("line tool dots: a frame's border pointed at from elsewhere is the frame's", () => {
  for (const zoom of [1, 0.25]) {
    const { scene, input } = noteByBorder(16, zoom);
    // Straight to the border beside the note, from the empty board outside the frame.
    input.move({ x: 700 * zoom, y: 100 * zoom }, NO_MODIFIERS);
    input.move({ x: 216 * zoom, y: 100 * zoom }, NO_MODIFIERS);
    assertEquals(lastDecorations(scene).hover, "frame", String(zoom));
    drag(input, { x: 216 * zoom, y: 100 * zoom }, { x: 2100 * zoom, y: 100 * zoom });
    assertEquals(connected(scene).map((line) => line.split(" ")[1]), ["frame>b"], String(zoom));
  }
  // From the note, past the reach of its dots, the border is the frame's too.
  const { scene, input } = noteByBorder(60, 1);
  input.move({ x: 100, y: 100 }, NO_MODIFIERS);
  input.move({ x: 260, y: 100 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "frame");
});

Deno.test("line tool dots: a press on a frame's border in the gap, off the dot, starts at the frame", () => {
  const { scene, input } = noteByBorder(6, 1);
  input.move({ x: 100, y: 100 }, NO_MODIFIERS);
  input.move({ x: 206, y: 100 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "a");
  assertEquals(lastDecorations(scene).hoverDot, null);
  drag(input, { x: 206, y: 100 }, { x: 2100, y: 100 });
  assertEquals(connected(scene).map((line) => line.split(" ")[1]), ["frame>b"]);
});

Deno.test("line tool dots: a card in the gap takes the hover, with a frame's border there or not", () => {
  const { scene, input } = noteByBorder(16, 1);
  scene.blocks.set("near", block("note", 205, 50, 100, 100));
  input.move({ x: 100, y: 100 }, NO_MODIFIERS);
  input.move({ x: 210, y: 100 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "near");
});

Deno.test("line tool dots: a drag from a dot starts the line at that side", () => {
  const joined = lineToolDots();
  joined.input.move({ x: 25, y: 25 }, NO_MODIFIERS);
  joined.input.move({ x: 25, y: 70 }, NO_MODIFIERS);
  drag(joined.input, { x: 25, y: 70 }, { x: 125, y: 25 });
  assertEquals(connected(joined.scene), ['connect a>b "bottom">"auto"']);
  assertEquals(joined.scene.state.tool, "select");
  // With no block pointed at first there is no dot, so the line starts free there.
  const free = lineToolDots();
  drag(free.input, { x: 25, y: 70 }, { x: 125, y: 25 });
  assertEquals(connected(free.scene), ['connect {"x":25,"y":70}>b "auto">"auto"']);
});

Deno.test("line tool dots: a click on a dot adds no copy and no line, and keeps the tool", () => {
  const { scene, input } = lineToolDots();
  input.move({ x: 25, y: 25 }, NO_MODIFIERS);
  input.move({ x: 25, y: 70 }, NO_MODIFIERS);
  click(input, { x: 25, y: 70 });
  assertEquals(scene.log.filter((line) => /^(quick|connect|drop|create)/.test(line)), []);
  assertEquals(scene.state.tool, "connect");
});

Deno.test("line tool dots: a block locked in place, held or gone gives no dot to start from", () => {
  const rules: ((scene: FakeScene) => void)[] = [
    (scene) => scene.state.lockedInPlace.add("a"),
    (scene) => scene.state.locks.set("a", "Sam"),
    (scene) => scene.blocks.delete("a"),
  ];
  for (const [index, rule] of rules.entries()) {
    const { scene, input } = lineToolDots();
    input.move({ x: 25, y: 25 }, NO_MODIFIERS);
    rule(scene);
    drag(input, { x: 25, y: 70 }, { x: 125, y: 25 });
    assertEquals(connected(scene), ['connect {"x":25,"y":70}>b "auto">"auto"'], String(index));
  }
});

Deno.test("line tool dots: a read-only board hovers nothing and starts nothing", () => {
  const { scene, input } = lineToolDots({ readOnly: () => true, refusedWrite: () => {} });
  input.move({ x: 25, y: 25 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, null);
  drag(input, { x: 25, y: 25 }, { x: 125, y: 25 });
  assertEquals([connected(scene), dropped(scene)], [[], []]);
});

Deno.test("hostile: a pointer that is no number leaves the line tool's hover sound", () => {
  const { scene, input } = lineToolDots();
  input.move({ x: 25, y: 25 }, NO_MODIFIERS);
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    input.move({ x: value, y: 25 }, NO_MODIFIERS);
    input.down({ x: value, y: 25 }, 0, NO_MODIFIERS);
    input.up({ x: value, y: 25 }, NO_MODIFIERS);
  }
  assertEquals([connected(scene), scene.nonFinite], [[], []]);
});

Deno.test("hostile: a free line back on its own start, or a pointer that is no number, draws nothing", () => {
  const back = lineToolScene();
  back.input.down({ x: 300, y: 300 }, 0, NO_MODIFIERS);
  back.input.move({ x: 400, y: 300 }, NO_MODIFIERS);
  back.input.move({ x: 300, y: 300 }, NO_MODIFIERS);
  back.input.up({ x: 300, y: 300 }, NO_MODIFIERS);
  assertEquals([connected(back), back.state.tool], [[], "connect"]);
  const broken = lineToolScene();
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    broken.input.down({ x: 300, y: 300 }, 0, NO_MODIFIERS);
    broken.input.move({ x: value, y: 300 }, NO_MODIFIERS);
    broken.input.up({ x: value, y: 300 }, NO_MODIFIERS);
    broken.input.down({ x: value, y: value }, 0, NO_MODIFIERS);
    broken.input.up({ x: value, y: value }, NO_MODIFIERS);
  }
  assertEquals(broken.nonFinite, []);
});

Deno.test("scene input: the add tools create where pressed, then go back to select", () => {
  // Every kind here draws a box (#58, ADR-0417 P2), a sticky's keeping its proportions, so a
  // click adds it on the release.
  for (const kind of ["note", "sticky", "frame", "shape"] as const) {
    const scene = fakeScene();
    scene.state.camera = { x: -100, y: 0, zoom: 0.5 };
    scene.state.tool = kind;
    scene.input.down({ x: 30, y: 40 }, 0, NO_MODIFIERS);
    const draws = rulesFor(kind).addDrag !== null;
    assertEquals(scene.input.busy, draws, kind);
    scene.input.up({ x: 30, y: 40 }, NO_MODIFIERS);
    assertEquals(scene.log, [`create ${kind} -40,80`]);
    assertEquals(scene.state.tool, "select");
    assertEquals(scene.gestures, [], "a click is no gesture");
  }
  // A board link needs the board it links to, so its tool, picked anyway, creates nothing.
  const scene = fakeScene();
  scene.state.tool = "boardLink";
  scene.input.down({ x: 30, y: 40 }, 0, NO_MODIFIERS);
  scene.input.up({ x: 30, y: 40 }, NO_MODIFIERS);
  assertFalse(scene.log.some((entry) => entry.startsWith("create")), scene.log.join("; "));
});

Deno.test("scene input: a locked add tool stays after each placement, one block a click (#175)", () => {
  for (const kind of ["note", "sticky", "frame", "shape", "textBlock"] as const) {
    const scene = fakeScene();
    scene.state.tool = kind;
    scene.state.toolLocked = true;
    // Ten quick clicks in a row, each in its own place: ten blocks, the tool kept throughout.
    for (let at = 0; at < 10; at++) {
      scene.input.down({ x: 30 + at * 40, y: 40 }, 0, NO_MODIFIERS);
      scene.input.up({ x: 30 + at * 40, y: 40 }, NO_MODIFIERS);
      assertEquals(scene.state.tool, kind, `${kind} after click ${at + 1}`);
    }
    const created = scene.log.filter((entry) => entry.startsWith(`create ${kind}`));
    assertEquals(created.length, 10, `${kind}: ${scene.log.join("; ")}`);
    // Unlocked again, the next placement goes back to Select.
    scene.state.toolLocked = false;
    scene.input.down({ x: 30, y: 400 }, 0, NO_MODIFIERS);
    scene.input.up({ x: 30, y: 400 }, NO_MODIFIERS);
    assertEquals(scene.state.tool, "select", kind);
  }
  // A drawn box with a locked frame tool keeps the tool too.
  const drawn = fakeScene();
  drawn.state.tool = "frame";
  drawn.state.toolLocked = true;
  drag(drawn.input, { x: 10, y: 10 }, { x: 200, y: 160 });
  drag(drawn.input, { x: 300, y: 10 }, { x: 500, y: 160 });
  assertEquals(drawn.log.filter((entry) => entry.startsWith("create frame")).length, 2);
  assertEquals(drawn.state.tool, "frame");
  // A canceled draw places nothing and leaves the lock as it is.
  drawn.input.down({ x: 600, y: 10 }, 0, NO_MODIFIERS);
  drawn.input.move({ x: 700, y: 100 }, NO_MODIFIERS);
  assert(drawn.input.cancel());
  assertEquals(drawn.log.filter((entry) => entry.startsWith("create frame")).length, 2);
  assertEquals([drawn.state.tool, drawn.state.toolLocked], ["frame", true]);
});

Deno.test("scene input: a locked line tool draws line after line (#175)", () => {
  const scene = lineToolScene();
  scene.state.toolLocked = true;
  drag(scene.input, { x: 300, y: 300 }, { x: 500, y: 400 });
  drag(scene.input, { x: 10, y: 10 }, { x: 120, y: 10 });
  assertEquals(connected(scene).length, 2);
  assertEquals(scene.state.tool, "connect");
});

Deno.test("scene input: only one-time tools lock (#175)", () => {
  assertFalse(lockableTool("select"));
  assertFalse(lockableTool("hand"));
  // The pen and the stamp tool stay on their own, as in the reference whiteboard, so there is
  // nothing to lock (#167,
  // #1310).
  for (const tool of ["connect", ...addTools()] as const) {
    const fields = isBlockKind(tool) ? definitionOf(tool).fields : undefined;
    const persistent = fields?.points === true || fields?.stamp === true;
    assertEquals(lockableTool(tool), !persistent, tool);
  }
});

Deno.test("scene input: the wheel pans, zooms a notch smoothly and pinches at once", () => {
  const scene = fakeScene();
  const { input } = scene;
  // A touchpad scroll on both axes pans the view.
  input.wheel({ x: 400, y: 300 }, wheelInput({ deltaX: 10, deltaY: 20, time: 0 }));
  assertEquals(scene.state.camera, { x: 10, y: 20, zoom: 1 });

  // A whole mouse notch, after a pause, scrolls the board down, as in the reference whiteboard.
  input.wheel({ x: 400, y: 300 }, wheelInput({ deltaY: 100, time: 1000 }));
  assertEquals(scene.state.camera, { x: 10, y: 120, zoom: 1 });
  // With Ctrl, a notch eases a fixed zoom step about the pointer.
  input.wheel({ x: 400, y: 300 }, wheelInput({ deltaY: 100, ctrlKey: true, time: 1050 }));
  assertEquals(scene.log, [`zoom 400,300 ${1 / 1.2}`]);
  assertEquals(scene.state.camera, { x: 10, y: 120, zoom: 1 });

  // A pinch arrives as Ctrl with the wheel and zooms at once about the pointer.
  const before = screenToBoard(scene.state.camera, { x: 400, y: 300 });
  input.wheel({ x: 400, y: 300 }, wheelInput({ deltaY: -10, ctrlKey: true, time: 2000 }));
  assertAlmostEquals(scene.state.camera.zoom, Math.exp(0.1));
  const after = screenToBoard(scene.state.camera, { x: 400, y: 300 });
  assertAlmostEquals(after.x, before.x);
  assertAlmostEquals(after.y, before.y);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: zoomBy zooms about the point and refuses a bad factor or point", () => {
  const scene = fakeScene();
  const { input } = scene;
  const point = { x: 400, y: 300 };
  const before = screenToBoard(scene.state.camera, point);
  input.zoomBy(point, 2);
  assertAlmostEquals(scene.state.camera.zoom, 2);
  const after = screenToBoard(scene.state.camera, point);
  assertAlmostEquals(after.x, before.x);
  assertAlmostEquals(after.y, before.y);
  const kept = scene.state.camera;
  for (const factor of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) input.zoomBy(point, factor);
  input.zoomBy({ x: Number.NaN, y: 1 }, 2);
  assertEquals(scene.state.camera, kept);
  // The zoom is clamped, never blanked or flung.
  for (let i = 0; i < 200; i++) input.zoomBy(point, 1e9);
  assertEquals(scene.nonFinite, []);
  assertEquals(scene.state.camera.zoom, MAX_ZOOM);
});

Deno.test("scene input: Mouse or trackpad reads every wheel as the device chosen", () => {
  const scene = fakeScene();
  const { input } = scene;
  assertEquals(input.navigationMode, "auto");
  // As a mouse, a touchpad's diagonal scroll moves the view up and down only.
  input.setNavigationMode("mouse");
  input.wheel({ x: 400, y: 300 }, wheelInput({ deltaX: 10, deltaY: 20, time: 0 }));
  assertEquals(scene.state.camera, { x: 0, y: 20, zoom: 1 });
  // As a touchpad, a whole mouse notch with a sideways part pans on both axes.
  input.setNavigationMode("trackpad");
  input.wheel({ x: 400, y: 300 }, wheelInput({ deltaX: 4, deltaY: 100, time: 2000 }));
  assertEquals(scene.state.camera, { x: 4, y: 120, zoom: 1 });
  // A pinch still zooms at once whatever the mode.
  input.wheel({ x: 400, y: 300 }, wheelInput({ deltaY: -10, ctrlKey: true, time: 3000 }));
  assertAlmostEquals(scene.state.camera.zoom, Math.exp(0.1));
  // A mode that is not one of the three reads as "auto".
  Reflect.apply(input.setNavigationMode, input, ["__proto__"]);
  assertEquals(input.navigationMode, "auto");
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a wheel event that cannot be read leaves the view alone", () => {
  const scene = fakeScene();
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    scene.input.wheel({ x: 10, y: 10 }, wheelInput({ deltaX: value, deltaY: value }));
  }
  assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 });
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a drag under way follows the view when it moves", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 100, y: 50 }, NO_MODIFIERS);
  assertEquals(lastPreview(scene)?.get("a")?.x, 50);
  input.wheel({ x: 100, y: 50 }, wheelInput({ deltaX: 30 }));
  assertEquals(lastPreview(scene)?.get("a")?.x, 80);

  // An eased zoom moves the camera outside the engine, then asks it to follow.
  scene.state.camera = { x: 40, y: 0, zoom: 1 };
  input.refollow();
  assertEquals(lastPreview(scene)?.get("a")?.x, 90);
  input.up({ x: 100, y: 50 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@90,0"]);
});

Deno.test("scene input: a marquee under way follows the view when it moves", () => {
  const scene = marqueeScene();
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 120, y: 120 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a"]);
  scene.input.wheel({ x: 120, y: 120 }, wheelInput({ deltaX: 200, deltaY: 1 }));
  assertEquals(scene.state.selection, ["a", "b"]);
});

Deno.test("scene input: edge pan moves the view during a drag held near the edge", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 790, y: 300 }, NO_MODIFIERS);
  const speed = edgePanSpeed(790, VIEWPORT.width);
  assert(input.edgePan(16));
  assertAlmostEquals(scene.state.camera.x, speed * 16);
  assertAlmostEquals(lastPreview(scene)?.get("a")?.x ?? Number.NaN, 740 + speed * 16);

  // Elapsed time is held between 0 and 50 milliseconds, and anything not finite counts as 0.
  assert(input.edgePan(1000));
  assertAlmostEquals(scene.state.camera.x, speed * 66);
  for (const elapsed of [Number.NaN, Number.POSITIVE_INFINITY, -10, -0]) {
    assert(input.edgePan(elapsed));
    assertAlmostEquals(scene.state.camera.x, speed * 66);
  }
  input.up({ x: 790, y: 300 }, NO_MODIFIERS);
  assertEquals(commits(scene), [`move a@${Math.round(740 + speed * 66)},250`]);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: edge pan also runs during a resize and a marquee", () => {
  const resize = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  resize.state.selection = ["frame"];
  resize.input.down({ x: 300, y: 200 }, 0, NO_MODIFIERS);
  resize.input.move({ x: 300, y: 595 }, NO_MODIFIERS);
  assert(resize.input.edgePan(10));
  assert(resize.state.camera.y > 0);

  const marquee = marqueeScene();
  marquee.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  marquee.input.move({ x: 5, y: 300 }, NO_MODIFIERS);
  assert(marquee.input.edgePan(10));
  assert(marquee.state.camera.x < 0);
});

Deno.test("scene input: edge pan does nothing away from the edges or outside a drag", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  assertFalse(input.edgePan(16));
  input.move({ x: 795, y: 595 }, NO_MODIFIERS);
  assertFalse(input.edgePan(16));

  // A press that has not traveled and a pan do not edge pan.
  input.down({ x: 795, y: 50 }, 0, NO_MODIFIERS);
  assertFalse(input.edgePan(16));
  input.cancel();
  input.down({ x: 400, y: 300 }, 1, NO_MODIFIERS);
  input.move({ x: 795, y: 300 }, NO_MODIFIERS);
  const panned = scene.state.camera;
  assertFalse(input.edgePan(16));
  assertEquals(scene.state.camera, panned);
  input.up({ x: 795, y: 300 }, NO_MODIFIERS);

  // A drag held in the middle of the board does not move it.
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 400, y: 300 }, NO_MODIFIERS);
  assertFalse(input.edgePan(16));
  assertEquals(scene.state.camera, panned);
});

Deno.test("scene input: edge pan scrolls the view during a lasso, and the loop takes the board under the pointer (#1308)", () => {
  // A press with the lasso at the edge that has not traveled leaves the view where it is.
  const still = lassoScene();
  still.input.down({ x: 795, y: 300 }, 0, NO_MODIFIERS);
  still.input.move({ x: 796, y: 300 }, NO_MODIFIERS);
  assertFalse(still.input.edgePan(16));
  assertEquals(still.scene.state.camera, { x: 0, y: 0, zoom: 1 });
  const { scene, input } = lassoScene();
  scene.blocks.set("far", block("note", 900, 20, 80, 80));
  // The notes stand 200 pixels down the view, clear of its top edge.
  scene.state.camera = { x: 0, y: -200, zoom: 1 };
  input.down({ x: 140, y: 200 }, 0, NO_MODIFIERS);
  input.move({ x: 800, y: 200 }, NO_MODIFIERS);
  // The pointer resting at the right edge scrolls the board, a point taken each frame.
  for (let frame = 0; frame < 6; frame++) assert(input.edgePan(50), `frame ${frame}`);
  assertAlmostEquals(scene.state.camera.x, EDGE_SPEED * 300);
  const loop = lastDecorations(scene).lasso ?? [];
  assertEquals(loop.length, 8);
  assertAlmostEquals(loop.at(-1)?.x ?? Number.NaN, 800 + EDGE_SPEED * 300);
  input.move({ x: 800, y: 350 }, NO_MODIFIERS);
  input.move({ x: 140 - EDGE_SPEED * 300, y: 350 }, NO_MODIFIERS);
  input.up({ x: 140 - EDGE_SPEED * 300, y: 350 }, NO_MODIFIERS);
  // The note past the first view's edge is held whole by the loop the scroll grew.
  assertEquals(scene.state.selection, ["b", "c", "far"]);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a lasso takes the board point under a resting pointer as the view moves (#1308)", () => {
  const { scene, input } = lassoScene();
  input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  input.move({ x: 200, y: 100 }, NO_MODIFIERS);
  // A wheel pan under the resting pointer adds the board point it now rests on.
  input.wheel({ x: 200, y: 100 }, wheelInput({ deltaY: 30 }));
  assertEquals(lastDecorations(scene).lasso?.at(-1), { x: 200, y: 130 });
  // A zoom about the pointer leaves its board point in place, so nothing more joins the loop.
  input.zoomBy({ x: 200, y: 100 }, 2);
  assertEquals(lastDecorations(scene).lasso?.length, 3);
  // At twice the zoom, one board unit is two screen pixels: a step's travel is half as far.
  scene.state.camera = { ...scene.state.camera, y: scene.state.camera.y + LASSO_STEP / 2 };
  input.refollow();
  assertEquals(lastDecorations(scene).lasso?.length, 4);
  input.cancel();
});

Deno.test("scene input: the text tool's width box scrolls at the edge and follows the camera (#1308)", () => {
  const scene = fakeScene();
  scene.state.tool = "textBlock";
  const { input } = scene;
  // A press that has not drawn a box yet is a click, and a click never scrolls.
  input.down({ x: 795, y: 300 }, 0, NO_MODIFIERS);
  assertFalse(input.edgePan(16));
  input.cancel();
  input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  input.move({ x: 800, y: 300 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).draft, { x: 100, y: 100, w: 700, h: 200 });
  assert(input.edgePan(50));
  assert(input.edgePan(50));
  assertEquals(lastDecorations(scene).draft, { x: 100, y: 100, w: 780, h: 200 });
  // A zoom without the pointer moving draws the box to the board point now under it.
  input.zoomBy({ x: 400, y: 300 }, 2);
  const under = screenToBoard(scene.state.camera, { x: 800, y: 300 });
  assertEquals(lastDecorations(scene).draft, {
    x: 100,
    y: 100,
    w: under.x - 100,
    h: under.y - 100,
  });
  input.up({ x: 800, y: 300 }, NO_MODIFIERS);
  assertEquals(scene.log, [`create textBlock 100,100 w${Math.round(under.x - 100)}`]);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a bend handle scrolls the view at the edge once it has traveled (#1308)", () => {
  const scene = bendScene();
  const { input } = scene;
  input.down({ x: 310, y: 100 }, 0, NO_MODIFIERS);
  assertFalse(input.edgePan(16), "a press on the handle has not traveled");
  input.move({ x: 310, y: 600 }, NO_MODIFIERS);
  assert(input.edgePan(50));
  assertEquals(scene.state.camera.y, EDGE_SPEED * 50);
  // The bend follows the board point under the pointer as the view scrolls.
  const bent = `[{"x":310,"y":${600 + EDGE_SPEED * 50}}]`;
  assertEquals(scene.log.at(-1), `bend preview line ${bent}`);
  input.up({ x: 310, y: 600 }, NO_MODIFIERS);
  assertEquals(bends(scene), [`bend line ${bent}`]);
});

Deno.test("scene input: a label slid along its line scrolls at the edge and follows the camera (#1308)", () => {
  const { scene, input, previews, moves, setShare } = labelScene();
  // A long line: the share is the board x over 2000, from -1000.
  setShare((point) => (point.x + 1000) / 2000);
  input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  input.move({ x: 800, y: 100 }, NO_MODIFIERS);
  assertEquals(previews, [0.9]);
  assert(input.edgePan(50));
  assertEquals(scene.state.camera.x, EDGE_SPEED * 50);
  assertEquals(previews.at(-1), (1800 + EDGE_SPEED * 50) / 2000);
  // An eased zoom moves the camera outside the engine; the label follows the pointer's point.
  scene.state.camera = { x: 100, y: 0, zoom: 2 };
  input.refollow();
  assertEquals(previews.at(-1), 0.75);
  input.up({ x: 800, y: 100 }, NO_MODIFIERS);
  assertEquals(moves, [0.75]);
});

/**
 * Each gesture #1308 brought to edge auto-pan, started and held at the right edge: a lasso, a
 * text box's width, a bend handle and a label, each with what its release would send.
 */
const EDGE_GESTURES: readonly {
  name: string;
  start: () => { scene: FakeScene; input: SceneInput; sent: () => readonly unknown[] };
}[] = [
  {
    name: "lasso",
    start: () => {
      const { scene, input, loops } = lassoScene();
      input.down({ x: 400, y: 10 }, 0, NO_MODIFIERS);
      input.move({ x: 800, y: 300 }, NO_MODIFIERS);
      return { scene, input, sent: () => loops };
    },
  },
  {
    name: "draft",
    start: () => {
      const scene = fakeScene();
      scene.state.tool = "textBlock";
      scene.input.down({ x: 400, y: 100 }, 0, NO_MODIFIERS);
      scene.input.move({ x: 800, y: 300 }, NO_MODIFIERS);
      return { scene, input: scene.input, sent: () => scene.log };
    },
  },
  {
    name: "bend",
    start: () => {
      const scene = bendScene();
      scene.input.down({ x: 310, y: 100 }, 0, NO_MODIFIERS);
      scene.input.move({ x: 800, y: 300 }, NO_MODIFIERS);
      return { scene, input: scene.input, sent: () => bends(scene) };
    },
  },
  {
    name: "label",
    start: () => {
      const { scene, input, moves } = labelScene();
      input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
      input.move({ x: 800, y: 300 }, NO_MODIFIERS);
      return { scene, input, sent: () => moves };
    },
  },
];

Deno.test("adversarial: undo or a lost pointer capture mid edge pan stops the scroll and sends nothing (#1308)", () => {
  for (const { name, start } of EDGE_GESTURES) {
    const { scene, input, sent } = start();
    assert(input.edgePan(50), name);
    // Undo mid-drag and a lost pointer capture both cancel the gesture under way.
    assert(input.cancel(), name);
    const camera = scene.state.camera;
    assertFalse(input.edgePan(50), `${name} after the cancel`);
    assertEquals(scene.state.camera, camera, name);
    assertGestureDecorationsCleared(scene);
    assertEquals(lastDecorations(scene).lasso, undefined, name);
    input.up({ x: 800, y: 300 }, NO_MODIFIERS);
    assertEquals(sent(), [], name);
  }
});

Deno.test("hostile: edge pan during the new gestures takes broken frame times and keeps the camera finite (#1308)", () => {
  for (const { name, start } of EDGE_GESTURES) {
    const { scene, input } = start();
    const before = scene.state.camera;
    for (const elapsed of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5]) {
      assert(input.edgePan(elapsed), name);
    }
    assertEquals(scene.state.camera, before, `${name}: a broken frame time moves nothing`);
    // A frame after the window was hidden counts as 50 milliseconds, never a jump.
    assert(input.edgePan(10_000), name);
    assertAlmostEquals(scene.state.camera.x - before.x, EDGE_SPEED * 50);
    input.cancel();
    assertEquals(scene.nonFinite, [], name);
  }
});

Deno.test("scene input: drawing a line pans at the edge to reach a block off screen (#474)", () => {
  // A note on screen, and a sticky past the right edge of the 800 pixel view.
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["far", block("sticky", 1200, 250, 100, 100)],
  ]);
  scene.state.tool = "connect";
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 790, y: 300 }, NO_MODIFIERS);
  assertEquals(scene.connectorPreviews.at(-1)?.point, { x: 790, y: 300 });
  // Held at the edge, the view moves and the line's end follows the pointer across the board.
  assert(input.edgePan(16));
  assert(scene.state.camera.x > 0, "the view moved right");
  const followed = scene.connectorPreviews.at(-1)?.point.x ?? 0;
  assertAlmostEquals(followed, 790 + scene.state.camera.x, 0.01);
  for (let frame = 0; frame < 200 && scene.connectorPreviews.at(-1)?.target === null; frame++) {
    input.edgePan(50);
  }
  assertEquals(scene.connectorPreviews.at(-1)?.target?.block, "far", "the end over the sticky");
  input.up({ x: 790, y: 300 }, NO_MODIFIERS);
  assertEquals(connected(scene).length, 1);
  assert(connected(scene)[0]?.startsWith("connect a>far "), connected(scene).join());
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: dragging a line's end pans at the edge too (#474)", () => {
  const scene = reconnectScene();
  scene.input.down({ x: 400, y: 100 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 400, y: 595 }, NO_MODIFIERS);
  assert(scene.input.edgePan(16));
  assert(scene.state.camera.y > 0, "the view moved down");
  scene.input.up({ x: 400, y: 595 }, NO_MODIFIERS);
  // Dropped where the view took it, on the empty board below: the end is freed there.
  const camera = scene.state.camera;
  assertEquals(reconnects(scene), [
    `reconnect line to ${JSON.stringify(freeAt(400 + camera.x, 595 + camera.y))} "auto"`,
  ]);
});

/**
 * A free end's point as a drop keeps it, two decimal places.
 */
function freeAt(x: number, y: number): { x: number; y: number } {
  return { x: Math.round(x * 100) / 100 + 0, y: Math.round(y * 100) / 100 + 0 };
}

/**
 * Starts each kind of gesture on a fresh scene, for the cancel and second button tests.
 */
const GESTURE_STARTS: readonly { name: string; start: (scene: FakeScene) => void }[] = [
  { name: "press", start: (scene) => scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS) },
  {
    name: "move",
    start: (scene) => {
      scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
      scene.input.move({ x: 260, y: 90 }, NO_MODIFIERS);
    },
  },
  {
    name: "resize",
    start: (scene) => {
      scene.state.selection = ["a"];
      scene.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
      scene.input.move({ x: 160, y: 140 }, NO_MODIFIERS);
    },
  },
  {
    name: "marquee",
    start: (scene) => {
      scene.input.down({ x: 500, y: 500 }, 0, NO_MODIFIERS);
      scene.input.move({ x: 150, y: 150 }, NO_MODIFIERS);
    },
  },
  {
    name: "pan",
    start: (scene) => {
      scene.input.down({ x: 500, y: 500 }, 1, NO_MODIFIERS);
      scene.input.move({ x: 520, y: 500 }, NO_MODIFIERS);
    },
  },
  {
    name: "connect",
    start: (scene) => {
      scene.state.tool = "connect";
      scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
      scene.input.move({ x: 250, y: 50 }, NO_MODIFIERS);
    },
  },
];

/**
 * A board of two cards for the gesture tests: a at the origin and b beside it.
 */
function twoCards(): FakeScene {
  return fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 200, 0, 100, 100)],
  ]);
}

Deno.test("scene input: cancel during each gesture clears what it drew and commits nothing", () => {
  for (const { name, start } of GESTURE_STARTS) {
    const scene = twoCards();
    start(scene);
    assert(scene.input.busy, name);
    const selection = scene.state.selection;
    const log = [...scene.log];
    assert(scene.input.cancel(), name);
    assertFalse(scene.input.busy, name);
    assertEquals(lastPreview(scene), null, name);
    assertEquals(scene.connectorPreviews.at(-1) ?? null, null, name);
    assertGestureDecorationsCleared(scene);
    // Releasing afterwards does nothing more: no click, no commit, no connector.
    scene.input.up({ x: 250, y: 50 }, NO_MODIFIERS);
    assertEquals(commits(scene), [], name);
    assertEquals(scene.log.filter((line) => line.startsWith("connect")), [], name);
    if (name !== "marquee") assertEquals(scene.log, log, name);
    if (name === "marquee") assertEquals(scene.state.selection, []);
    else assertEquals(scene.state.selection, selection, name);
  }
});

Deno.test("scene input: cancel with no gesture under way reports nothing to stop", () => {
  const scene = twoCards();
  assertFalse(scene.input.cancel());
  assertEquals(scene.previews, []);
  assertEquals(scene.decorations, []);
});

Deno.test("scene input: a second button down during a gesture is ignored", () => {
  for (const { name, start } of GESTURE_STARTS) {
    for (const button of [0, 1, 2]) {
      const scene = twoCards();
      start(scene);
      const camera = scene.state.camera;
      const log = [...scene.log];
      scene.input.down({ x: 250, y: 50 }, button, NO_MODIFIERS);
      assertEquals(scene.state.camera, camera, `${name} ${button}`);
      assertEquals(scene.log, log, `${name} ${button}`);
      assert(scene.input.busy, `${name} ${button}`);
    }
  }
});

Deno.test("scene input: a move survives a middle button pressed during it", () => {
  const scene = twoCards();
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 60, y: 70 }, NO_MODIFIERS);
  input.down({ x: 60, y: 70 }, 1, NO_MODIFIERS);
  input.move({ x: 90, y: 70 }, NO_MODIFIERS);
  assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 });
  input.up({ x: 90, y: 70 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@40,20"]);
});

Deno.test("scene input: leaving the board during a gesture keeps it", () => {
  const scene = twoCards();
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 50 }, NO_MODIFIERS);
  input.leave();
  assert(input.busy);
  assertFalse(scene.pointers.includes(null));
  input.up({ x: 90, y: 50 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@40,0"]);
});

Deno.test("scene input: leaving the board idle hides the pointer and the hover", () => {
  const scene = twoCards();
  const { input } = scene;
  input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "a");
  assertEquals(scene.pointers.at(-1), { x: 50, y: 50 });
  input.leave();
  assertEquals(scene.pointers.at(-1), null);
  assertEquals(lastDecorations(scene), NO_DECORATIONS);
  const drawn = scene.decorations.length;
  input.leave();
  assertEquals(scene.decorations.length, drawn);
  assertFalse(input.edgePan(16));
});

Deno.test("scene input: the cursor says what a press over a handle would do", () => {
  const scene = fakeScene([
    ["frame", block("frame", 100, 100, 200, 100)],
    ["card", block("note", 500, 100, 100, 100)],
  ]);
  scene.state.selection = ["frame"];
  const cases: [Point, string][] = [
    [{ x: 300, y: 200 }, "nwse-resize"],
    [{ x: 200, y: 100 }, "ns-resize"],
    [{ x: 300, y: 100 }, "nesw-resize"],
    [{ x: 300, y: 150 }, "ew-resize"],
    [{ x: 150, y: 150 }, "default"],
    [{ x: 550, y: 150 }, "default"],
  ];
  for (const [point, cursor] of cases) {
    scene.input.move(point, NO_MODIFIERS);
    assertEquals(scene.cursors.at(-1), cursor, `${point.x},${point.y}`);
  }
  assertEquals(lastDecorations(scene).hover, "card");
  // The cursor is set only when it changes.
  const count = scene.cursors.length;
  scene.input.move({ x: 551, y: 150 }, NO_MODIFIERS);
  assertEquals(scene.cursors.length, count);
});

Deno.test("scene input: the cursor shows the hand tool, Space and the add tools", () => {
  const scene = twoCards();
  const { input } = scene;
  input.move({ x: 500, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "default");
  input.setSpace(true);
  assertEquals(scene.cursors.at(-1), "grab");
  input.setSpace(false);
  assertEquals(scene.cursors.at(-1), "default");
  const tools: [Tool, string][] = [
    ["hand", "grab"],
    ["note", "crosshair"],
    ["sticky", "crosshair"],
    ["frame", "crosshair"],
    ["connect", "crosshair"],
    ["select", "default"],
  ];
  for (const [tool, cursor] of tools) {
    scene.state.tool = tool;
    input.refresh();
    assertEquals(scene.cursors.at(-1), cursor, tool);
  }
});

Deno.test("scene input: refresh with no pointer seen sets the cursor from the tool alone", () => {
  const tools: [Tool, string][] = [["hand", "grab"], ["select", "default"], ["frame", "crosshair"]];
  for (const [tool, cursor] of tools) {
    const scene = twoCards();
    scene.state.tool = tool;
    scene.input.refresh();
    assertEquals(scene.cursors, [cursor], tool);
  }
});

Deno.test("scene input: refresh during a gesture leaves the gesture's cursor alone", () => {
  const scene = twoCards();
  scene.input.down({ x: 500, y: 500 }, 1, NO_MODIFIERS);
  scene.input.refresh();
  assertEquals(scene.cursors, ["grabbing"]);
});

/**
 * Points with coordinates that are not finite.
 */
const NON_FINITE_POINTS: readonly Point[] = [
  { x: Number.NaN, y: 10 },
  { x: 10, y: Number.NaN },
  { x: Number.POSITIVE_INFINITY, y: 10 },
  { x: 10, y: Number.NEGATIVE_INFINITY },
  { x: Number.NaN, y: Number.POSITIVE_INFINITY },
];

Deno.test("scene input: a resize to a point that is not finite commits finite sizes", () => {
  for (const point of NON_FINITE_POINTS) {
    const scene = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
    scene.state.selection = ["frame"];
    scene.input.down({ x: 300, y: 200 }, 0, NO_MODIFIERS);
    scene.input.move({ x: 320, y: 220 }, NO_MODIFIERS);
    scene.input.move(point, NO_MODIFIERS);
    scene.input.up(point, NO_MODIFIERS);
    assertEquals(scene.nonFinite, [], `${point.x},${point.y}`);
  }
});

Deno.test("scene input: a marquee to a point that is not finite selects without a crash", () => {
  for (const point of NON_FINITE_POINTS) {
    const scene = marqueeScene();
    scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
    scene.input.move(point, NO_MODIFIERS);
    scene.input.up(point, NO_MODIFIERS);
    const marquee = scene.decorations.find((decoration) => decoration.marquee !== null)?.marquee;
    if (marquee !== null && marquee !== undefined) {
      assert([marquee.x, marquee.y, marquee.w, marquee.h].every(Number.isFinite));
    }
    assertFalse(scene.input.busy);
    assertEquals(scene.nonFinite, []);
  }
});

Deno.test("scene input: presses and edge pans at points that are not finite stay finite", () => {
  for (const point of NON_FINITE_POINTS) {
    const scene = twoCards();
    scene.input.down(point, 0, NO_MODIFIERS);
    scene.input.move({ x: 790, y: 300 }, NO_MODIFIERS);
    scene.input.edgePan(16);
    scene.input.up({ x: 790, y: 300 }, NO_MODIFIERS);
    scene.input.contextMenu(point);
    scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
    scene.input.move({ x: 60, y: 60 }, NO_MODIFIERS);
    scene.input.move(point, NO_MODIFIERS);
    // One finite coordinate may still sit in an edge zone; the camera must stay finite.
    scene.input.edgePan(16);
    scene.input.cancel();
    assertEquals(scene.nonFinite, [], `${point.x},${point.y}`);
  }
});

// Regression, now fixed: #updateMove (packages/canvas/src/sceneInput.ts:537-578) takes the offset from a
// pointer that is not finite as it is: snapMove hands a non-finite offset back unchanged, so
// the preview holds NaN or Infinity, and #commitMove (:709-719) rounds it (Math.round(NaN) is
// NaN) and, since NaN !== 0, commits every dragged block at NaN or Infinity on release.
Deno.test(
  "scene input: a drag to a point that is not finite never commits a non-finite place",
  {},
  () => {
    for (const point of NON_FINITE_POINTS) {
      const scene = twoCards();
      scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
      scene.input.move({ x: 60, y: 60 }, NO_MODIFIERS);
      scene.input.move(point, NO_MODIFIERS);
      scene.input.up(point, NO_MODIFIERS);
      assertEquals(scene.nonFinite, [], `${point.x},${point.y}`);
    }
  },
);

// Regression, now fixed: the "pan" case of SceneInput.move (packages/canvas/src/sceneInput.ts:429-433) pans
// by the pointer travel without checking the point, so one pointer event at NaN or Infinity
// during a middle button, Space, hand tool or right drag pan sets the camera to NaN or
// Infinity. Every later screenToBoard is then NaN, and the next drag commits NaN places.
Deno.test(
  "scene input: a pan to a point that is not finite never makes the camera non-finite",
  {},
  () => {
    for (const point of NON_FINITE_POINTS) {
      const scene = twoCards();
      scene.input.down({ x: 100, y: 100 }, 1, NO_MODIFIERS);
      scene.input.move(point, NO_MODIFIERS);
      scene.input.up(point, NO_MODIFIERS);
      assertEquals(scene.nonFinite, [], `${point.x},${point.y}`);
    }
  },
);

// Regression, now fixed: SceneInput.wheel (packages/canvas/src/sceneInput.ts:351) hands the screen point
// straight to zoomAt (packages/canvas/src/camera.ts:88-92), which checks the factor but not
// the point: a pinch or a Ctrl wheel zoom at NaN or Infinity sets the camera to NaN.
Deno.test(
  "scene input: a zoom at a point that is not finite never makes the camera non-finite",
  {},
  () => {
    for (const point of NON_FINITE_POINTS) {
      const scene = twoCards();
      scene.input.wheel(point, wheelInput({ deltaY: -10, ctrlKey: true }));
      assertEquals(scene.nonFinite, [], `${point.x},${point.y}`);
    }
  },
);

// Regression, now fixed: SceneInput.down with an add tool (packages/canvas/src/sceneInput.ts:380) and
// SceneInput.doubleClick on the empty board (:792) call host.create with the board point
// of a screen point that is not finite, asking the app to add a block at NaN or Infinity
// instead of refusing the press.
Deno.test(
  "scene input: a press or double click at a point that is not finite creates nothing",
  {},
  () => {
    for (const point of NON_FINITE_POINTS) {
      const scene = twoCards();
      scene.state.tool = "sticky";
      scene.input.down(point, 0, NO_MODIFIERS);
      scene.input.up(point, NO_MODIFIERS);
      scene.input.doubleClick(point);
      assertEquals(scene.nonFinite, [], `${point.x},${point.y}`);
    }
  },
);

// Regression, now fixed: the same endless recursion as the locked card case: #startMove
// (packages/canvas/src/sceneInput.ts:518) returns without a gesture when the pressed
// card has no rectangle by the time the press becomes a drag (another writer deleted it), and
// #maybeStartDrag calls move again, which throws "Maximum call stack size exceeded" after
// selecting the gone card thousands of times.
Deno.test(
  "scene input: a card deleted between the press and the drag is an honest refusal",
  {},
  () => {
    const scene = twoCards();
    scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
    scene.blocks.delete("a");
    scene.input.move({ x: 90, y: 50 }, NO_MODIFIERS);
    scene.input.up({ x: 90, y: 50 }, NO_MODIFIERS);
    assertFalse(scene.input.busy);
    assertEquals(commits(scene), []);
    assert(scene.log.length <= 1);
  },
);

Deno.test("scene input: a block another writer deletes mid-resize is left out of the commit", () => {
  const scene = fakeScene([
    ["gone", block("frame", 0, 0, 100, 100)],
    ["kept", block("frame", 200, 0, 100, 100)],
  ]);
  scene.state.selection = ["gone", "kept"];
  // A group scales from its bottom right corner, in proportion: twice as wide is twice as tall.
  scene.input.down({ x: 300, y: 100 }, 0, NO_MODIFIERS);
  scene.blocks.delete("gone");
  scene.input.move({ x: 600, y: 100 }, NO_MODIFIERS);
  scene.input.up({ x: 600, y: 100 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["reshape kept 400,0 200x200"]);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a block another writer deletes mid-drag is left out of the commit", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 60, y: 60 }, NO_MODIFIERS);
  scene.blocks.delete("b");
  scene.input.up({ x: 60, y: 60 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@10,10"]);

  // When every dragged block is gone there is nothing to commit.
  const empty = twoCards();
  empty.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  empty.input.move({ x: 60, y: 60 }, NO_MODIFIERS);
  empty.blocks.delete("a");
  empty.input.up({ x: 60, y: 60 }, NO_MODIFIERS);
  assertEquals(commits(empty), []);
  assertEquals(lastPreview(empty), null);
});

Deno.test("scene input: blocks of zero size can be clicked, dragged and marqueed", () => {
  const scene = fakeScene([
    ["dot", block("note", 10, 10, 0, 0)],
    ["line", block("sticky", 100, 10, 0, 50)],
  ]);
  click(scene.input, { x: 10, y: 10 });
  assertEquals(scene.state.selection, ["dot"]);
  // A selected dot offers its resize corner where it sits, so the drag starts unselected.
  scene.state.selection = [];
  drag(scene.input, { x: 10, y: 10 }, { x: 40, y: 50 }, COMMAND);
  assertEquals(commits(scene), ["move dot@40,50"]);
  drag(scene.input, { x: -50, y: -50 }, { x: 150, y: 150 });
  assertEquals(scene.state.selection, ["dot", "line"]);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a selection with a block of negative size resizes the others", () => {
  const scene = fakeScene([
    ["good", block("frame", 100, 100, 200, 100)],
    ["bad", block("frame", 0, 0, -50, -50)],
  ]);
  scene.state.selection = ["good", "bad"];
  drag(scene.input, { x: 300, y: 150 }, { x: 400, y: 150 }, COMMAND);
  for (const line of commits(scene)) assertFalse(line.includes("NaN"), line);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: prototype names as ids click, drag, marquee, resize and connect", async () => {
  await expectPrototypeUntouched(() => {
    const scene = fakeScene(
      PROTOTYPE_WORDS.map((word, i) => [word, block("note", i * 200, 0, 100, 100)] as const),
    );
    const { input } = scene;
    click(input, { x: 50, y: 50 });
    assertEquals(scene.state.selection, ["__proto__"]);
    for (let i = 1; i < PROTOTYPE_WORDS.length; i++) {
      click(input, { x: i * 200 + 50, y: 50 }, SHIFT);
    }
    assertEquals(scene.state.selection, PROTOTYPE_WORDS);
    drag(input, { x: 250, y: 50 }, { x: 260, y: 60 }, COMMAND);
    assertEquals(commits(scene).length, 1);
    assertEquals(scene.blocks.get("__proto__")?.x, 10);

    // A marquee over everything, then a resize of the whole selection by its right edge.
    drag(input, { x: -50, y: -50 }, { x: 5000, y: 500 });
    assertEquals([...scene.state.selection].sort(), [...PROTOTYPE_WORDS].sort());
    const right = Math.max(...[...scene.blocks.values()].map((rect) => rect.x + rect.w));
    drag(input, { x: right, y: 60 }, { x: right + 100, y: 60 }, COMMAND);
    assertEquals(commits(scene).length, 2);

    scene.state.tool = "connect";
    drag(input, { x: 20, y: 20 }, { x: 250, y: 20 });
    assertEquals(scene.log.at(-1)?.split(" ")[1], "__proto__>constructor");
    scene.state.tool = "select";
    doubleClick(input, { x: 20, y: 20 });
    assertEquals(scene.log.at(-1), "edit __proto__");
    assertEquals(scene.nonFinite, []);
  });
});

Deno.test("scene input: a marquee and a drag over 10,000 cards commit once", () => {
  const entries: [string, FakeBlock][] = [];
  for (let i = 0; i < 100; i++) {
    for (let j = 0; j < 100; j++) {
      entries.push([`card-${i}-${j}`, block("sticky", i * 20, j * 20, 10, 10)]);
    }
  }
  const scene = fakeScene(entries);
  drag(scene.input, { x: -5, y: -5 }, { x: 2005, y: 2005 });
  assertEquals(scene.state.selection.length, 10_000);
  // A card in the middle, away from the selection's resize handles.
  drag(scene.input, { x: 1005, y: 1005 }, { x: 1012, y: 1008 });
  const moves = commits(scene);
  assertEquals(moves.length, 1);
  assertEquals(moves[0]?.split(" ").length, 10_001);
  assertEquals(scene.blocks.get("card-99-99"), block("sticky", 1987, 1983, 10, 10));
});

Deno.test("scene input: a burst of pointer events with no button stays idle", () => {
  const scene = twoCards();
  for (let i = 0; i < 10_000; i++) scene.input.move({ x: i % 800, y: i % 600 }, NO_MODIFIERS);
  assertFalse(scene.input.busy);
  assertEquals(scene.log, []);
  assert(scene.cursors.length < 10, "the cursor is set only when it changes");
});

Deno.test("scene input: an unknown button and an up with no gesture do nothing", () => {
  const scene = twoCards();
  for (const button of [3, 4, -1, Number.NaN, 1e9]) {
    scene.input.down({ x: 50, y: 50 }, button, NO_MODIFIERS);
    assertFalse(scene.input.busy, String(button));
  }
  scene.input.up({ x: 50, y: 50 }, NO_MODIFIERS);
  scene.input.up({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.log, []);
});

/**
 * A new engine over the fake scene's host with some of its answers replaced, for a host that
 * behaves in ways the plain fake does not.
 */
function inputWith(scene: FakeScene, overrides: Partial<InputHost>): SceneInput {
  return new SceneInput({ ...scene.host, ...overrides });
}

/**
 * A board of frames inside frames: an outer frame holding an inner frame holding a card, and a
 * loose card away from both.
 */
function nestedScene(): FakeScene {
  return fakeScene([
    ["outer", block("frame", 0, 0, 600, 600)],
    ["inner", block("frame", 100, 100, 300, 300, "outer")],
    ["card", block("note", 150, 150, 100, 100, "inner")],
    ["loose", block("note", 800, 0, 100, 100)],
  ]);
}

Deno.test("scene input: a frame dragged by its name moves every frame and card inside it once", () => {
  const scene = nestedScene();
  drag(scene.input, { x: 10, y: -10 }, { x: 30, y: 0 });
  assertEquals(commits(scene), ["move outer@20,10 inner@120,110 card@170,160"]);
  assertEquals(scene.decorations.some((decoration) => decoration.dropTarget !== null), false);

  // A selection that already lists the frame and its contents still moves each block once.
  const selected = nestedScene();
  selected.state.selection = ["card", "inner", "outer"];
  drag(selected.input, { x: 10, y: -10 }, { x: 30, y: 0 });
  const [line] = commits(selected);
  assertEquals(line?.split(" ").slice(1).sort(), ["card@170,160", "inner@120,110", "outer@20,10"]);
});

Deno.test("scene input: a card in nested frames shows the innermost frame it is over", () => {
  const scene = nestedScene();
  const { input } = scene;
  input.down({ x: 200, y: 200 }, 0, NO_MODIFIERS);
  input.move({ x: 210, y: 210 }, NO_MODIFIERS);
  // Still over the frame it is in, the drop changes nothing, so no frame shows (#110).
  assertEquals(lastDecorations(scene).dropTarget, null);
  input.move({ x: 480, y: 200 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).dropTarget, "outer");
  // The target's name turns the selection blue with it.
  assertEquals(lastDecorations(scene).inside, "outer");
  // Ctrl or Cmd keeps the card's frame at the release, so no frame shows while it is held.
  input.move({ x: 482, y: 200 }, { ...NO_MODIFIERS, command: true });
  assertEquals(lastDecorations(scene).dropTarget, null);
  input.move({ x: 480, y: 200 }, NO_MODIFIERS);
  input.move({ x: 1200, y: 700 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).dropTarget, null);
  assert(input.cancel());
  assertEquals(commits(scene), []);
});

Deno.test("scene input: a click on an inner frame's border selects the inner, which then drags", () => {
  const scene = nestedScene();
  click(scene.input, { x: 102, y: 250 });
  assertEquals(scene.log, ["select inner"]);
  // Once selected, its border is its side handle; a drag from an unselected frame's border moves it.
  const dragged = nestedScene();
  drag(dragged.input, { x: 102, y: 250 }, { x: 122, y: 270 });
  assertEquals(commits(dragged), ["move inner@120,120 card@170,170"]);
  assertEquals(dragged.blocks.get("outer"), block("frame", 0, 0, 600, 600));
  // Its empty inside, around the card it holds, is board.
  const inside = nestedScene();
  click(inside.input, { x: 120, y: 120 });
  assertEquals(inside.log, ["select "]);
});

Deno.test("scene input: a host listing a block twice, or one not on the board, moves each once", () => {
  const scene = twoCards();
  const input = inputWith(scene, {
    moving: (ids) => [...ids, ...ids, "phantom", "__proto__"],
  });
  scene.state.selection = ["a", "b"];
  drag(input, { x: 50, y: 50 }, { x: 60, y: 70 }, COMMAND);
  assertEquals(commits(scene), ["move a@10,20 b@210,20"]);
});

Deno.test("scene input: a selection that lists a block twice drags it once and toggles it off", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "a"];
  drag(scene.input, { x: 50, y: 50 }, { x: 60, y: 70 }, COMMAND);
  assertEquals(commits(scene), ["move a@10,20"]);
  scene.state.selection = ["a", "a"];
  click(scene.input, { x: 60, y: 70 }, COMMAND);
  assertEquals(scene.state.selection, []);
});

Deno.test("scene input: pressing Ctrl mid-drag turns snapping off at once", () => {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("note", 300, 0, 100, 100)],
  ]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 247, y: 53 }, NO_MODIFIERS);
  assertEquals(lastPreview(scene)?.get("a"), { x: 200, y: 0, w: 100, h: 100 });
  assert(lastDecorations(scene).guides.length > 0);
  input.setModifiers(COMMAND);
  assertEquals(lastPreview(scene)?.get("a"), { x: 197, y: 3, w: 100, h: 100 });
  assertEquals(lastDecorations(scene).guides, []);
  input.up({ x: 247, y: 53 }, COMMAND);
  assertEquals(commits(scene), ["move a@197,3"]);
});

Deno.test("scene input: Alt and Shift pressed mid-resize change the box at once", () => {
  const scene = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  scene.state.selection = ["frame"];
  const { input } = scene;
  input.down({ x: 300, y: 200 }, 0, NO_MODIFIERS);
  input.move({ x: 340, y: 210 }, NO_MODIFIERS);
  assertEquals(lastPreview(scene)?.get("frame"), { x: 100, y: 100, w: 240, h: 110 });
  input.setModifiers(ALT);
  assertEquals(lastPreview(scene)?.get("frame"), { x: 60, y: 90, w: 280, h: 120 });
  input.setModifiers(SHIFT);
  assertEquals(lastPreview(scene)?.get("frame"), { x: 100, y: 100, w: 240, h: 120 });
  input.setModifiers(NO_MODIFIERS);
  input.up({ x: 340, y: 210 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["reshape frame 100,100 240x110"]);
});

Deno.test("scene input: a release commits what was last drawn, wherever and however it comes", () => {
  // The release carries Shift with no key event before it, and lands far from the last move.
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 90, y: 60 }, NO_MODIFIERS);
  scene.input.up({ x: 700, y: 500 }, SHIFT);
  assertEquals(commits(scene), ["move a@40,10"]);
  assertFalse(scene.input.busy);
});

Deno.test("scene input: a second left press before the release still clicks or drags once", () => {
  const scene = twoCards();
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.up({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.log, ["select a"]);

  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 60, y: 60 }, NO_MODIFIERS);
  input.down({ x: 60, y: 60 }, 0, NO_MODIFIERS);
  input.move({ x: 70, y: 70 }, NO_MODIFIERS);
  input.up({ x: 70, y: 70 }, NO_MODIFIERS);
  input.up({ x: 70, y: 70 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@20,20"]);
});

Deno.test("scene input: a press that travels exactly the threshold becomes a drag", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  scene.input.down({ x: 10, y: 10 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 10 + DRAG_THRESHOLD - 1, y: 11 }, NO_MODIFIERS);
  assertEquals(lastPreview(scene)?.get("a"), { x: 2, y: 1, w: 100, h: 100 });
  scene.input.up({ x: 12, y: 11 }, NO_MODIFIERS);
  assertEquals(scene.log, ["select a", "move a@2,1"]);
});

Deno.test("scene input: Space pressed mid-drag keeps the drag, and let go mid-pan keeps the pan", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 50 }, NO_MODIFIERS);
  input.setSpace(true);
  input.move({ x: 120, y: 50 }, NO_MODIFIERS);
  input.up({ x: 120, y: 50 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@70,0"]);
  assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 });
  // Space is still held after the drag, so the cursor offers a pan.
  assertEquals(scene.cursors.at(-1), "grab");

  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.setSpace(false);
  input.move({ x: 80, y: 50 }, NO_MODIFIERS);
  input.up({ x: 80, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.state.camera, { x: -30, y: 0, zoom: 1 });
  assertEquals(commits(scene).length, 1);
  // The pointer rests on the moved block's left connection dot (#113), which offers a line.
  assertEquals(scene.cursors.at(-1), "crosshair");
});

Deno.test("scene input: an add tool with the right or middle button or Space creates nothing", () => {
  for (const kind of ["note", "sticky", "frame"] as const) {
    const scene = fakeScene();
    scene.state.tool = kind;
    const { input } = scene;
    input.down({ x: 30, y: 40 }, 2, NO_MODIFIERS);
    input.up({ x: 30, y: 40 }, NO_MODIFIERS);
    input.contextMenu({ x: 30, y: 40 });
    input.down({ x: 30, y: 40 }, 1, NO_MODIFIERS);
    input.move({ x: 60, y: 40 }, NO_MODIFIERS);
    input.up({ x: 60, y: 40 }, NO_MODIFIERS);
    input.setSpace(true);
    drag(input, { x: 60, y: 40 }, { x: 90, y: 40 });
    input.setSpace(false);
    assertEquals(scene.log, ["menu board"], kind);
    assertEquals(scene.state.tool, kind);
    assertEquals(scene.state.camera, { x: -60, y: 0, zoom: 1 }, kind);
  }
});

Deno.test("scene input: Escape mid right drag still keeps away the menu its release opens", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 2, NO_MODIFIERS);
  input.move({ x: 100, y: 50 }, NO_MODIFIERS);
  assert(input.cancel());
  assertFalse(input.cancel());
  input.up({ x: 100, y: 50 }, NO_MODIFIERS);
  input.contextMenu({ x: 100, y: 50 });
  assertEquals(scene.log, []);
  input.contextMenu({ x: 100, y: 50 });
  assertEquals(scene.log, ["menu a"]);
});

// Regression, now fixed: the right drag's menu suppression outlives the gesture. #maybeStartDrag sets
// #suppressMenu (packages/canvas/src/sceneInput.ts:472) and only contextMenu (:801-803)
// clears it; down (:360-375) never does. On macOS the browser fires contextmenu when the right
// button goes down, before the drag, and on every platform none comes when the release is lost
// (lostpointercapture cancels). The flag then eats the menu of the next right click.
Deno.test("scene input: a right drag never keeps away the menu of a later right click", {}, () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  // macOS order: the menu event comes as the button goes down.
  input.down({ x: 50, y: 50 }, 2, NO_MODIFIERS);
  input.contextMenu({ x: 50, y: 50 });
  input.move({ x: 100, y: 50 }, NO_MODIFIERS);
  input.up({ x: 100, y: 50 }, NO_MODIFIERS);
  // A plain right click later on.
  input.down({ x: 60, y: 10 }, 2, NO_MODIFIERS);
  input.contextMenu({ x: 60, y: 10 });
  input.up({ x: 60, y: 10 }, NO_MODIFIERS);
  assertEquals(scene.log, ["menu a", "menu a"]);
});

Deno.test("scene input: a resize under way follows the view when it moves", () => {
  const scene = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  scene.state.selection = ["frame"];
  const { input } = scene;
  input.down({ x: 300, y: 200 }, 0, NO_MODIFIERS);
  input.move({ x: 320, y: 210 }, NO_MODIFIERS);
  assertEquals(lastPreview(scene)?.get("frame"), { x: 100, y: 100, w: 220, h: 110 });
  input.wheel({ x: 320, y: 210 }, wheelInput({ deltaX: 30 }));
  assertEquals(lastPreview(scene)?.get("frame"), { x: 100, y: 100, w: 250, h: 110 });
  input.up({ x: 320, y: 210 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["reshape frame 100,100 250x110"]);
});

// Regression, now fixed: a view change between the press and the drag threshold is lost. #startMove
// (packages/canvas/src/sceneInput.ts:523) and #startMarquee (:489) turn the press's screen
// point into a board point with the camera of the moment the drag starts, not the camera of
// the press. A wheel scroll while the button is held, before the pointer travels 3 pixels,
// leaves the card behind the pointer by the whole scroll and starts the marquee at a board
// point that was never pressed. Once the drag has started the same scroll is followed (see
// "a drag under way follows the view when it moves").
Deno.test(
  "scene input: a view change during a press is kept when the press becomes a drag",
  {},
  () => {
    const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
    scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
    scene.input.wheel({ x: 50, y: 50 }, wheelInput({ deltaX: 200 }));
    // The pressed board point is (50, 50); the pointer is now over board (260, 50).
    scene.input.move({ x: 60, y: 50 }, NO_MODIFIERS);
    scene.input.up({ x: 60, y: 50 }, NO_MODIFIERS);
    assertEquals(commits(scene), ["move a@210,0"]);

    const marquee = marqueeScene();
    marquee.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
    marquee.input.wheel({ x: 50, y: 50 }, wheelInput({ deltaX: 200 }));
    marquee.input.move({ x: 60, y: 160 }, NO_MODIFIERS);
    assertEquals(lastDecorations(marquee).marquee, { x: 50, y: 50, w: 210, h: 110 });
    assertEquals(marquee.state.selection, ["a"]);
  },
);

Deno.test("scene input: a marquee shows the selection again only when what it covers changes", () => {
  const scene = marqueeScene();
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  for (let step = 0; step < 50; step++) input.move({ x: 120 + step, y: 120 }, NO_MODIFIERS);
  input.up({ x: 169, y: 120 }, NO_MODIFIERS);
  assertEquals(scene.log, ["show a", "select a"]);
});

Deno.test("scene input: the inside of a frame is board to hover; its name band is the frame", () => {
  const scene = marqueeScene();
  const { input } = scene;
  input.move({ x: 110, y: 310 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, null);
  input.move({ x: 110, y: 290 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "frame");
  input.move({ x: 160, y: 360 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "inner");
});

Deno.test("scene input: a block locked at the start stays out of a drag even if the lock ends", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  scene.state.locks.set("b", "agent");
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, COMMAND);
  input.move({ x: 60, y: 70 }, COMMAND);
  // The agent disconnects and its lock goes with it.
  scene.state.locks.delete("b");
  input.move({ x: 61, y: 70 }, COMMAND);
  input.up({ x: 61, y: 70 }, COMMAND);
  assertEquals(commits(scene), ["move a@11,20"]);
});

// Regression, now fixed: #hover (packages/canvas/src/sceneInput.ts:891-892) shows a resize cursor over a handle
// before it looks at locks, so a selection whose every block someone else has locked offers
// "nwse-resize" at its corner, although #startResize (:594-599) refuses to resize it. The
// press there then falls through to a drag of the locked card, which is the crash in
// "a drag on a card someone else has locked is an honest refusal".
Deno.test(
  "scene input: the handles of a selection someone else has locked offer no resize",
  {},
  () => {
    const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
    scene.state.selection = ["a"];
    scene.state.locks.set("a", "agent");
    scene.input.move({ x: 100, y: 100 }, NO_MODIFIERS);
    assertEquals(scene.cursors.at(-1), "not-allowed");
  },
);

Deno.test("scene input: refresh during a gesture lets the release set the cursor again", () => {
  const scene = twoCards();
  scene.input.down({ x: 500, y: 500 }, 1, NO_MODIFIERS);
  scene.input.refresh();
  scene.input.up({ x: 500, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.cursors, ["grabbing", "default"]);
});

Deno.test("scene input: edge pan with a viewport that cannot be measured moves nothing", () => {
  const sizes = [Number.NaN, 0, -800, Number.POSITIVE_INFINITY, EDGE_ZONE * 2];
  for (const size of sizes) {
    const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
    const input = inputWith(scene, { viewport: () => ({ width: size, height: size }) });
    input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
    input.move({ x: 1, y: 1 }, NO_MODIFIERS);
    assertFalse(input.edgePan(16), String(size));
    assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 }, String(size));
    input.up({ x: 1, y: 1 }, NO_MODIFIERS);
    assertEquals(scene.nonFinite, [], String(size));
  }
});

Deno.test("scene input: a camera that is not usable makes gestures do nothing, not crash", () => {
  const cameras: Camera[] = [
    { x: Number.NaN, y: Number.NaN, zoom: 1 },
    { x: 0, y: 0, zoom: 0 },
    { x: 0, y: 0, zoom: Number.NaN },
    { x: Number.POSITIVE_INFINITY, y: 0, zoom: 1 },
  ];
  for (const camera of cameras) {
    const label = `${camera.x},${camera.y},${camera.zoom}`;
    const scene = twoCards();
    scene.state.camera = camera;
    const { input } = scene;
    click(input, { x: 50, y: 50 });
    scene.state.selection = ["a"];
    drag(input, { x: 50, y: 50 }, { x: 90, y: 90 });
    drag(input, { x: 100, y: 100 }, { x: 160, y: 140 });
    drag(input, { x: 500, y: 500 }, { x: 10, y: 10 });
    input.contextMenu({ x: 50, y: 50 });
    assertFalse(input.busy, label);
    assertEquals(commits(scene), [], label);
    assertEquals(scene.nonFinite, [], label);
  }
});

Deno.test("scene input: a grid that is not usable leaves a drag where the pointer put it", () => {
  const grids = [Number.NaN, -10, -0, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 1e-324];
  for (const grid of grids) {
    const scene = fakeScene([["a", block("note", 3, 7, 100, 100)]]);
    scene.state.grid = grid;
    drag(scene.input, { x: 50, y: 50 }, { x: 71, y: 62 });
    assertEquals(commits(scene), ["move a@24,19"], String(grid));
  }

  // A grid larger than the board puts the corner on its only multiple in reach: 0.
  for (const grid of [Number.MAX_VALUE, Number.MAX_SAFE_INTEGER]) {
    const scene = fakeScene([["a", block("note", 3, 7, 100, 100)]]);
    scene.state.grid = grid;
    drag(scene.input, { x: 50, y: 50 }, { x: 71, y: 62 });
    assertEquals(commits(scene), ["move a@0,0"], String(grid));
    assertEquals(scene.nonFinite, [], String(grid));
  }
});

// Regression, now fixed: toGrid's overflow (packages/canvas/src/sceneInput.ts:295) reaches a commit through
// #updateMove (:557-562): with a grid of Number.MIN_VALUE, `value / grid` is Infinity, so the
// dragged block's offset is Infinity and #commitMove (:712-719) commits it at Infinity.
Deno.test(
  "scene input: a tiny grid never commits a block at a place that is not finite",
  {},
  () => {
    const scene = fakeScene([["a", block("note", 3, 7, 100, 100)]]);
    scene.state.grid = Number.MIN_VALUE;
    drag(scene.input, { x: 50, y: 50 }, { x: 71, y: 62 });
    assertEquals(scene.nonFinite, []);
  },
);

// Regression, now fixed: #commitMove (packages/canvas/src/sceneInput.ts:712-718) rounds the offset, not the
// place, so a block at a fractional place (an agent or an import may set one) lands off the
// line or grid its preview snapped to: snapped to b's left edge at 300, a's right edge is
// committed at 300.4, and snapped to a grid of 10, its corner is committed at 20.4.
Deno.test("scene input: a block at a fractional place lands where its preview snapped", {}, () => {
  const scene = fakeScene([
    ["a", block("note", 0.4, 0, 100, 100)],
    ["b", block("note", 300, 0, 100, 100)],
  ]);
  drag(scene.input, { x: 50, y: 50 }, { x: 247, y: 53 });
  assertEquals(commits(scene), ["move a@200,0"]);

  const grid = fakeScene([["a", block("note", 3.4, 7, 100, 100)]]);
  grid.state.grid = 10;
  drag(grid.input, { x: 50, y: 50 }, { x: 71, y: 62 });
  assertEquals(commits(grid), ["move a@20,20"]);
});

// Regression, now fixed: #commitResize (packages/canvas/src/sceneInput.ts:731-740) compares the rounded result
// with the unrounded origin, so a block at a fractional place counts as changed by a resize
// that changed nothing. A click on a handle, with no travel at all, commits a reshape that
// moves the block, which "a press on a handle released without travel commits nothing" says
// must not happen.
Deno.test(
  "scene input: a click on a handle of a block at a fractional place commits nothing",
  {},
  () => {
    const scene = fakeScene([["frame", block("frame", 100.4, 100, 200, 100)]]);
    scene.state.selection = ["frame"];
    click(scene.input, { x: 300, y: 200 });
    assertEquals(commits(scene), []);
    assertEquals(scene.blocks.get("frame"), block("frame", 100.4, 100, 200, 100));
  },
);

// Regression, now fixed: #updateResize (packages/canvas/src/sceneInput.ts:640-644) snaps the edges after
// resizeRect has held the box to the kind's minimum, and snapResize only keeps a size of 1,
// so a line within reach pulls the block below its minimum. A note at its smallest width,
// 160, whose right edge is dragged 2 units in near another block's line at 155 is committed
// 155 wide, below MIN_SIZES.note.w.
Deno.test(
  "scene input: snapping a resized edge never takes a block below its kind's minimum",
  {},
  () => {
    const scene = fakeScene([
      ["note", block("note", 0, 0, 160, 40)],
      ["other", block("sticky", 55, 200, 100, 50)],
    ]);
    scene.state.selection = ["note"];
    drag(scene.input, { x: 160, y: 20 }, { x: 158, y: 20 });
    assertEquals(commits(scene), []);
    assertEquals(scene.blocks.get("note")?.w, 160);
  },
);

// Regression, now fixed: #startResize (packages/canvas/src/sceneInput.ts:600-601, :609) picks the minimum
// from the selection's length, not from the blocks it will resize. When a selection of a note
// and a block someone else has locked is resized, only the note takes part, by itself, yet it
// is held to MIN_SIZES.sticky (80 wide) instead of MIN_SIZES.note (160 wide).
Deno.test("scene input: the one block left to resize keeps the minimum of its own kind", {}, () => {
  const scene = fakeScene([
    ["note", block("note", 0, 0, 200, 60)],
    ["locked", block("sticky", 300, 0, 100, 100)],
  ]);
  scene.state.selection = ["note", "locked"];
  scene.state.locks.set("locked", "agent");
  drag(scene.input, { x: 400, y: 100 }, { x: -500, y: 100 }, COMMAND);
  // Held to a note's own smallest width, 160, never a sticky's 80.
  assertEquals(commits(scene), ["reshape note 0,0 160x40"]);
});

Deno.test("scene input: ids shaped like hostile text click, drag, connect and edit", () => {
  const ids = [...new Set(TEXT_EDGES)];
  const scene = fakeScene(ids.map((id, i) => [id, block("note", i * 200, 0, 100, 100)] as const));
  const { input } = scene;
  click(input, { x: 50, y: 50 });
  assertEquals(scene.state.selection, ids.slice(0, 1));
  for (let i = 1; i < ids.length; i++) click(input, { x: i * 200 + 50, y: 50 }, SHIFT);
  assertEquals(scene.state.selection, ids);
  drag(input, { x: 250, y: 50 }, { x: 260, y: 60 }, COMMAND);
  for (const [i, id] of ids.entries()) {
    assertEquals(scene.blocks.get(id), block("note", i * 200 + 10, 10, 100, 100), `id ${i}`);
  }
  scene.state.tool = "connect";
  drag(input, { x: 20, y: 20 }, { x: 220, y: 20 });
  assertEquals(scene.log.at(-1)?.startsWith(`connect ${ids[0]}>${ids[1]} `), true);
  scene.state.tool = "select";
  doubleClick(input, { x: 20, y: 20 });
  assertEquals(scene.log.at(-1), `edit ${ids[0]}`);
});

Deno.test("scene input: a group resize of 10,000 cards commits once", () => {
  const entries: [string, FakeBlock][] = [];
  for (let i = 0; i < 100; i++) {
    for (let j = 0; j < 100; j++) {
      entries.push([`card-${i}-${j}`, block("sticky", i * 200, j * 100, 100, 50)]);
    }
  }
  const scene = fakeScene(entries);
  scene.state.selection = entries.map(([id]) => id);
  // The bottom right corner of the selection box, dragged to double it, in proportion.
  drag(scene.input, { x: 19_900, y: 9950 }, { x: 39_800, y: 19_900 }, COMMAND);
  assertEquals(commits(scene).length, 1);
  assertEquals(rectOf(scene.blocks, "card-99-99"), { x: 39_600, y: 19_800, w: 200, h: 100 });
  assertEquals(rectOf(scene.blocks, "card-0-0"), { x: 0, y: 0, w: 200, h: 100 });
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a thousand modifier changes mid-drag end in one commit", () => {
  const scene = twoCards();
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 60 }, NO_MODIFIERS);
  const choices = [SHIFT, COMMAND, ALT, NO_MODIFIERS];
  for (let i = 0; i < 1000; i++) input.setModifiers(choices[i % choices.length] ?? NO_MODIFIERS);
  input.up({ x: 90, y: 60 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@40,10"]);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a kind injected only here is resized to its own smallest size", () => {
  const scene = fakeScene([["hologram", block("hologram", 0, 0, 100, 100)]]);
  scene.state.selection = ["hologram"];
  drag(scene.input, { x: 100, y: 100 }, { x: -500, y: -500 }, COMMAND);
  assertEquals(commits(scene), ["reshape hologram 0,0 30x30"]);
  // A group with a note keeps each at its own smallest size.
  const group = fakeScene([
    ["hologram", block("hologram", 0, 0, 100, 100)],
    ["note", block("note", 200, 0, 200, 100)],
  ]);
  group.state.selection = ["hologram", "note"];
  drag(group.input, { x: 400, y: 100 }, { x: -900, y: -900 }, COMMAND);
  assert((group.blocks.get("hologram")?.w ?? 0) >= 30);
  assert((group.blocks.get("note")?.w ?? 0) >= 160);
});

Deno.test("scene input: a kind injected only here follows its own marquee and frame rules", () => {
  const scene = fakeScene([
    ["hologram", block("hologram", 100, 100, 100, 100)],
    ["frame", block("frame", 600, 0, 400, 400)],
  ]);
  // A marquee that only touches the block leaves it out; one that holds all of it takes it.
  drag(scene.input, { x: 50, y: 50 }, { x: 150, y: 150 });
  assertEquals(scene.state.selection, []);
  drag(scene.input, { x: 50, y: 50 }, { x: 250, y: 250 });
  assertEquals(scene.state.selection, ["hologram"]);
  // Dragged over the frame, it shows no frame to join, as its rules say it never joins one.
  const { input } = scene;
  input.down({ x: 150, y: 150 }, 0, NO_MODIFIERS);
  input.move({ x: 800, y: 200 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).dropTarget, null);
  input.up({ x: 800, y: 200 }, NO_MODIFIERS);
});

Deno.test("scene input: a kind this build does not know is selected by touch and dragged", () => {
  for (const kind of [...PROTOTYPE_WORDS, "nоte"]) {
    const scene = fakeScene([
      ["stranger", block(kind, 0, 0, 100, 100)],
      ["frame", block("frame", 300, 0, 400, 400)],
    ]);
    drag(scene.input, { x: -10, y: -10 }, { x: 20, y: 20 });
    assertEquals(scene.state.selection, ["stranger"], kind);
    drag(scene.input, { x: 50, y: 50 }, { x: 450, y: 150 }, COMMAND);
    assertEquals(commits(scene), ["move stranger@400,100"], kind);
    assertEquals(scene.nonFinite, []);
  }
});

/**
 * One frame of the scene as the selection report sees it: the selected blocks' union on the fake
 * board, through the camera now, handed to `reporter`. True when it sent a rectangle.
 */
function reportFrame(scene: FakeScene, reporter: SelectionFrameReporter): boolean {
  const rects = scene.state.selection.flatMap((id) => rectOf(scene.blocks, id) ?? []);
  return reporter.report(selectionScreenRect(boundsOf(rects), scene.state.camera, null));
}

/**
 * A reporter over a list it fills with every rectangle it sends.
 */
function recordingReporter(): { reporter: SelectionFrameReporter; sent: (Rect | null)[] } {
  const sent: (Rect | null)[] = [];
  return { reporter: new SelectionFrameReporter((frame) => sent.push(frame)), sent };
}

Deno.test("selection report: a 60 event pan sends the selection's rectangle once a frame", () => {
  const scene = twoCards();
  scene.state.selection = ["a"];
  const { reporter, sent } = recordingReporter();
  reportFrame(scene, reporter);
  assertEquals(sent, [{ x: 0, y: 0, w: 100, h: 100 }]);
  // Sixty moves of a middle drag, four between frames as a fast mouse sends them.
  scene.input.down({ x: 400, y: 300 }, 1, NO_MODIFIERS);
  for (let event = 1; event <= 60; event++) {
    scene.input.move({ x: 400 + event * 2, y: 300 }, NO_MODIFIERS);
    if (event % 4 === 0) reportFrame(scene, reporter);
  }
  scene.input.up({ x: 520, y: 300 }, NO_MODIFIERS);
  assertEquals(sent.length, 1 + 15, "one rectangle for each of the 15 frames");
  assertEquals(sent.at(-1), { x: 120, y: 0, w: 100, h: 100 });
  // Frames with nothing moved send nothing, and sixty moves inside one frame send one.
  for (let frame = 0; frame < 10; frame++) reportFrame(scene, reporter);
  assertEquals(sent.length, 16);
  scene.input.down({ x: 400, y: 300 }, 1, NO_MODIFIERS);
  for (let event = 1; event <= 60; event++) {
    scene.input.move({ x: 400, y: 300 + event }, NO_MODIFIERS);
  }
  reportFrame(scene, reporter);
  scene.input.up({ x: 400, y: 360 }, NO_MODIFIERS);
  assertEquals(sent.length, 17);
  assertEquals(sent.at(-1), { x: 120, y: 60, w: 100, h: 100 });
});

Deno.test("selection report: each gesture is told once as it starts and once as it ends", () => {
  for (const { name, start } of GESTURE_STARTS) {
    const scene = twoCards();
    start(scene);
    // A press that has not traveled is no gesture yet.
    const expected = name === "press" ? [] : [name];
    assertEquals<unknown[]>(scene.gestures, expected, name);
    // More moves of the same gesture tell nothing more.
    scene.input.move({ x: 270, y: 95 }, NO_MODIFIERS);
    scene.input.move({ x: 280, y: 99 }, NO_MODIFIERS);
    const traveled = name === "press" ? ["move"] : [name];
    assertEquals<unknown[]>(scene.gestures, traveled, name);
    scene.input.up({ x: 280, y: 99 }, NO_MODIFIERS);
    assertEquals<unknown[]>(scene.gestures, [...traveled, null], name);
    assertEquals(scene.input.gesture, null, name);
  }
});

Deno.test("selection report: Escape and every other cancel end the gesture for the app", () => {
  for (const { name, start } of GESTURE_STARTS) {
    const scene = twoCards();
    start(scene);
    scene.input.cancel();
    assertEquals<unknown[]>(scene.gestures, name === "press" ? [] : [name, null], name);
    // A second cancel, a lost release and a stray up tell nothing more.
    scene.input.cancel();
    scene.input.up({ x: 0, y: 0 }, NO_MODIFIERS);
    assertEquals(scene.gestures.length, name === "press" ? 0 : 2, name);
  }
});

Deno.test("selection report: a right press is a pan only once it travels, then ends once", () => {
  const scene = twoCards();
  scene.input.down({ x: 500, y: 500 }, 2, NO_MODIFIERS);
  scene.input.move({ x: 501, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.gestures, []);
  scene.input.move({ x: 540, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.gestures, ["pan"]);
  scene.input.up({ x: 540, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.gestures, ["pan", null]);
  // Space with a left drag, and the hand tool, pan too.
  scene.input.setSpace(true);
  drag(scene.input, { x: 500, y: 500 }, { x: 520, y: 500 });
  scene.input.setSpace(false);
  scene.state.tool = "hand";
  drag(scene.input, { x: 500, y: 500 }, { x: 520, y: 500 });
  assertEquals(scene.gestures, ["pan", null, "pan", null, "pan", null]);
});

Deno.test("selection report: a second button during a gesture tells the app nothing", () => {
  const scene = twoCards();
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 90, y: 90 }, NO_MODIFIERS);
  scene.input.down({ x: 90, y: 90 }, 1, NO_MODIFIERS);
  scene.input.down({ x: 90, y: 90 }, 2, NO_MODIFIERS);
  scene.input.up({ x: 90, y: 90 }, NO_MODIFIERS);
  assertEquals(scene.gestures, ["move", null]);
});

Deno.test("selection report: a selected block named __proto__ is reported like any other", () => {
  const before = Object.getOwnPropertyNames(Object.prototype).sort();
  const scene = fakeScene([
    ["__proto__", block("note", 10, 20, 100, 50)],
    ["constructor", block("sticky", 300, 20, 100, 50)],
  ]);
  scene.state.selection = ["__proto__"];
  const { reporter, sent } = recordingReporter();
  reportFrame(scene, reporter);
  drag(scene.input, { x: 50, y: 40 }, { x: 150, y: 40 }, COMMAND);
  reportFrame(scene, reporter);
  assertEquals(sent, [{ x: 10, y: 20, w: 100, h: 50 }, { x: 110, y: 20, w: 100, h: 50 }]);
  assertEquals(scene.gestures, ["move", null]);
  assertEquals(Object.getOwnPropertyNames(Object.prototype).sort(), before);
  assertEquals(Reflect.get({}, "x"), undefined);
});

Deno.test("selection report: a selection someone else removes becomes null, once", () => {
  const scene = twoCards();
  scene.state.selection = ["a", "b"];
  const { reporter, sent } = recordingReporter();
  reportFrame(scene, reporter);
  assertEquals(sent, [{ x: 0, y: 0, w: 300, h: 100 }]);
  // Another writer removes one, then the other; the scene's patch drops each from the board.
  scene.blocks.delete("b");
  reportFrame(scene, reporter);
  scene.blocks.delete("a");
  reportFrame(scene, reporter);
  reportFrame(scene, reporter);
  assertEquals(sent, [{ x: 0, y: 0, w: 300, h: 100 }, { x: 0, y: 0, w: 100, h: 100 }, null]);
});

Deno.test("selection report: an outset kind's line is part of the rectangle (#1794, ADR-0418)", () => {
  const bounds = { x: 100, y: 200, w: 300, h: 100 };
  // The line sits 16 screen pixels out at any zoom.
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 1 }, null, 16), {
    x: 84,
    y: 184,
    w: 332,
    h: 132,
  });
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 2 }, null, 16), {
    x: 184,
    y: 384,
    w: 632,
    h: 232,
  });
  // A line that is no number above 0 adds nothing; a huge one is held to 64.
  for (const line of [0, -16, Number.NaN, Number.NEGATIVE_INFINITY]) {
    assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 1 }, null, line), bounds);
  }
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 1 }, null, 1e12)?.x, 36);
});

Deno.test("selection report: the rectangle is drawn bounds on screen, raised over a name", () => {
  const bounds = { x: 100, y: 200, w: 300, h: 100 };
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 1 }, null), bounds);
  assertEquals(selectionScreenRect(bounds, { x: 50, y: 100, zoom: 2 }, null), {
    x: 100,
    y: 200,
    w: 600,
    h: 200,
  });
  // A frame's name 24 pixels above it at 50% reaches 48 board units higher.
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 0.5 }, 152), {
    x: 50,
    y: 76,
    w: 150,
    h: 74,
  });
  // A name below the top of the selection changes nothing.
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 1 }, 400), bounds);
  // At 1% and at 400% the rectangle scales with the zoom.
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 0.01 }, null)?.w, 3);
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 4 }, null)?.w, 1_200);
});

Deno.test("selection report: hostile bounds, cameras and names give null or finite numbers", () => {
  const bounds = { x: 0, y: 0, w: 10, h: 10 };
  assertEquals(selectionScreenRect(undefined, { x: 0, y: 0, zoom: 1 }, null), null);
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 0 }, null), null);
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: -1 }, null), null);
  assertEquals(selectionScreenRect({ ...bounds, w: -5 }, { x: 0, y: 0, zoom: 1 }, null), null);
  assertEquals(selectionScreenRect(bounds, { x: 0, y: 0, zoom: 1 }, Number.NaN), bounds);
  for (const value of NUMERIC_EDGES) {
    const cameras = [
      { x: value, y: 0, zoom: 1 },
      { x: 0, y: value, zoom: 1 },
      { x: 0, y: 0, zoom: value },
    ];
    const rects = [{ ...bounds, x: value }, { ...bounds, w: value }, { ...bounds, h: value }];
    for (const camera of cameras) {
      for (const rect of rects) {
        const result = selectionScreenRect(rect, camera, value);
        if (result === null) continue;
        assert([result.x, result.y, result.w, result.h].every(Number.isFinite), String(value));
      }
    }
  }
});

Deno.test("selection report: the reporter sends a copy, and only what changed", () => {
  const { reporter, sent } = recordingReporter();
  // The app starts with no selection, so a first null sends nothing.
  assertFalse(reporter.report(null));
  const rect = { x: 1, y: 2, w: 3, h: 4 };
  assert(reporter.report(rect));
  assertFalse(reporter.report({ ...rect }));
  assert(reporter.report({ ...rect, h: 5 }));
  assert(reporter.report(null));
  assertFalse(reporter.report(null));
  assertEquals(sent, [rect, { ...rect, h: 5 }, null]);
  assert(sent[0] !== rect, "the rectangle sent is the reporter's own copy");
  assertEquals(reporter.last, null);
});

/**
 * The commits and duplicates in the log.
 */
function drops(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("move") || line.startsWith("duplicate"));
}

Deno.test("scene input: an Alt drag drags out copies and leaves the originals (#192)", () => {
  const scene = fakeScene([
    ["frame", block("frame", 0, 0, 400, 400)],
    ["inner", block("sticky", 50, 50, 100, 100, "frame")],
  ]);
  const { input } = scene;
  // Alt held before the press: the frame and what it holds follow the pointer as copies.
  input.down({ x: 10, y: -10 }, 0, ALT);
  input.move({ x: 110, y: 40 }, ALT);
  assertEquals(lastPreview(scene) ?? null, null, "the originals stay where they are");
  const copies = scene.copies.at(-1);
  assert(copies !== null && copies !== undefined);
  assertEquals(copies.get("frame"), { x: 100, y: 50, w: 400, h: 400 });
  assertEquals(copies.get("inner"), { x: 150, y: 100, w: 100, h: 100 });
  assertEquals(scene.cursors.at(-1), "copy");
  input.up({ x: 110, y: 40 }, ALT);
  // Only the selected frame is named: its contents come with it, as a duplicate copies them.
  assertEquals(drops(scene), ["duplicate frame by 100,50"]);
  assertEquals(scene.copies.at(-1), null);
  assertEquals(scene.blocks.get("frame")?.x, 0);
});

Deno.test("scene input: Alt pressed or let go mid-drag switches copying and moving, no jump", () => {
  const scene = fakeScene([["a", block("sticky", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 50 }, NO_MODIFIERS);
  assertEquals(lastPreview(scene)?.get("a")?.x, 40);
  input.setModifiers(ALT);
  assertEquals(lastPreview(scene), null);
  assertEquals(scene.copies.at(-1)?.get("a")?.x, 40, "the copy is where the block was drawn");
  input.setModifiers(NO_MODIFIERS);
  assertEquals(scene.copies.at(-1), null);
  assertEquals(lastPreview(scene)?.get("a")?.x, 40);
  input.up({ x: 90, y: 50 }, NO_MODIFIERS);
  assertEquals(drops(scene), ["move a@40,0"]);
  // Pressed again before the release, the drop is a copy.
  input.down({ x: 90, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 150 }, NO_MODIFIERS);
  input.up({ x: 90, y: 150 }, ALT);
  assertEquals(drops(scene), ["move a@40,0", "duplicate a by 0,100"]);
});

Deno.test("scene input: every way an Alt drag is stopped drops its copies and makes none", () => {
  const stops: [string, (input: SceneInput) => void][] = [
    ["Escape", (input) => input.cancel()],
    ["a lost pointer", (input) => input.cancel()],
    ["back where it started", (input) => input.up({ x: 50, y: 50 }, ALT)],
  ];
  for (const [what, stop] of stops) {
    const scene = fakeScene([["a", block("sticky", 0, 0, 100, 100)]]);
    scene.input.down({ x: 50, y: 50 }, 0, ALT);
    scene.input.move({ x: 150, y: 50 }, ALT);
    if (what === "back where it started") scene.input.move({ x: 50, y: 50 }, ALT);
    stop(scene.input);
    assertEquals(drops(scene), [], what);
    assertEquals(scene.copies.at(-1), null, what);
  }
});

Deno.test("scene input: an Alt drag snaps, pans at the edge, and ignores a second pointer", () => {
  const scene = fakeScene([
    ["a", block("sticky", 0, 0, 100, 100)],
    ["b", block("sticky", 300, 205, 100, 100)],
  ]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, ALT);
  // Within reach of b's top edge: the copy snaps to it, as a move would.
  input.move({ x: 50, y: 252 }, ALT);
  assertEquals(scene.copies.at(-1)?.get("a")?.y, 205);
  assertEquals(lastDecorations(scene).guides.length > 0, true);
  // A second button changes nothing; the edge of the view moves it.
  input.down({ x: 400, y: 400 }, 0, ALT);
  input.move({ x: VIEWPORT.width - 2, y: 252 }, ALT);
  const before = scene.state.camera.x;
  assert(input.edgePan(16));
  assert(scene.state.camera.x > before);
  input.up({ x: VIEWPORT.width - 2, y: 252 }, ALT);
  assertEquals(drops(scene).length, 1);
  assert(drops(scene)[0]?.startsWith("duplicate a by "));
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: a 200-block Alt drag over 10,000 blocks keeps up with the pointer", () => {
  const entries: [string, FakeBlock][] = [];
  for (let index = 0; index < 10_000; index++) {
    entries.push([
      `b${index}`,
      block("sticky", (index % 100) * 150, Math.floor(index / 100) * 150, 100, 100),
    ]);
  }
  const scene = fakeScene(entries);
  scene.state.selection = entries.slice(0, 200).map(([id]) => id);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, ALT);
  input.move({ x: 60, y: 60 }, ALT);
  // A second of pointer moves at 120 Hz, each placing 200 copies.
  const started = performance.now();
  for (let step = 0; step < 120; step++) input.move({ x: 60 + step, y: 60 + step / 2 }, ALT);
  const perMove = (performance.now() - started) / 120;
  assertEquals(scene.copies.at(-1)?.size, 200);
  assertFasterThan(perMove, 8, `${perMove.toFixed(2)} ms a move`);
  input.up({ x: 180, y: 120 }, ALT);
  assertEquals(drops(scene).length, 1);
});

Deno.test("scene input: only the release of the button that started a gesture ends it (#470)", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 150, y: 50 }, NO_MODIFIERS);
  for (const button of [1, 2, 3, 4, -1, NaN, Infinity]) {
    input.down({ x: 150, y: 50 }, button, NO_MODIFIERS);
    input.up({ x: 150, y: 50 }, NO_MODIFIERS, button);
    assertEquals(input.busy, true, `button ${button} changes nothing`);
  }
  assertEquals(commits(scene), []);
  input.move({ x: 160, y: 50 }, NO_MODIFIERS);
  input.up({ x: 160, y: 50 }, NO_MODIFIERS, 0);
  assertEquals(commits(scene), ["move a@110,0"]);
  assertEquals(input.busy, false);
});

Deno.test("scene input: no menu opens over a left gesture, nor after a right press interrupted it (#470)", () => {
  const scene = fakeScene([["a", block("note", 0, 0, 100, 100)]]);
  const { input } = scene;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 150, y: 50 }, NO_MODIFIERS);
  input.down({ x: 150, y: 50 }, 2, NO_MODIFIERS);
  // Windows sends the menu event on the right release, while the left is still held.
  input.contextMenu({ x: 150, y: 50 });
  input.up({ x: 150, y: 50 }, NO_MODIFIERS, 0);
  // A late one, after the left release, is the interrupting press's too.
  input.contextMenu({ x: 150, y: 50 });
  assertEquals(scene.log.filter((line) => line.startsWith("menu")), []);
  // The next right click, on the moved card, opens its menu, as on macOS, where the menu event
  // comes with the press.
  input.down({ x: 150, y: 50 }, 2, NO_MODIFIERS);
  input.contextMenu({ x: 150, y: 50 });
  input.up({ x: 150, y: 50 }, NO_MODIFIERS, 2);
  assertEquals(scene.log.filter((line) => line.startsWith("menu")), ["menu a"]);
});

/**
 * A board for the stored lock (#136): a locked rectangle `bg` with two cards on it, a locked
 * frame `lf` holding a card, and a free frame `ff` holding a locked card.
 */
function lockedScene(): FakeScene {
  const scene = fakeScene([
    ["bg", block("note", 0, 0, 400, 300)],
    ["s1", block("note", 20, 20, 50, 50)],
    ["s2", block("note", 300, 200, 50, 50)],
    ["lf", block("frame", 600, 0, 300, 300)],
    ["inside", block("note", 650, 50, 50, 50, "lf")],
    ["ff", block("frame", 1000, 0, 300, 300)],
    ["carried", block("note", 1050, 50, 50, 50, "ff")],
  ]);
  for (const id of ["bg", "lf", "carried"]) scene.state.lockedInPlace.add(id);
  return scene;
}

Deno.test("scene input: a click selects a locked block; a drag on it draws a marquee and moves nothing", () => {
  const scene = lockedScene();
  click(scene.input, { x: 200, y: 150 });
  assertEquals(scene.state.selection, ["bg"]);
  // The marquee from the locked block takes exactly the two cards on it, never the block.
  scene.state.selection = [];
  drag(scene.input, { x: 10, y: 10 }, { x: 390, y: 290 });
  assertEquals(commits(scene), []);
  assertEquals(scene.state.selection, ["s1", "s2"]);
  assertEquals(scene.blocks.get("bg"), block("note", 0, 0, 400, 300));
  // A drag of 200 pixels from it leaves it where it was and draws the marquee as it goes.
  scene.input.down({ x: 380, y: 20 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 380, y: 220 }, NO_MODIFIERS);
  assert(lastDecorations(scene).marquee !== null, "a marquee drawn");
  scene.input.cancel();
  assertEquals(scene.blocks.get("bg"), block("note", 0, 0, 400, 300));
});

Deno.test("scene input: a marquee that starts with Shift takes the locked blocks too (L4)", () => {
  const scene = lockedScene();
  // From the empty board past the locked background: without Shift it is left out.
  drag(scene.input, { x: 500, y: 350 }, { x: 10, y: 10 });
  assertEquals(scene.state.selection, ["s1", "s2"]);
  // With Shift held at the start the locked block is taken as well.
  scene.state.selection = [];
  scene.input.down({ x: 500, y: 350 }, 0, SHIFT);
  scene.input.move({ x: 10, y: 10 }, SHIFT);
  scene.input.up({ x: 10, y: 10 }, SHIFT);
  assert(scene.state.selection.includes("bg"), "the locked block is taken");
  assert(scene.state.selection.includes("s1") && scene.state.selection.includes("s2"));
  // Shift held only partway through changes nothing: it is the start that counts.
  scene.state.selection = [];
  scene.input.down({ x: 500, y: 350 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 450, y: 320 }, NO_MODIFIERS);
  scene.input.move({ x: 10, y: 10 }, SHIFT);
  scene.input.up({ x: 10, y: 10 }, SHIFT);
  assertFalse(scene.state.selection.includes("bg"));
});

Deno.test("scene input: Shift adds locked blocks to the selection one click at a time", () => {
  const scene = lockedScene();
  click(scene.input, { x: 200, y: 150 });
  click(scene.input, { x: 700, y: -10 }, SHIFT);
  assertEquals(scene.state.selection, ["bg", "lf"]);
});

Deno.test("scene input: a locked block takes no hover outline, no handles and no edit on a click", () => {
  const scene = lockedScene();
  scene.input.move({ x: 200, y: 150 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, null);
  assertEquals(scene.cursors.at(-1), "default");
  // Selected alone, its corner offers no handle: a press there is a press on the block.
  scene.state.selection = ["bg"];
  drag(scene.input, { x: 400, y: 300 }, { x: 450, y: 350 });
  assertEquals(commits(scene), []);
  // A click on it selected alone does not open an edit.
  click(scene.input, { x: 200, y: 150 });
  assertEquals(scene.edits, []);
});

Deno.test("scene input: a selection's locked blocks stay while the rest moves or resizes", () => {
  const scene = lockedScene();
  scene.state.selection = ["s2", "bg"];
  drag(scene.input, { x: 320, y: 220 }, { x: 330, y: 230 });
  assertEquals(commits(scene), ["move s2@310,210"]);
  const resized = lockedScene();
  resized.state.selection = ["s2", "bg"];
  // The box's bottom right corner is s2's: it scales alone, bg keeps its size.
  drag(resized.input, { x: 350, y: 250 }, { x: 400, y: 300 }, COMMAND);
  assert(commits(resized).every((line) => !line.includes("bg")), commits(resized).join());
});

Deno.test("scene input: a free frame carries its locked card, a locked frame stays and its card moves", () => {
  const scene = lockedScene();
  scene.state.selection = ["ff"];
  drag(scene.input, { x: 1010, y: 10 }, { x: 1020, y: 30 });
  assertEquals(commits(scene), ["move ff@1010,20 carried@1060,70"]);
  // A press on the locked frame's border draws a marquee; the card inside it moves.
  const locked = lockedScene();
  locked.state.selection = ["lf"];
  drag(locked.input, { x: 600, y: 150 }, { x: 640, y: 170 });
  assertEquals(commits(locked), []);
  drag(locked.input, { x: 660, y: 60 }, { x: 680, y: 80 });
  assertEquals(commits(locked), ["move inside@670,70"]);
});

Deno.test("scene input: hostile ids are never locked blocks to the gestures", () => {
  const scene = lockedScene();
  for (const word of PROTOTYPE_WORDS) scene.state.lockedInPlace.add(word);
  drag(scene.input, { x: 320, y: 220 }, { x: 330, y: 230 });
  assertEquals(commits(scene), ["move s2@310,210"]);
});

Deno.test("scene input: the text tool adds where clicked, or at the width a drag draws", () => {
  // A click adds an auto-width text block at the point, then the tool goes back to Select.
  const clicked = fakeScene();
  clicked.state.tool = "textBlock";
  assertEquals(clicked.cursors.at(-1) ?? "text", "text");
  clicked.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  assert(clicked.input.busy, "a press with the text tool waits for its release");
  clicked.input.move({ x: 102, y: 101 }, NO_MODIFIERS);
  clicked.input.up({ x: 102, y: 101 }, NO_MODIFIERS);
  assertEquals(clicked.log, ["create textBlock 100,100"]);
  assertEquals(clicked.state.tool, "select");
  // A drag of 4 pixels or more draws a dashed box, and its release adds at the width drawn.
  const dragged = fakeScene();
  dragged.state.tool = "textBlock";
  dragged.input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  dragged.input.move({ x: 300, y: 120 }, NO_MODIFIERS);
  assertEquals(lastDecorations(dragged).draft, { x: 0, y: 0, w: 300, h: 120 });
  dragged.input.up({ x: 300, y: 120 }, NO_MODIFIERS);
  assertEquals(dragged.log, ["create textBlock 0,0 w300"]);
  // A drag to the left starts the box where it ends, and a narrow drag is at least 40 wide.
  const narrow = fakeScene();
  narrow.state.tool = "textBlock";
  drag(narrow.input, { x: 50, y: 50 }, { x: 40, y: 20 });
  assertEquals(narrow.log, ["create textBlock 40,20 w40"]);
});

Deno.test("scene input: Escape mid-draw with the text tool adds nothing", () => {
  const scene = fakeScene();
  scene.state.tool = "textBlock";
  scene.input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 200, y: 50 }, NO_MODIFIERS);
  assert(scene.input.cancel());
  scene.input.up({ x: 200, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.log.filter((line) => line.startsWith("create")), []);
  assertEquals(lastDecorations(scene).draft, null);
});

Deno.test("scene input: the text tool on a block a click edits edits it instead of adding", () => {
  const scene = fakeScene([["s1", block("sticky", 0, 0, 220, 200)]]);
  scene.state.tool = "textBlock";
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.up({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.log.filter((line) => line.startsWith("create")), []);
  assertEquals(scene.edits.map((edit) => edit.id), ["s1"]);
  assertEquals(scene.state.tool, "select");
  // A frame is no block a click edits, so the text tool adds inside it.
  const framed = fakeScene([["f1", block("frame", 0, 0, 400, 300)]]);
  framed.state.tool = "textBlock";
  click(framed.input, { x: 200, y: 200 });
  assertEquals(framed.log.filter((line) => line.startsWith("create")), [
    "create textBlock 200,200",
  ]);
});

Deno.test("scene input: a text block's side sets its width, fixing it, with the width beside it", () => {
  const scene = fakeScene([["t1", block("textBlock", 100, 100, 200, 42)]]);
  scene.state.selection = ["t1"];
  scene.input.down({ x: 300, y: 121 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 400, y: 121 }, NO_MODIFIERS);
  const preview = lastPreview(scene)?.get("t1");
  assertEquals(preview?.fixesWidth, true);
  assertEquals(preview?.w, 300);
  assertEquals(lastDecorations(scene).label?.text, "300");
  scene.input.up({ x: 400, y: 121 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["reshape t1 100,100 300x42 fixed"]);
});

Deno.test("scene input: a text block's corner scales it whole, its type size beside it", () => {
  const scene = fakeScene([["t1", { ...block("textBlock", 100, 100, 200, 40), fontSize: 24 }]]);
  scene.state.selection = ["t1"];
  // The bottom right corner, dragged to double the width: the height follows.
  scene.input.down({ x: 300, y: 140 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 500, y: 150 }, NO_MODIFIERS);
  const preview = lastPreview(scene)?.get("t1");
  assertEquals([preview?.w, preview?.h, preview?.scale], [400, 80, 2]);
  assertEquals(lastDecorations(scene).label?.text, "48 px");
  scene.input.up({ x: 500, y: 150 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["reshape t1 100,100 400x80 scale 2 se"]);
  // Alt scales about the center.
  const centered = fakeScene([["t1", block("textBlock", 100, 100, 200, 40)]]);
  centered.state.selection = ["t1"];
  drag(centered.input, { x: 300, y: 140 }, { x: 350, y: 140 }, ALT);
  assertEquals(commits(centered), ["reshape t1 50,90 300x60 scale 1.5 se center"]);
});

Deno.test("scene input: a text block's corner stops where its type would pass 1 or 1,000", () => {
  const big = fakeScene([["t1", { ...block("textBlock", 0, 0, 200, 40), fontSize: 500 }]]);
  big.state.selection = ["t1"];
  big.input.down({ x: 200, y: 40 }, 0, NO_MODIFIERS);
  big.input.move({ x: 5000, y: 5000 }, NO_MODIFIERS);
  assertEquals(lastPreview(big)?.get("t1")?.w, 400, "500 doubles to 1,000 and no further");
  assertEquals(lastDecorations(big).label?.text, "1000 px");
  big.input.up({ x: 5000, y: 5000 }, NO_MODIFIERS);
  const small = fakeScene([["t1", { ...block("textBlock", 0, 0, 200, 40), fontSize: 2 }]]);
  small.state.selection = ["t1"];
  drag(small.input, { x: 200, y: 40 }, { x: -900, y: -900 });
  assertEquals(commits(small), ["reshape t1 0,0 100x20 scale 0.5 se"]);
});

Deno.test("scene input: hostile points while drawing or scaling text commit nothing broken", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const scene = fakeScene([["t1", block("textBlock", 0, 0, 200, 40)]]);
    scene.state.tool = "textBlock";
    scene.input.down({ x: value, y: 0 }, 0, NO_MODIFIERS);
    scene.input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
    scene.input.move({ x: value, y: value }, NO_MODIFIERS);
    scene.input.up({ x: value, y: value }, NO_MODIFIERS);
    scene.state.selection = ["t1"];
    drag(scene.input, { x: 200, y: 40 }, { x: value, y: value });
    assertEquals(scene.nonFinite, [], String(value));
  }
});

Deno.test("scene input: the label and the box follow the box's own size helpers", () => {
  const scaling = { size: 24, smallest: 1, largest: 1000 };
  assertEquals(scaledTypeSize(scaling, 2), 48);
  assertEquals(scaledTypeSize(scaling, 1000), 1000);
  assertEquals(scaledTypeSize(scaling, 0), 1);
  assertEquals(scaledTypeSize(scaling, Number.NaN), 24);
  const box = { x: 100, y: 100, w: 200, h: 40 };
  assertEquals(scaleBox(box, 2, "se", false), { x: 100, y: 100, w: 400, h: 80 });
  assertEquals(scaleBox(box, 2, "nw", false), { x: -100, y: 60, w: 400, h: 80 });
  assertEquals(scaleBox(box, 2, "ne", true), { x: 0, y: 80, w: 400, h: 80 });
});

/**
 * A fake scene with `tool` picked and the camera at the board's origin at zoom 1.
 */
function drawingScene(tool: "shape" | "frame" | "sticky" | "note" = "shape"): FakeScene {
  const scene = fakeScene();
  scene.state.tool = tool;
  return scene;
}

/**
 * The blocks the fake board was asked to add.
 */
function created(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("create"));
}

Deno.test("scene draw: a press is a click until it travels 3 pixels", () => {
  // 2 pixels is a click: the shape is added at its own size, centered on the press; 3 draws a
  // box, held to the shape's smallest size, 8 by 8.
  const cases: readonly (readonly [Point, string])[] = [
    [{ x: 102, y: 100 }, "create shape 100,100"],
    [{ x: 101, y: 101 }, "create shape 100,100"],
    [{ x: 103, y: 100 }, "create shape 100,100 w8 h8"],
    [{ x: 104, y: 100 }, "create shape 100,100 w8 h8"],
  ];
  for (const [to, expected] of cases) {
    const scene = drawingScene();
    drag(scene.input, { x: 100, y: 100 }, to);
    assertEquals(created(scene), [expected], JSON.stringify(to));
    assertEquals(scene.state.tool, "select");
  }
});

Deno.test("scene draw: a box drawn in any direction is added at its size", () => {
  const cases: readonly (readonly [Point, string])[] = [
    [{ x: 500, y: 400 }, "create shape 300,300 w200 h100"],
    [{ x: 100, y: 200 }, "create shape 100,200 w200 h100"],
    [{ x: 500, y: 200 }, "create shape 300,200 w200 h100"],
    [{ x: 100, y: 400 }, "create shape 100,300 w200 h100"],
  ];
  for (const [to, expected] of cases) {
    const scene = drawingScene();
    drag(scene.input, { x: 300, y: 300 }, to);
    assertEquals(created(scene), [expected], JSON.stringify(to));
  }
  // A frame is drawn the same way, held to its own smallest size, 80 by 80.
  const frame = drawingScene("frame");
  drag(frame.input, { x: 300, y: 300 }, { x: 310, y: 500 });
  assertEquals(created(frame), ["create frame 300,300 w80 h200"]);
});

Deno.test("scene draw: Shift draws a square and Alt draws about the press", () => {
  const square = drawingScene();
  drag(square.input, { x: 300, y: 300 }, { x: 500, y: 350 }, { ...NO_MODIFIERS, shift: true });
  assertEquals(created(square), ["create shape 300,300 w200 h200"]);
  const up = drawingScene();
  drag(up.input, { x: 300, y: 300 }, { x: 250, y: 100 }, { ...NO_MODIFIERS, shift: true });
  assertEquals(created(up), ["create shape 100,100 w200 h200"]);
  const centered = drawingScene();
  drag(centered.input, { x: 300, y: 300 }, { x: 400, y: 350 }, { ...NO_MODIFIERS, alt: true });
  assertEquals(created(centered), ["create shape 200,250 w200 h100"]);
  // Shift pressed mid-drag squares the box at once.
  const mid = drawingScene();
  mid.input.down({ x: 300, y: 300 }, 0, NO_MODIFIERS);
  mid.input.move({ x: 500, y: 350 }, NO_MODIFIERS);
  mid.input.setModifiers({ ...NO_MODIFIERS, shift: true });
  assertEquals(lastDecorations(mid).draft, { x: 300, y: 300, w: 200, h: 200 });
});

Deno.test("scene draw: a box with no width is held to the smallest size", () => {
  const scene = drawingScene();
  drag(scene.input, { x: 300, y: 300 }, { x: 300, y: 400 });
  assertEquals(created(scene), ["create shape 300,300 w8 h100"]);
  const left = drawingScene();
  drag(left.input, { x: 300, y: 300 }, { x: 300, y: 200 });
  assertEquals(created(left), ["create shape 300,200 w8 h100"]);
});

Deno.test("scene draw: the outline shows in the selection blue and the app hears of it", () => {
  const scene = drawingScene();
  scene.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 101, y: 100 }, NO_MODIFIERS);
  assertEquals(scene.gestures, [], "a press that has not traveled is no gesture");
  scene.input.move({ x: 300, y: 250 }, NO_MODIFIERS);
  assertEquals(scene.gestures, ["draw"]);
  const drawn = lastDecorations(scene);
  assertEquals([drawn.draft, drawn.gesture], [{ x: 100, y: 100, w: 200, h: 150 }, "draw"]);
  // The real block is painted at the box, and its size read beside the pointer (ADR-0417 P2).
  assertEquals([drawn.draftKind, drawn.size?.text], ["shape", "200 × 150"]);
  assertEquals(drawn.size?.handle, { x: 300, y: 250 });
  assertEquals(created(scene), [], "nothing is added before the release");
  scene.input.up({ x: 300, y: 250 }, NO_MODIFIERS);
  assertEquals(scene.gestures, ["draw", null]);
  assertEquals(lastDecorations(scene).draft, null);
  assertEquals(created(scene), ["create shape 100,100 w200 h150"]);
});

Deno.test("scene draw: Escape, a lost pointer and a blur add nothing", () => {
  const scene = drawingScene();
  scene.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 300, y: 250 }, NO_MODIFIERS);
  assert(scene.input.cancel());
  assertEquals(lastDecorations(scene), NO_DECORATIONS);
  scene.input.up({ x: 300, y: 250 }, NO_MODIFIERS);
  assertEquals(created(scene), []);
  assertEquals(scene.gestures, ["draw", null]);
  // A press canceled before it traveled adds nothing either.
  const press = drawingScene();
  press.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  assert(press.input.cancel());
  press.input.up({ x: 100, y: 100 }, NO_MODIFIERS);
  assertEquals(created(press), []);
  // Another button pressed and let go mid-draw changes nothing (#470).
  const chorded = drawingScene();
  chorded.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  chorded.input.move({ x: 300, y: 250 }, NO_MODIFIERS);
  chorded.input.down({ x: 300, y: 250 }, 2, NO_MODIFIERS);
  chorded.input.up({ x: 300, y: 250 }, NO_MODIFIERS, 2);
  assertEquals(created(chorded), []);
  chorded.input.up({ x: 300, y: 250 }, NO_MODIFIERS, 0);
  assertEquals(created(chorded), ["create shape 100,100 w200 h150"]);
});

Deno.test("scene draw: a preset's outline follows the pointer before the click, then goes (#86)", () => {
  const scene = drawingScene("frame");
  scene.state.placeSize = { w: 794, h: 1123 };
  scene.input.move({ x: 120, y: 80 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).draft, { x: 120, y: 80, w: 794, h: 1123 });
  // On the grid, as a press lands; Ctrl leaves it where the pointer is.
  scene.state.grid = 20;
  scene.input.move({ x: 133, y: 87 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).draft, { x: 140, y: 80, w: 794, h: 1123 });
  scene.input.move({ x: 133, y: 87 }, { ...NO_MODIFIERS, command: true });
  assertEquals(lastDecorations(scene).draft, { x: 133, y: 87, w: 794, h: 1123 });
  // Leaving the board takes it away, and coming back shows it again.
  scene.input.leave();
  assertEquals(lastDecorations(scene).draft, null);
  scene.input.move({ x: 100, y: 100 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).draft, { x: 100, y: 100, w: 794, h: 1123 });
  // A click adds the frame there; the tool goes back to Select and the outline goes.
  drag(scene.input, { x: 100, y: 100 }, { x: 100, y: 100 });
  assertEquals(created(scene), ["create frame 100,100"]);
  assertEquals(scene.state.tool, "select");
  scene.input.refresh();
  assertEquals(lastDecorations(scene).draft ?? null, null);
  // Custom shows nothing, and another kind's tool shows nothing.
  const custom = drawingScene("frame");
  custom.input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(custom.decorations.some((frame) => (frame.draft ?? null) !== null), false);
  const shape = drawingScene("shape");
  shape.state.placeSize = { w: 100, h: 100 };
  shape.input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(shape.decorations.some((frame) => (frame.draft ?? null) !== null), false);
});

Deno.test("scene draw: a sticky shows about the pointer in its color before the click (#150)", () => {
  const scene = drawingScene("sticky");
  scene.state.placeSize = { w: 300, h: 300, centered: true, fill: 0xf7a8cb };
  scene.input.move({ x: 400, y: 300 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).draft, { x: 250, y: 150, w: 300, h: 300 });
  assertEquals(lastDecorations(scene).draftFill, 0xf7a8cb);
  // On the grid by its middle, as a click lands.
  scene.state.grid = 20;
  scene.input.move({ x: 409, y: 291 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).draft, { x: 250, y: 150, w: 300, h: 300 });
  // A size with no fill is outlined alone.
  scene.state.placeSize = { w: 200, h: 200, centered: true };
  scene.input.move({ x: 500, y: 500 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).draftFill, undefined);
  scene.input.leave();
  assertEquals(lastDecorations(scene).draft, null);
});

Deno.test("scene draw: a drag with a preset chosen still draws any size", () => {
  const scene = drawingScene("frame");
  scene.state.placeSize = { w: 794, h: 1123 };
  scene.input.move({ x: 300, y: 300 }, NO_MODIFIERS);
  drag(scene.input, { x: 300, y: 300 }, { x: 500, y: 400 });
  assertEquals(created(scene), ["create frame 300,300 w200 h100"]);
});

Deno.test("scene draw: the box snaps to the grid and to other blocks, and Ctrl turns it off", () => {
  const grid = drawingScene();
  grid.state.grid = 20;
  drag(grid.input, { x: 103, y: 98 }, { x: 311, y: 289 });
  assertEquals(created(grid), ["create shape 100,100 w220 h180"]);
  const free = drawingScene();
  free.state.grid = 20;
  drag(free.input, { x: 103, y: 98 }, { x: 311, y: 289 }, { ...NO_MODIFIERS, command: true });
  assertEquals(created(free), ["create shape 103,98 w208 h191"]);
  // A block's left edge at 400 catches the box's right edge 3 pixels short of it.
  const lined = fakeScene([["n", block("note", 400, 0, 300, 600)]]);
  lined.state.tool = "shape";
  lined.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  lined.input.move({ x: 397, y: 300 }, NO_MODIFIERS);
  assert(lastDecorations(lined).guides.length > 0, "a guide to the block's edge");
  lined.input.up({ x: 397, y: 300 }, NO_MODIFIERS);
  assertEquals(created(lined), ["create shape 100,100 w300 h200"]);
});

Deno.test("scene draw: a zoom mid-drag keeps the press where it was on the board", () => {
  const scene = drawingScene();
  scene.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 200, y: 200 }, NO_MODIFIERS);
  scene.state.camera = { x: 0, y: 0, zoom: 2 };
  scene.input.refollow();
  assertEquals(lastDecorations(scene).draft, { x: 100, y: 100, w: 8, h: 8 });
  scene.input.move({ x: 300, y: 300 }, NO_MODIFIERS);
  scene.input.up({ x: 300, y: 300 }, NO_MODIFIERS);
  assertEquals(created(scene), ["create shape 100,100 w50 h50"]);
});

Deno.test("scene draw: the view moves at the board's edge, and a broken point adds nothing odd", () => {
  const scene = drawingScene();
  scene.input.down({ x: 400, y: 300 }, 0, NO_MODIFIERS);
  assertFalse(scene.input.edgePan(16), "a press that has not traveled moves no view");
  scene.input.move({ x: VIEWPORT.width - 2, y: 300 }, NO_MODIFIERS);
  assert(scene.input.edgePan(16));
  assert(scene.state.camera.x > 0, "the view moved right");
  scene.input.move({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, NO_MODIFIERS);
  scene.input.up({ x: Number.NaN, y: 300 }, NO_MODIFIERS);
  assertEquals(created(scene).length, 1);
  assertEquals(scene.nonFinite, []);
});

/**
 * Two cards with a connector `line` between them, level, from (220, 100) to (400, 100), and a
 * second connector `low` far below, for the connector selection tests (#44).
 */
function linedScene(): FakeScene {
  const scene = fakeScene([
    ["a", block("note", 0, 50, 220, 100)],
    ["b", block("note", 400, 50, 220, 100)],
  ]);
  scene.state.lines.set("line", [{ x: 220, y: 100 }, { x: 400, y: 100 }]);
  scene.state.lines.set("low", [{ x: 0, y: 600 }, { x: 600, y: 600 }]);
  return scene;
}

Deno.test("input: a click within 6 pixels of a line selects it, and 7 pixels away does not", () => {
  for (const [offset, taken] of [[5, true], [6, true], [7, false]] as const) {
    const scene = linedScene();
    click(scene.input, { x: 300, y: 100 + offset });
    assertEquals(scene.state.connectors, taken ? ["line"] : [], `${offset} pixels`);
  }
  // At half zoom the same 6 pixels reach twice as far on the board.
  const far = linedScene();
  far.state.camera = { x: 0, y: 0, zoom: 0.5 };
  click(far.input, { x: 150, y: 50 + 5 });
  assertEquals(far.state.connectors, ["line"]);
});

Deno.test("input: a click on a line selects it alone; Shift adds and removes it", () => {
  const scene = linedScene();
  click(scene.input, { x: 100, y: 100 });
  assertEquals(scene.state.selection, ["a"]);
  click(scene.input, { x: 300, y: 101 });
  assertEquals([scene.state.selection, scene.state.connectors], [[], ["line"]]);
  const shift = { ...NO_MODIFIERS, shift: true };
  click(scene.input, { x: 300, y: 600 }, shift);
  assertEquals(scene.state.connectors, ["line", "low"]);
  click(scene.input, { x: 300, y: 600 }, shift);
  assertEquals(scene.state.connectors, ["line"]);
  // Shift and a block keeps the line; a plain click on a block or the board lets it go.
  click(scene.input, { x: 500, y: 100 }, shift);
  assertEquals([scene.state.selection, scene.state.connectors], [["b"], ["line"]]);
  click(scene.input, { x: 100, y: 100 });
  assertEquals([scene.state.selection, scene.state.connectors], [["a"], []]);
  click(scene.input, { x: 300, y: 101 });
  click(scene.input, { x: 300, y: 300 });
  assertEquals([scene.state.selection, scene.state.connectors], [[], []]);
});

Deno.test("input: a line under a card is not hit through it, and a drag from a line moves nothing", () => {
  const scene = linedScene();
  // A line drawn across a card: the card takes the press.
  scene.state.lines.set("across", [{ x: 0, y: 100 }, { x: 220, y: 100 }]);
  click(scene.input, { x: 110, y: 100 });
  assertEquals([scene.state.selection, scene.state.connectors], [["a"], []]);
  drag(scene.input, { x: 300, y: 100 }, { x: 360, y: 200 });
  assertEquals(commits(scene), []);
  assertEquals(lastDecorations(scene).marquee, null);
  assertEquals(scene.state.connectors, ["line"], "the release is a click on the line");
});

Deno.test("input: a marquee takes a line whose whole path is inside it, and Escape gives it back", () => {
  const scene = linedScene();
  click(scene.input, { x: 300, y: 600 });
  assertEquals(scene.state.connectors, ["low"]);
  // Over half the line only: not taken. Over all of it: taken, and the earlier one let go.
  scene.input.down({ x: 210, y: 20 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 300, y: 200 }, NO_MODIFIERS);
  assertEquals(scene.state.connectors, []);
  scene.input.move({ x: 650, y: 200 }, NO_MODIFIERS);
  assertEquals(scene.state.connectors, ["line"]);
  assert(scene.input.cancel());
  assertEquals(scene.state.connectors, ["low"], "Escape gives back the lines selected before");
  drag(scene.input, { x: 210, y: 20 }, { x: 410, y: 200 });
  assertEquals(scene.state.connectors, ["line"]);
  assertEquals(scene.log.at(-1), "lines line", "the release tells the app");
});

Deno.test("input: the pointer over a line shows the pointer and marks the line", () => {
  const scene = linedScene();
  scene.input.move({ x: 300, y: 103 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "pointer");
  assertEquals(lastDecorations(scene).hoverConnector, "line");
  scene.input.move({ x: 300, y: 300 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hoverConnector, null);
  assertEquals(scene.cursors.at(-1), "default");
});

Deno.test("input: a right click on a line opens the line's menu", () => {
  const scene = linedScene();
  scene.input.contextMenu({ x: 300, y: 100 });
  scene.input.contextMenu({ x: 100, y: 100 });
  scene.input.contextMenu({ x: 300, y: 300 });
  assertEquals(scene.log.filter((line) => line.startsWith("menu")), [
    "menu line line",
    "menu a",
    "menu board",
  ]);
});

Deno.test("hostile: a pointer that is no number takes no line", () => {
  const scene = linedScene();
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    click(scene.input, { x: value, y: 100 });
    scene.input.move({ x: 300, y: value }, NO_MODIFIERS);
  }
  assertEquals(scene.state.connectors, []);
  assertEquals(scene.nonFinite, []);
});

/**
 * The lined scene with a third card `c` below and the line from `a` to `b` selected, for
 * dragging its end (#48).
 */
function reconnectScene(): FakeScene {
  const scene = linedScene();
  scene.blocks.set("c", block("sticky", 300, 400, 200, 200));
  scene.state.ends.set("line", { from: "a", to: "b" });
  scene.state.connectors = ["line"];
  return scene;
}

/**
 * The reconnects the scene asked for.
 */
function reconnects(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("reconnect ") && !line.includes("preview"));
}

Deno.test("input: Alt held as a line's end is dropped on the empty board removes the line (#517)", () => {
  const scene = reconnectScene();
  drag(scene.input, { x: 402, y: 101 }, { x: 700, y: 700 }, ALT);
  assertEquals(scene.log.filter((line) => line.startsWith("remove ")), ["remove line"]);
  assertEquals(reconnects(scene), []);
  assertEquals(scene.log.at(-1)?.startsWith("remove line") ?? false, true);
});

Deno.test("input: Alt does not remove a line dropped on a block, or released without moving", () => {
  const onBlock = reconnectScene();
  drag(onBlock.input, { x: 402, y: 101 }, { x: 302, y: 498 }, ALT);
  assertEquals(onBlock.log.filter((line) => line.startsWith("remove ")), []);
  assertEquals(reconnects(onBlock).length, 1);
  const still = reconnectScene();
  still.input.down({ x: 402, y: 101 }, 0, ALT);
  still.input.up({ x: 402, y: 101 }, ALT);
  assertEquals(still.log.filter((line) => line.startsWith("remove ")), []);
});

Deno.test("input: without Alt a line's end dropped on the empty board is still freed", () => {
  const scene = reconnectScene();
  drag(scene.input, { x: 402, y: 101 }, { x: 700, y: 700 });
  assertEquals(scene.log.filter((line) => line.startsWith("remove ")), []);
  assertEquals(reconnects(scene).length, 1);
});

Deno.test("input: dragging a selected line's end onto a block's side moves it there", () => {
  const scene = reconnectScene();
  // The end handle wins over the card b under it.
  drag(scene.input, { x: 402, y: 101 }, { x: 302, y: 498 });
  assertEquals(reconnects(scene), ['reconnect line to c "left"']);
  assertEquals(scene.gestures, ["connect", null]);
});

Deno.test("input: an end snaps to a side within 12 pixels, the outline within 8, else auto", () => {
  const cases: readonly (readonly [Point, string])[] = [
    [{ x: 311, y: 500 }, '"left"'],
    [{ x: 313, y: 500 }, '"auto"'],
    [{ x: 400, y: 405 }, '"top"'],
    [{ x: 330, y: 404 }, '{"x":0.15,"y":0}'],
    [{ x: 400, y: 500 }, '"auto"'],
  ];
  for (const [to, anchor] of cases) {
    const scene = reconnectScene();
    drag(scene.input, { x: 400, y: 100 }, to);
    assertEquals(reconnects(scene), [`reconnect line to c ${anchor}`], JSON.stringify(to));
  }
  // Ctrl turns snapping off: the exact point of the outline nearest the pointer.
  const free = reconnectScene();
  drag(free.input, { x: 400, y: 100 }, { x: 302, y: 500 }, { ...NO_MODIFIERS, command: true });
  assertEquals(reconnects(free), ['reconnect line to c {"x":0,"y":0.5}']);
});

Deno.test("input: a drop on the other end's block or with no travel puts the line back", () => {
  for (const to of [{ x: 100, y: 100 }, { x: 401, y: 101 }]) {
    const scene = reconnectScene();
    drag(scene.input, { x: 400, y: 100 }, to);
    assertEquals(reconnects(scene), [], JSON.stringify(to));
    assertEquals(scene.log.at(-1)?.startsWith("reconnect preview off") ?? false, true);
  }
  // The same block and side again changes nothing either.
  const same = reconnectScene();
  same.state.ends.set("line", { from: "a", to: "c", toAnchor: "left" });
  same.state.lines.set("line", [{ x: 220, y: 100 }, { x: 300, y: 500 }]);
  drag(same.input, { x: 300, y: 500 }, { x: 302, y: 499 });
  assertEquals(reconnects(same), []);
  // Another anchor on the same block is a change.
  same.state.ends.set("line", { from: "a", to: "c", toAnchor: "top" });
  drag(same.input, { x: 300, y: 500 }, { x: 302, y: 499 });
  assertEquals(reconnects(same), ['reconnect line to c "left"']);
});

Deno.test("input: Escape mid-drag puts the line back and commits nothing", () => {
  const scene = reconnectScene();
  scene.input.down({ x: 400, y: 100 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 302, y: 498 }, NO_MODIFIERS);
  assert(scene.input.cancel());
  scene.input.up({ x: 302, y: 498 }, NO_MODIFIERS);
  assertEquals(reconnects(scene), []);
  assertEquals(scene.log.at(-1)?.startsWith("reconnect preview off") ?? false, true);
});

Deno.test("input: a connector removed or its target taken away mid-drag commits nothing", () => {
  const removed = reconnectScene();
  removed.input.down({ x: 400, y: 100 }, 0, NO_MODIFIERS);
  removed.input.move({ x: 302, y: 498 }, NO_MODIFIERS);
  removed.state.ends.delete("line");
  removed.input.up({ x: 302, y: 498 }, NO_MODIFIERS);
  assertEquals(reconnects(removed), []);
  // A target someone removed mid-drag leaves the empty board, where the end is freed.
  const target = reconnectScene();
  target.input.down({ x: 400, y: 100 }, 0, NO_MODIFIERS);
  target.input.move({ x: 302, y: 498 }, NO_MODIFIERS);
  target.blocks.delete("c");
  target.input.move({ x: 303, y: 498 }, NO_MODIFIERS);
  target.input.up({ x: 303, y: 498 }, NO_MODIFIERS);
  assertEquals(reconnects(target), ['reconnect line to {"x":303,"y":498} "auto"']);
});

Deno.test("input: an end dropped on the empty board is freed there (ADR-0089)", () => {
  const scene = reconnectScene();
  drag(scene.input, { x: 400, y: 100 }, { x: 900, y: 900 });
  assertEquals(reconnects(scene), ['reconnect line to {"x":900,"y":900} "auto"']);
  assertEquals(scene.log.at(-2), "reconnect preview free");
  // The start too, and a camera that is not the origin's: the point is in board units.
  const moved = reconnectScene();
  moved.state.camera = { x: -100, y: -50, zoom: 2 };
  moved.state.lines.set("line", [{ x: 100, y: 75 }, { x: 250, y: 100 }]);
  drag(moved.input, { x: 400, y: 250 }, { x: 900, y: 400 });
  assertEquals(reconnects(moved), ['reconnect line from {"x":350,"y":150} "auto"']);
});

Deno.test("input: a free end dropped where it already was, or on the other free end, changes nothing", () => {
  const scene = reconnectScene();
  scene.state.ends.set("line", { from: { x: 700, y: 700 }, to: { x: 900, y: 900 } });
  scene.state.lines.set("line", [{ x: 700, y: 700 }, { x: 900, y: 900 }]);
  // Dragged away and back to the same point.
  scene.input.down({ x: 900, y: 900 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 950, y: 950 }, NO_MODIFIERS);
  scene.input.move({ x: 900, y: 900 }, NO_MODIFIERS);
  scene.input.up({ x: 900, y: 900 }, NO_MODIFIERS);
  // Onto the other free end, which would leave a line of no length.
  drag(scene.input, { x: 900, y: 900 }, { x: 700, y: 700 });
  assertEquals(reconnects(scene), []);
  // Anywhere else frees it there, and the other end may then be a block's.
  drag(scene.input, { x: 900, y: 900 }, { x: 302, y: 498 });
  assertEquals(reconnects(scene), ['reconnect line to c "left"']);
});

Deno.test("input: Shift holds a dragged end to 45 degree steps from the other end", () => {
  // The other end is free at 700,700, so the line starts there exactly.
  const cases: readonly (readonly [Point, string])[] = [
    // 22 degrees from level stays level; 23 goes to 45, as far along as the pointer reaches.
    [
      { x: 700 + 200 * Math.cos(Math.PI * 22 / 180), y: 700 + 200 * Math.sin(Math.PI * 22 / 180) },
      '{"x":885.44,"y":700}',
    ],
    [
      { x: 700 + 200 * Math.cos(Math.PI * 23 / 180), y: 700 + 200 * Math.sin(Math.PI * 23 / 180) },
      '{"x":831.12,"y":831.12}',
    ],
    // Straight up, and back to the left.
    [{ x: 703, y: 500 }, '{"x":700,"y":500}'],
    [{ x: 500, y: 690 }, '{"x":500,"y":700}'],
  ];
  for (const [to, end] of cases) {
    const scene = reconnectScene();
    scene.state.ends.set("line", { from: { x: 700, y: 700 }, to: { x: 900, y: 900 } });
    scene.state.lines.set("line", [{ x: 700, y: 700 }, { x: 900, y: 900 }]);
    drag(scene.input, { x: 900, y: 900 }, to, { ...NO_MODIFIERS, shift: true });
    assertEquals(reconnects(scene), [`reconnect line to ${end} "auto"`], JSON.stringify(to));
  }
});

Deno.test("input: Shift held over a block attaches where the held line enters it", () => {
  const scene = reconnectScene();
  // From a free end level with c's middle, a little off level towards it stays level and enters
  // c's left side at its middle height.
  scene.state.ends.set("line", { from: { x: 100, y: 500 }, to: { x: 900, y: 900 } });
  scene.state.lines.set("line", [{ x: 100, y: 500 }, { x: 900, y: 900 }]);
  drag(scene.input, { x: 900, y: 900 }, { x: 420, y: 530 }, { ...NO_MODIFIERS, shift: true });
  assertEquals(reconnects(scene), ['reconnect line to c {"x":0,"y":0.5}']);
});

Deno.test("input: pressing Shift mid-drag holds the free end at once", () => {
  const scene = reconnectScene();
  scene.state.ends.set("line", { from: { x: 700, y: 700 }, to: { x: 900, y: 900 } });
  scene.state.lines.set("line", [{ x: 700, y: 700 }, { x: 900, y: 900 }]);
  scene.input.down({ x: 900, y: 900 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 950, y: 720 }, NO_MODIFIERS);
  scene.input.setModifiers({ ...NO_MODIFIERS, shift: true });
  scene.input.up({ x: 950, y: 720 }, { ...NO_MODIFIERS, shift: true });
  assertEquals(reconnects(scene), ['reconnect line to {"x":950,"y":700} "auto"']);
});

/**
 * A board holding one sticky at 100,100, 220 by 200, selected alone.
 */
function stickyScene(w = 220, h = 200): FakeScene {
  const scene = fakeScene([["sticky", block("sticky", 100, 100, w, h)]]);
  scene.state.selection = ["sticky"];
  return scene;
}

/**
 * The sticky's box after the gesture, as the fake board holds it.
 */
function stickyBox(scene: FakeScene): FakeBlock {
  const box = scene.blocks.get("sticky");
  assert(box !== undefined);
  return box;
}

Deno.test("sticky corners: each corner scales it about the opposite one, keeping its shape", () => {
  // Each corner, dragged out 110 across: the box grows to 330 by 300, the far corner fixed.
  const corners: [Handle, Point, Point, string][] = [
    ["se", { x: 320, y: 300 }, { x: 430, y: 300 }, "100,100 330x300"],
    ["sw", { x: 100, y: 300 }, { x: -10, y: 300 }, "-10,100 330x300"],
    ["ne", { x: 320, y: 100 }, { x: 430, y: 100 }, "100,0 330x300"],
    ["nw", { x: 100, y: 100 }, { x: -10, y: 100 }, "-10,0 330x300"],
  ];
  for (const [handle, from, to, expected] of corners) {
    for (const modifiers of [NO_MODIFIERS, SHIFT]) {
      const scene = stickyScene();
      drag(scene.input, from, to, { ...modifiers, command: true });
      assertEquals(
        commits(scene),
        [`reshape sticky ${expected}`],
        `${handle}, Shift ${modifiers.shift}`,
      );
    }
  }
});

Deno.test("sticky corners: Alt scales it about its center, its shape kept", () => {
  const scene = stickyScene();
  drag(scene.input, { x: 320, y: 300 }, { x: 375, y: 300 }, { ...ALT, command: true });
  assertEquals(commits(scene), ["reshape sticky 45,50 330x300"]);
});

Deno.test("sticky corners: a sticky offers its four corners and no sides", () => {
  const rule = rulesFor("sticky").resize;
  assertEquals(rule, "keep-ratio");
  const offered = HANDLES.filter((handle) => offeredHandle(rule, handle) !== undefined);
  assertEquals([...offered].sort(), ["ne", "nw", "se", "sw"]);
});

Deno.test("sticky corners: dragging past the far corner stops at its smallest, shape kept", () => {
  const scene = stickyScene();
  drag(scene.input, { x: 320, y: 300 }, { x: -900, y: -900 }, COMMAND);
  const box = stickyBox(scene);
  assertEquals([box.x, box.y, box.w], [100, 100, 80]);
  assertAlmostEquals(box.w / box.h, 220 / 200, 0.01, "the shape is kept at the floor");
});

Deno.test("sticky corners: a 1-unit sticky from an agent scales in a group, finite and square", () => {
  const scene = fakeScene([
    ["sticky", block("sticky", 0, 0, 1, 1)],
    ["note", block("note", 100, 0, 200, 100)],
  ]);
  scene.state.selection = ["sticky", "note"];
  drag(scene.input, { x: 300, y: 100 }, { x: 600, y: 200 }, COMMAND);
  const grown = scene.blocks.get("sticky");
  assert(grown !== undefined);
  assertEquals(scene.nonFinite, []);
  assertEquals(grown.w, grown.h, "a square stays square");
  assert(grown.w > 1, "it grew with the group");
  const shrunk = fakeScene([
    ["sticky", block("sticky", 0, 0, 1, 1)],
    ["note", block("note", 100, 0, 200, 100)],
  ]);
  shrunk.state.selection = ["sticky", "note"];
  drag(shrunk.input, { x: 300, y: 100 }, { x: -900, y: -900 }, COMMAND);
  assertEquals(shrunk.nonFinite, []);
  const small = shrunk.blocks.get("sticky");
  assertEquals([small?.w, small?.h], [1, 1], "held at its own size");
});

Deno.test("sticky corners: its corner snaps to a line on one axis and keeps its shape", () => {
  const scene = fakeScene([
    ["sticky", block("sticky", 100, 100, 220, 200)],
    ["note", block("note", 600, 100, 200, 100)],
  ]);
  scene.state.selection = ["sticky"];
  // The right edge lands 3 units short of the note's left edge, at 597: it snaps to 600.
  drag(scene.input, { x: 320, y: 300 }, { x: 597, y: 300 });
  const box = scene.blocks.get("sticky");
  assert(box !== undefined);
  assertAlmostEquals(box.x + box.w, 600, 0.5, "snapped to the note's left edge");
  assertAlmostEquals(box.w / box.h, 220 / 200, 0.01, "the shape is kept");
  // With Ctrl held nothing snaps.
  const free = fakeScene([
    ["sticky", block("sticky", 100, 100, 220, 200)],
    ["note", block("note", 600, 100, 200, 100)],
  ]);
  free.state.selection = ["sticky"];
  drag(free.input, { x: 320, y: 300 }, { x: 597, y: 300 }, COMMAND);
  assertEquals(free.blocks.get("sticky")?.w, 497);
});

Deno.test("sticky corners: in a mixed group a sticky scales by one factor, never distorting", () => {
  const scene = fakeScene([
    ["sticky", block("sticky", 0, 0, 220, 200)],
    ["note", block("note", 300, 0, 400, 100)],
    ["frame", block("frame", 0, 300, 700, 100)],
  ]);
  scene.state.selection = ["sticky", "note", "frame"];
  drag(scene.input, { x: 700, y: 400 }, { x: 350, y: 200 }, COMMAND);
  const sticky = scene.blocks.get("sticky");
  assert(sticky !== undefined);
  assertAlmostEquals(sticky.w / sticky.h, 220 / 200, 0.01, "the sticky keeps its shape");
  assert(sticky.w < 220, "the sticky shrank with the group");
  // Scaled hard down, the sticky stops at its smallest, still in shape.
  const hard = fakeScene([
    ["sticky", block("sticky", 0, 0, 220, 200)],
    ["note", block("note", 300, 0, 400, 100)],
  ]);
  hard.state.selection = ["sticky", "note"];
  drag(hard.input, { x: 700, y: 200 }, { x: -2000, y: -2000 }, COMMAND);
  const floor = hard.blocks.get("sticky");
  assert(floor !== undefined);
  assertEquals(floor.w, 80);
  assertAlmostEquals(floor.w / floor.h, 220 / 200, 0.02);
});

Deno.test("sticky corners: Escape mid-resize leaves the sticky as it was", () => {
  const scene = stickyScene();
  scene.input.down({ x: 320, y: 300 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 500, y: 500 }, NO_MODIFIERS);
  assert(scene.input.cancel());
  scene.input.up({ x: 500, y: 500 }, NO_MODIFIERS);
  assertEquals(commits(scene), []);
  assertEquals(lastPreview(scene), null);
  assertEquals([stickyBox(scene).w, stickyBox(scene).h], [220, 200]);
});

Deno.test("kept ratio: one factor on both axes, the smaller, held at the smallest size", () => {
  const origin = { x: 0, y: 0, w: 220, h: 200 };
  const from = { x: 0, y: 0, w: 1_000, h: 500 };
  const placed = { x: 10, y: 20, w: 1, h: 1 };
  // The group widens by 2 and heightens by 1.5: the sticky takes 1.5 on both.
  const wide = keptRatio(placed, origin, from, { x: 0, y: 0, w: 2_000, h: 750 }, { w: 80, h: 40 });
  assertEquals(wide, { x: 10, y: 20, w: 330, h: 300 });
  const tiny = keptRatio(placed, origin, from, { x: 0, y: 0, w: 10, h: 5 }, { w: 80, h: 40 });
  assertEquals([tiny.w, tiny.h], [80, 73], "the floor keeps the shape");
  for (const edge of NUMERIC_EDGES) {
    const box = { x: 0, y: 0, w: edge, h: edge };
    const hostile = keptRatio(placed, box, from, box, { w: 80, h: 40 });
    assert(Number.isFinite(hostile.w) && Number.isFinite(hostile.h), `finite from ${edge}`);
  }
});

/**
 * A board holding one note at 0,0, 300 by 400, whose content needs `content`, selected alone.
 */
function noteScene(content: number | undefined, fields: Partial<FakeBlock> = {}): FakeScene {
  const note: FakeBlock = {
    ...block("note", 0, 0, 300, 400),
    ...(content === undefined ? {} : { content }),
    ...fields,
  };
  const scene = fakeScene([["note", note]]);
  scene.state.selection = ["note"];
  return scene;
}

/**
 * Two clicks on a handle at `at`, then the double click the browser sends.
 */
function doubleClickHandle(input: SceneInput, at: Point): void {
  click(input, at);
  click(input, at);
  input.doubleClick(at);
}

Deno.test("note height: a note offers all eight handles", () => {
  const rule = rulesFor("note").resize;
  assertEquals(rule, "grows-with-content");
  const offered = HANDLES.filter((handle) => offeredHandle(rule, handle) !== undefined);
  assertEquals([...offered].sort(), [...HANDLES].sort());
});

Deno.test("note height: the bottom handle up stops at the content, down adds room", () => {
  const up = noteScene(250);
  drag(up.input, { x: 150, y: 400 }, { x: 150, y: 100 }, COMMAND);
  assertEquals(commits(up), ["reshape note 0,0 300x250"]);
  const down = noteScene(250);
  drag(down.input, { x: 150, y: 400 }, { x: 150, y: 600 }, COMMAND);
  assertEquals(commits(down), ["reshape note 0,0 300x600"]);
  // The top handle stops at the content too, the bottom kept.
  const top = noteScene(250);
  drag(top.input, { x: 150, y: 0 }, { x: 150, y: 390 }, COMMAND);
  assertEquals(commits(top), ["reshape note 0,150 300x250"]);
});

Deno.test("note height: 0, 1 and 10,000 lines of content", () => {
  // No content known: the kind's own smallest height is the floor.
  const none = noteScene(undefined);
  drag(none.input, { x: 150, y: 400 }, { x: 150, y: -900 }, COMMAND);
  assertEquals(commits(none), ["reshape note 0,0 300x40"]);
  const one = noteScene(68);
  drag(one.input, { x: 150, y: 400 }, { x: 150, y: -900 }, COMMAND);
  assertEquals(commits(one), ["reshape note 0,0 300x68"]);
  // 10,000 lines of 24: the note is already as tall as its content, so nothing shortens it.
  const long = noteScene(240_068, { h: 240_068 });
  drag(long.input, { x: 150, y: 240_068 }, { x: 150, y: 0 }, COMMAND);
  assertEquals(commits(long), []);
  assertEquals(long.nonFinite, []);
});

Deno.test("note height: Shift and Alt on each handle keep the content as the floor", () => {
  for (const handle of HANDLES) {
    for (const modifiers of [SHIFT, ALT, { ...SHIFT, alt: true }]) {
      const scene = noteScene(250);
      const from = handlePoint({ x: 0, y: 0, w: 300, h: 400 }, handle);
      drag(scene.input, from, { x: 150, y: 200 }, { ...modifiers, command: true });
      const note = scene.blocks.get("note");
      assert(note !== undefined);
      assert(note.h >= 250, `${handle} with ${JSON.stringify(modifiers)}: ${note.h} high`);
      assert(note.w >= 160, `${handle}: ${note.w} wide`);
      assertEquals(scene.nonFinite, []);
    }
  }
  // Alt on the bottom handle grows it about its middle.
  const centered = noteScene(250);
  drag(centered.input, { x: 150, y: 400 }, { x: 150, y: 500 }, { ...ALT, command: true });
  assertEquals(commits(centered), ["reshape note 0,-100 300x600"]);
});

Deno.test("note height: a double click on the top or bottom handle stores the content height", () => {
  const bottom = noteScene(250);
  doubleClickHandle(bottom.input, { x: 150, y: 400 });
  assertEquals(commits(bottom), ["reshape note 0,0 300x250"]);
  assertEquals(bottom.edits, [], "the double click opens no edit");
  const top = noteScene(250);
  doubleClickHandle(top.input, { x: 150, y: 0 });
  assertEquals(commits(top), ["reshape note 0,0 300x250"], "the top stays where it is");
  // A side or a corner fits nothing.
  for (const at of [{ x: 300, y: 200 }, { x: 300, y: 400 }]) {
    const side = noteScene(250);
    doubleClickHandle(side.input, at);
    assertEquals(commits(side), [], `${at.x},${at.y}`);
  }
});

Deno.test("note height: a double click on a folded note's handle, or a frame's, fits nothing", () => {
  const folded = noteScene(250, { collapsed: true });
  doubleClickHandle(folded.input, { x: 150, y: 400 });
  assertEquals(commits(folded), []);
  const frame = fakeScene([["frame", block("frame", 0, 0, 300, 400)]]);
  frame.state.selection = ["frame"];
  doubleClickHandle(frame.input, { x: 150, y: 400 });
  assertEquals(commits(frame), []);
});

Deno.test("note height: a group scale never takes a note below its content", () => {
  const scene = fakeScene([
    ["note", { ...block("note", 0, 0, 300, 400), content: 350 }],
    ["sticky", block("sticky", 400, 0, 220, 200)],
  ]);
  scene.state.selection = ["note", "sticky"];
  drag(scene.input, { x: 620, y: 400 }, { x: 310, y: 200 }, COMMAND);
  const note = scene.blocks.get("note");
  assert(note !== undefined);
  assert(note.h >= 350, `the note is ${note.h} high, its content 350`);
  assert(note.w < 300, "it still narrowed with the group");
});

Deno.test("note height: a 1-unit note from an agent is held to its content in a group", () => {
  const scene = fakeScene([
    ["note", { ...block("note", 0, 0, 1, 1), content: 68 }],
    ["frame", block("frame", 100, 0, 300, 300)],
  ]);
  scene.state.selection = ["note", "frame"];
  drag(scene.input, { x: 400, y: 300 }, { x: 600, y: 500 }, COMMAND);
  const note = scene.blocks.get("note");
  assert(note !== undefined);
  assertEquals(scene.nonFinite, []);
  assert(Number.isFinite(note.h) && note.h >= 1);
});

/**
 * Where `handle` of `bounds` sits on the board.
 */
function handlePoint(bounds: Rect, handle: Handle): Point {
  const point = handlePoints(bounds).find((entry) => entry.handle === handle);
  assert(point !== undefined);
  return { x: point.x, y: point.y };
}

/**
 * Two cards, `a` hovered so it shows its connection dots, and `b` to its right (#113).
 */
function dottedScene(): FakeScene {
  const scene = fakeScene([
    ["a", block("note", 0, 0, 100, 100)],
    ["b", block("sticky", 300, 0, 100, 100)],
  ]);
  scene.state.hover = "a";
  return scene;
}

/**
 * Logs a connect or a reconnect, and notes a free end whose point is no number.
 */
function logEnd(records: Records, line: string, end: ConnectorTarget): void {
  records.log.push(line);
  if (typeof end !== "string") checkFinite(records, line.split(" ")[0] ?? "", [end.x, end.y]);
}

/**
 * A dragged end's preview as the log writes it: off, or the block it would attach to, or free.
 */
function previewText(preview: ReconnectPreview | null): string {
  return preview === null
    ? "reconnect preview off"
    : `reconnect preview ${preview.target?.block ?? "free"}`;
}

/**
 * Logs a line dropped on the empty board, and notes a point that is no number.
 */
function logDrop(
  records: Records,
  from: string,
  anchor: ConnectorAnchor,
  point: Point,
  screen: Point,
): void {
  records.log.push(`drop ${from} ${JSON.stringify(point)} ${JSON.stringify(anchor)}`);
  checkFinite(records, "drop", [point.x, point.y, screen.x, screen.y]);
}

/**
 * A connector's end as the log writes it: a block's id, or a free end's point as JSON.
 */
function endText(end: ConnectorTarget): string {
  return typeof end === "string" ? end : JSON.stringify(end);
}

/**
 * The lines the scene dropped on the empty board for the app to finish (#118).
 */
function dropped(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("drop "));
}

/**
 * The connectors the scene asked to draw.
 */
function connected(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("connect "));
}

Deno.test("input: dragging a dot draws a connector from that side to the block it ends on", () => {
  const scene = dottedScene();
  // A's right dot sits 16 pixels outside the middle of its right side.
  drag(scene.input, { x: 116, y: 50 }, { x: 302, y: 52 });
  assertEquals(connected(scene), ['connect a>b "right">"left"']);
  assertEquals(scene.gestures, ["connect", null]);
  assertEquals(scene.state.selection, [], "pressing a dot selects nothing");
});

Deno.test("input: a dot needs 6 pixels of travel, and a drop on its own block draws nothing", () => {
  const short = dottedScene();
  drag(short.input, { x: 116, y: 50 }, { x: 121, y: 50 });
  assertEquals(connected(short), []);
  assertEquals(short.gestures, [], "a press that did not travel is no gesture");
  const own = dottedScene();
  drag(own.input, { x: 116, y: 50 }, { x: 50, y: 50 });
  assertEquals(connected(own), []);
  assertEquals(own.connectorPreviews.at(-1), null);
  // The empty board hands the line to the app (#118); Shift holds it level with the dot's side.
  const free = dottedScene();
  drag(free.input, { x: 116, y: 50 }, { x: 600, y: 600 });
  drag(free.input, { x: 116, y: 50 }, { x: 600, y: 80 }, { ...NO_MODIFIERS, shift: true });
  assertEquals(dropped(free), [
    'drop a {"x":600,"y":600} "right"',
    'drop a {"x":600,"y":50} "right"',
  ]);
  assertEquals(connected(free), []);
  assertEquals(free.connectorPreviews.at(-1), null);
});

Deno.test("input: a click on a dot adds a connected copy that way, and hovering it says so (#79)", () => {
  const scene = dottedScene();
  // A's right dot sits 16 pixels outside the middle of its right side.
  scene.input.move({ x: 116, y: 50 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hoverDot, { block: "a", side: "right" });
  scene.input.down({ x: 116, y: 50 }, 0, NO_MODIFIERS);
  scene.input.up({ x: 118, y: 51 }, NO_MODIFIERS);
  // A drag of 6 pixels draws a line instead, and a click off the dots adds nothing.
  drag(scene.input, { x: 50, y: 116 }, { x: 50, y: 300 });
  scene.input.down({ x: 200, y: 200 }, 0, NO_MODIFIERS);
  scene.input.up({ x: 200, y: 200 }, NO_MODIFIERS);
  assertEquals(scene.log.filter((line) => line.startsWith("quick ")), ["quick a right"]);
  assertEquals(dropped(scene), ['drop a {"x":50,"y":300} "bottom"']);
  // Off the dot, the hover says no dot.
  scene.input.move({ x: 400, y: 400 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hoverDot, null);
});

Deno.test("input: from a dot, Ctrl places the end exactly and the middle attaches auto", () => {
  const exact = dottedScene();
  drag(exact.input, { x: 116, y: 50 }, { x: 305, y: 50 }, { ...NO_MODIFIERS, command: true });
  assertEquals(connected(exact), ['connect a>b "right">{"x":0,"y":0.5}']);
  const middle = dottedScene();
  drag(middle.input, { x: 50, y: 116 }, { x: 350, y: 50 });
  assertEquals(connected(middle), ['connect a>b "bottom">"auto"']);
});

Deno.test("input: the target removed mid-drag frees the end; Escape or no number draw nothing", () => {
  const removed = dottedScene();
  removed.input.down({ x: 116, y: 50 }, 0, NO_MODIFIERS);
  removed.input.move({ x: 302, y: 50 }, NO_MODIFIERS);
  removed.blocks.delete("b");
  removed.input.move({ x: 303, y: 50 }, NO_MODIFIERS);
  removed.input.up({ x: 303, y: 50 }, NO_MODIFIERS);
  // The block went, so the line is dropped on the empty board where the pointer let go.
  assertEquals(dropped(removed), ['drop a {"x":303,"y":50} "right"']);
  const escaped = dottedScene();
  escaped.input.down({ x: 116, y: 50 }, 0, NO_MODIFIERS);
  escaped.input.move({ x: 302, y: 50 }, NO_MODIFIERS);
  assert(escaped.input.cancel());
  escaped.input.up({ x: 302, y: 50 }, NO_MODIFIERS);
  assertEquals(connected(escaped), []);
  const broken = dottedScene();
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    broken.input.down({ x: 116, y: 50 }, 0, NO_MODIFIERS);
    broken.input.move({ x: value, y: 50 }, NO_MODIFIERS);
    broken.input.up({ x: value, y: 50 }, NO_MODIFIERS);
  }
  assertEquals([connected(broken), broken.nonFinite], [[], []]);
});

Deno.test("input: a connector dropped on a block's body attaches the whole block, #504", () => {
  // Anywhere inside past the side and outline reach, from a dot or from the line tool.
  for (const at of [{ x: 350, y: 50 }, { x: 330, y: 30 }, { x: 370, y: 70 }]) {
    const scene = dottedScene();
    drag(scene.input, { x: 116, y: 50 }, at);
    assertEquals(connected(scene), ['connect a>b "right">"auto"'], JSON.stringify(at));
  }
  // No modifier and no mode: a plain drag on a block still moves it, a click still selects.
  const plain = dottedScene();
  drag(plain.input, { x: 50, y: 50 }, { x: 250, y: 50 });
  assertEquals([connected(plain), plain.log.some((line) => line.startsWith("move"))], [[], true]);
});

Deno.test("input: a drop on the block it started from, or on a block removed at once, draws nothing", () => {
  const self = dottedScene();
  drag(self.input, { x: 116, y: 50 }, { x: 50, y: 50 });
  assertEquals([connected(self), dropped(self)], [[], []]);
  // Removed after the last move and before the release: the end is worked out again, free.
  const gone = dottedScene();
  gone.input.down({ x: 116, y: 50 }, 0, NO_MODIFIERS);
  gone.input.move({ x: 350, y: 50 }, NO_MODIFIERS);
  gone.blocks.delete("b");
  gone.input.up({ x: 350, y: 50 }, NO_MODIFIERS);
  assertEquals([connected(gone), dropped(gone)], [[], ['drop a {"x":350,"y":50} "right"']]);
});

Deno.test("input: a block moved mid-drag is judged where it is at the release", () => {
  const scene = dottedScene();
  scene.input.down({ x: 116, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 350, y: 50 }, NO_MODIFIERS);
  const moved = scene.blocks.get("b");
  if (moved !== undefined) scene.blocks.set("b", { ...moved, x: 800 });
  scene.input.move({ x: 351, y: 50 }, NO_MODIFIERS);
  scene.input.up({ x: 351, y: 50 }, NO_MODIFIERS);
  assertEquals(connected(scene), []);
});

Deno.test("input: the pointer over a dot keeps the block's hover and shows the crosshair", () => {
  const scene = dottedScene();
  scene.input.move({ x: 115, y: 52 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "crosshair");
  assertEquals(lastDecorations(scene).hover, "a");
});

/**
 * A scene input whose long press timer runs only when the test says, with a background block
 * under small cards: the background "bg" covers 0..400 by 0..400, the cards sit on it, and a
 * locked card too.
 */
function longPressScene(): {
  scene: FakeScene;
  input: SceneInput;
  ripen: () => void;
  timers: () => number;
} {
  const scene = fakeScene([
    ["bg", block("shape", 0, 0, 400, 400)],
    ["a", block("note", 100, 100, 50, 50)],
    ["b", block("note", 200, 100, 50, 50)],
    ["held", block("note", 100, 250, 50, 50)],
  ]);
  scene.state.lockedInPlace.add("held");
  const waiting: { ms: number; run: () => void; stopped: boolean }[] = [];
  const input = inputWith(scene, {
    after: (ms, run) => {
      const entry = { ms, run, stopped: false };
      waiting.push(entry);
      return () => {
        entry.stopped = true;
      };
    },
  });
  const ripen = () => {
    for (const entry of waiting.splice(0)) {
      assertEquals(entry.ms, LONG_PRESS_MS);
      if (!entry.stopped) entry.run();
    }
  };
  return { scene, input, ripen, timers: () => waiting.filter((entry) => !entry.stopped).length };
}

Deno.test("scene input: a long press on a background block draws a precise marquee", () => {
  const { scene, input, ripen } = longPressScene();
  // Pressed on the background, held still, then dragged round the two cards.
  input.down({ x: 90, y: 90 }, 0, NO_MODIFIERS);
  ripen();
  assertEquals(scene.cursors.at(-1), "crosshair");
  input.move({ x: 260, y: 160 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a", "b"]);
  assertEquals(lastDecorations(scene).preciseMarquee, true);
  input.up({ x: 260, y: 160 }, NO_MODIFIERS);
  assertEquals(scene.log.at(-1), "select a,b");
  assertEquals(commits(scene), [], "nothing moved");
});

Deno.test("scene input: a short press on a block still drags it, and a short drag is touch", () => {
  const moved = longPressScene();
  moved.input.down({ x: 120, y: 120 }, 0, NO_MODIFIERS);
  moved.input.move({ x: 140, y: 140 }, NO_MODIFIERS);
  moved.input.up({ x: 140, y: 140 }, NO_MODIFIERS);
  const moves = commits(moved.scene);
  assert(moves.length === 1 && moves[0]?.startsWith("move a@"), moves.join());
  // On the board outside the background, a quick drag is the ordinary marquee.
  const touch = fakeScene([["a", block("note", 100, 100, 50, 50)]]);
  drag(touch.input, { x: 500, y: 500 }, { x: 140, y: 140 });
  assertEquals(touch.state.selection, ["a"]);
  assertEquals(lastDecorations(touch).preciseMarquee, undefined);
});

Deno.test("scene input: precise takes a block at 90 percent and not at 2 units of overlap", () => {
  const { scene, input, ripen } = longPressScene();
  input.down({ x: 500, y: 500 }, 0, NO_MODIFIERS);
  ripen();
  // Overlapping "a" by 2 units: touch would take it, precise does not.
  input.move({ x: 148, y: 148 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, []);
  input.up({ x: 148, y: 148 }, NO_MODIFIERS);
  // 95 percent of "a" (50 by 47.5 of its 50 by 50), pressed on the background.
  input.down({ x: 90, y: 152.5 }, 0, NO_MODIFIERS);
  ripen();
  input.move({ x: 155, y: 102.5 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a"]);
  input.up({ x: 155, y: 102.5 }, NO_MODIFIERS);
});

/**
 * Two cards with Precise selection set as `on` says (#2965): every marquee is precise with no
 * long press at all.
 */
function preciseSelectionScene(on: boolean): { scene: FakeScene; input: SceneInput } {
  const scene = fakeScene([
    ["a", block("note", 100, 100, 50, 50)],
    ["b", block("note", 200, 100, 50, 50)],
  ]);
  scene.input.setPreciseSelection(on);
  return { scene, input: scene.input };
}

Deno.test("scene input: with Precise selection on, a quick marquee takes a block at 90 percent and not at 2 units of overlap (#2965)", () => {
  const { scene, input } = preciseSelectionScene(true);
  // Overlapping "a" by 2 units: an ordinary marquee takes it, a precise one does not.
  input.down({ x: 500, y: 500 }, 0, NO_MODIFIERS);
  input.move({ x: 148, y: 148 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, []);
  assertEquals(lastDecorations(scene).preciseMarquee, true, "drawn dashed, so it can be seen");
  input.up({ x: 148, y: 148 }, NO_MODIFIERS);
  // Round both cards whole, it takes both.
  input.down({ x: 500, y: 500 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 90 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a", "b"]);
  input.up({ x: 90, y: 90 }, NO_MODIFIERS);
});

Deno.test("scene input: with Precise selection off, a quick marquee takes what it touches, and a missing answer is off (#2965)", () => {
  // The setting turned off, and an input that was never told of it at all.
  const plain = fakeScene([
    ["a", block("note", 100, 100, 50, 50)],
    ["b", block("note", 200, 100, 50, 50)],
  ]);
  for (const host of [preciseSelectionScene(false), { scene: plain, input: plain.input }]) {
    host.input.down({ x: 500, y: 500 }, 0, NO_MODIFIERS);
    host.input.move({ x: 148, y: 148 }, NO_MODIFIERS);
    assertEquals(host.scene.state.selection, ["a", "b"]);
    assertEquals(lastDecorations(host.scene).preciseMarquee, undefined);
    host.input.up({ x: 148, y: 148 }, NO_MODIFIERS);
  }
});

Deno.test("scene input: Precise selection leaves a click on a block, and a drag of a block, as they were (#2965)", () => {
  const { scene, input } = preciseSelectionScene(true);
  input.down({ x: 120, y: 120 }, 0, NO_MODIFIERS);
  input.up({ x: 120, y: 120 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a"]);
  input.down({ x: 120, y: 120 }, 0, NO_MODIFIERS);
  input.move({ x: 140, y: 140 }, NO_MODIFIERS);
  input.up({ x: 140, y: 140 }, NO_MODIFIERS);
  const moves = commits(scene);
  assert(moves.length === 1 && moves[0]?.startsWith("move a@"), moves.join());
});

Deno.test("scene input: a precise marquee takes a locked block when it starts with Shift", () => {
  const { scene, input, ripen } = longPressScene();
  scene.state.selection = ["bg"];
  // From the empty board right of the background, round both cards and the locked one.
  input.down({ x: 500, y: 50 }, 0, SHIFT);
  ripen();
  input.move({ x: 90, y: 310 }, SHIFT);
  // Shift at the start takes the locked block inside it as well (L4).
  assertEquals(scene.state.selection, ["bg", "a", "b", "held"]);
  input.up({ x: 90, y: 310 }, SHIFT);
});

Deno.test("scene input: Escape mid precise marquee restores the selection from before", () => {
  const { scene, input, ripen } = longPressScene();
  scene.state.selection = ["held"];
  input.down({ x: 90, y: 90 }, 0, NO_MODIFIERS);
  ripen();
  input.move({ x: 260, y: 160 }, NO_MODIFIERS);
  assert(input.cancel());
  assertEquals(scene.state.selection, ["held"]);
  assertEquals(lastDecorations(scene).marquee, null);
  assertEquals(lastDecorations(scene).preciseMarquee, undefined);
});

Deno.test("scene input: a long press with no movement selects nothing and changes nothing", () => {
  const { scene, input, ripen, timers } = longPressScene();
  scene.state.selection = ["a"];
  input.down({ x: 500, y: 500 }, 0, NO_MODIFIERS);
  ripen();
  // A jitter of a pixel stays within the threshold.
  input.move({ x: 501, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a"]);
  input.up({ x: 501, y: 500 }, NO_MODIFIERS);
  // Released, it was a click on the board, as before, and the crosshair goes.
  assertEquals(scene.state.selection, []);
  assert(scene.cursors.at(-1) !== "crosshair");
  assertEquals(timers(), 0, "no timer left running");
});

Deno.test("scene input: a press on a selected block, a connector tool or a release ends the timer", () => {
  const { scene, input, timers } = longPressScene();
  scene.state.selection = ["a"];
  input.down({ x: 120, y: 120 }, 0, NO_MODIFIERS);
  assertEquals(timers(), 0, "a selected block's press moves it, never a precise marquee");
  input.up({ x: 120, y: 120 }, NO_MODIFIERS);
  input.down({ x: 500, y: 500 }, 0, NO_MODIFIERS);
  assertEquals(timers(), 1);
  input.up({ x: 500, y: 500 }, NO_MODIFIERS);
  assertEquals(timers(), 0);
  scene.state.tool = "connect";
  input.down({ x: 500, y: 500 }, 0, NO_MODIFIERS);
  assertEquals(timers(), 0);
  input.up({ x: 500, y: 500 }, NO_MODIFIERS);
});

/**
 * A scene holding a 200 by 100 shape at the origin, turned `rotation`, selected alone.
 */
function turnableScene(rotation?: number): FakeScene {
  const shape: FakeBlock = {
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    ...(rotation === undefined ? {} : { rotation }),
  };
  const scene = fakeScene([["s1", shape]]);
  scene.state.selection = ["s1"];
  return scene;
}

/**
 * The turns a scene's log holds, in order.
 */
function turnsOf(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("turn ") || line.startsWith("rotate "));
}

Deno.test("rotate gesture: the handle turns about the middle and release commits one change", () => {
  const scene = turnableScene();
  const handle = rotateHandlePoint({ x: 0, y: 0, w: 200, h: 100 }, 0, 1);
  scene.input.move(handle, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), ROTATE_CURSOR);
  scene.input.down(handle, 0, NO_MODIFIERS);
  assertEquals(scene.gestures.at(-1), "rotate");
  // From down and left of the middle to straight below it: a turn of 45 degrees back.
  scene.input.move({ x: 100, y: 300 }, NO_MODIFIERS);
  const label = scene.decorations.at(-1)?.label?.text;
  assert(label !== undefined && label.endsWith("°"), label);
  scene.input.up({ x: 100, y: 300 }, NO_MODIFIERS);
  const turns = turnsOf(scene);
  const last = turns.at(-1) ?? "";
  assert(last.startsWith("rotate s1 "), last);
  assertEquals(scene.gestures.at(-1), null);
});

Deno.test("rotate gesture: Shift snaps to 15 degrees, pressed mid-drag too; near a square angle snaps", () => {
  const scene = turnableScene();
  // A press just right of the bottom right corner: the ring outside it.
  const start = { x: 210, y: 105 };
  scene.input.down(start, 0, NO_MODIFIERS);
  const middle = { x: 100, y: 50 };
  // A quarter turn clockwise about the middle, then a hair more.
  const quarter = { x: middle.x - 55, y: middle.y + 110 };
  scene.input.move(quarter, NO_MODIFIERS);
  const plain = turnsOf(scene).at(-1);
  assert(plain !== undefined);
  scene.input.setModifiers(SHIFT);
  const snapped = Number((turnsOf(scene).at(-1) ?? "").split(" ").at(-1));
  assertEquals(snapped % 15, 0, "Shift pressed mid-drag snaps at once");
  scene.input.up(quarter, SHIFT);
  const committed = Number((turnsOf(scene).at(-1) ?? "").split(" ").at(-1));
  assertEquals(committed % 15, 0);
  // Without Shift, within 2 degrees of 90 is 90.
  const near = turnableScene(89);
  const nearHandle = rotateHandlePoint({ x: 0, y: 0, w: 200, h: 100 }, 89, 1);
  near.input.down(nearHandle, 0, NO_MODIFIERS);
  near.input.move({ x: nearHandle.x + 0.5, y: nearHandle.y }, NO_MODIFIERS);
  assertEquals(turnsOf(near).at(-1), "turn s1 90");
});

Deno.test("rotate gesture: Escape, a lost pointer and the window losing focus put the block back", () => {
  for (const label of ["Escape", "lost pointer", "blur"]) {
    const scene = turnableScene(30);
    const handle = rotateHandlePoint({ x: 0, y: 0, w: 200, h: 100 }, 30, 1);
    scene.input.down(handle, 0, NO_MODIFIERS);
    scene.input.move({ x: 400, y: 400 }, NO_MODIFIERS);
    // Each ends the gesture through cancel, as the scene's listeners do.
    assert(scene.input.cancel(), label);
    assertEquals(turnsOf(scene).at(-1), "turn s1 back", label);
    assertEquals(scene.gestures.at(-1), null, label);
    assertFalse(scene.log.some((line) => line.startsWith("rotate ")), label);
  }
});

Deno.test("rotate gesture: a drag through the middle never jumps or reads no number", () => {
  const scene = turnableScene();
  scene.input.down({ x: 210, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 150, y: 50 }, NO_MODIFIERS);
  const before = turnsOf(scene).at(-1);
  // At the middle itself the pointer gives no direction: the angle shown stays.
  scene.input.move({ x: 100, y: 50 }, NO_MODIFIERS);
  scene.input.move({ x: 101, y: 51 }, NO_MODIFIERS);
  assertEquals(turnsOf(scene).at(-1), before);
  for (const line of turnsOf(scene)) assert(!line.includes("NaN"), line);
  scene.input.move({ x: NaN, y: 50 }, NO_MODIFIERS);
  assertEquals(turnsOf(scene).at(-1), before);
});

Deno.test("rotate gesture: a block someone else holds shows not-allowed and does not turn", () => {
  const scene = turnableScene();
  scene.state.locks.set("s1", "Agent 1");
  const handle = rotateHandlePoint({ x: 0, y: 0, w: 200, h: 100 }, 0, 1);
  scene.input.move(handle, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "not-allowed");
  scene.input.down(handle, 0, NO_MODIFIERS);
  scene.input.move({ x: 300, y: 300 }, NO_MODIFIERS);
  scene.input.up({ x: 300, y: 300 }, NO_MODIFIERS);
  assertEquals(turnsOf(scene), []);
  // A block locked in place and a kind that does not turn offer no handle at all.
  const locked = turnableScene();
  locked.state.lockedInPlace.add("s1");
  assertEquals(locked.host.rotateTarget?.(handle), undefined);
  const sticky = fakeScene([["n1", { kind: "sticky", x: 0, y: 0, w: 200, h: 200 }]]);
  sticky.state.selection = ["n1"];
  assertEquals(sticky.host.rotateTarget?.({ x: -14, y: 214 }), undefined);
});

Deno.test("rotate gesture: a release at its own angle commits nothing", () => {
  const scene = turnableScene();
  scene.input.down({ x: 210, y: 105 }, 0, NO_MODIFIERS);
  scene.input.up({ x: 210, y: 105 }, NO_MODIFIERS);
  assertFalse(scene.log.some((line) => line.startsWith("rotate ")));
  assertEquals(turnsOf(scene).at(-1), "turn s1 back");
});

Deno.test("rotate gesture: a turned block resized by a corner keeps the opposite corner where it is", () => {
  const scene = turnableScene(90);
  // The corner handle the host finds, and a drag of it; the turn is worked out in the block's frame.
  scene.input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 180, y: 140 }, NO_MODIFIERS);
  const preview = scene.previews.at(-1)?.get("s1");
  assert(preview !== undefined && preview !== null);
  const middle = { x: preview.x + preview.w / 2, y: preview.y + preview.h / 2 };
  const corner = turnPoint({ x: preview.x, y: preview.y }, middle, 90);
  assertAlmostEquals(corner.x, 150, 1e-6);
  assertAlmostEquals(corner.y, -50, 1e-6);
  assert(preview.w !== 200 || preview.h !== 100, "the block changed size");
});

Deno.test("size readout: a resize reads the box's size under it, and nothing once released", () => {
  const scene = turnableScene();
  scene.input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 320, y: 200 }, COMMAND);
  const size = scene.decorations.at(-1)?.size;
  assert(size !== undefined && size !== null);
  assertEquals(size.text, "320 × 200");
  assertEquals(size.box, { x: 0, y: 0, w: 320, h: 200 });
  scene.input.up({ x: 320, y: 200 }, COMMAND);
  assertEquals(scene.decorations.at(-1)?.size ?? null, null);
});

/**
 * A scene with the pen picked, whose host records each line shown under the pen and each line
 * handed over on release (#167).
 */
function penScene(): {
  readonly scene: FakeScene;
  readonly input: SceneInput;
  readonly previews: (readonly StrokePoint[] | null)[];
  readonly lines: { readonly points: readonly StrokePoint[]; readonly zoom: number }[];
} {
  const scene = fakeScene([["n", block("note", 400, 400, 100, 100)]]);
  scene.state.tool = "stroke";
  const previews: (readonly StrokePoint[] | null)[] = [];
  const lines: { readonly points: readonly StrokePoint[]; readonly zoom: number }[] = [];
  const input = new SceneInput({
    ...scene.host,
    previewInk: (points) => void previews.push(points === null ? null : [...points]),
    ink: (points, zoom) => void lines.push({ points: [...points], zoom }),
  });
  return { scene, input, previews, lines };
}

Deno.test("scene input: the pen draws a line from press to release, and stays the pen (#167)", () => {
  const { scene, input, previews, lines } = penScene();
  scene.state.camera = { x: 0, y: 0, zoom: 2 };
  input.setPressure(0.7);
  input.down({ x: 10, y: 10 }, 0, NO_MODIFIERS);
  assert(input.busy && input.inking);
  // A move with samples the browser coalesced: every one is kept, with its own pressure.
  input.inkSamples([{ x: 20, y: 12 }, { x: 30, y: 16 }], [0.6, 0.5]);
  input.setPressure(0.4);
  input.move({ x: 40, y: 20 }, NO_MODIFIERS);
  input.up({ x: 40, y: 20 }, NO_MODIFIERS);
  assertEquals(lines.length, 1);
  assertEquals(lines[0]?.zoom, 2);
  assertEquals(lines[0]?.points.map((point) => [point.x, point.y, point.pressure]), [
    [5, 5, 0.7],
    [10, 6, 0.6],
    [15, 8, 0.5],
    [20, 10, 0.4],
  ]);
  assertEquals(previews.at(-1), null, "the line under the pen is cleared on release");
  assertEquals(scene.state.tool, "stroke", "the pen stays");
  assertFalse(input.busy);
  assertEquals(scene.gestures, ["draw", null]);
  // A press over a block draws there too: the pen draws over anything.
  drag(input, { x: 450, y: 450 }, { x: 480, y: 470 });
  assertEquals(lines.length, 2);
  assertFalse(scene.log.some((entry) => entry.startsWith("create")), scene.log.join("; "));
});

Deno.test("scene input: Shift holds the pen's line straight in 45 degree steps (#167)", () => {
  const { input, lines } = penScene();
  const shift = { ...NO_MODIFIERS, shift: true };
  input.down({ x: 0, y: 0 }, 0, shift);
  input.move({ x: 30, y: 10 }, shift);
  const angle = (50 * Math.PI) / 180;
  input.move({ x: Math.cos(angle) * 100, y: Math.sin(angle) * 100 }, shift);
  input.up({ x: Math.cos(angle) * 100, y: Math.sin(angle) * 100 }, shift);
  const points = lines[0]?.points ?? [];
  assertEquals(points.length, 2, "one straight segment");
  const end = points[1];
  assertAlmostEquals(Math.atan2(end?.y ?? 0, end?.x ?? 0), Math.PI / 4, 1e-9);
});

Deno.test("hostile: Escape mid-line, broken points and a flood of samples keep the pen sane (#167)", () => {
  const { input, previews, lines } = penScene();
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  input.move({ x: 10, y: 10 }, NO_MODIFIERS);
  assert(input.cancel());
  assertEquals(previews.at(-1), null, "Escape clears the line");
  assertEquals(lines, [], "and adds nothing");
  // Points and pressures that are not numbers are left out or read as none.
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  input.inkSamples(
    [{ x: Number.NaN, y: 1 }, { x: 5, y: Infinity }, { x: 5, y: 5 }],
    [Number.NaN, 2, -1],
  );
  input.setPressure(Number.NaN);
  input.up({ x: 6, y: 6 }, NO_MODIFIERS);
  const kept = lines[0]?.points ?? [];
  assert(kept.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
  assert(kept.every((point) => point.pressure > 0 && point.pressure <= 1), JSON.stringify(kept));
  // Samples past the cap stop the line growing rather than the page.
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  const flood = Array.from({ length: MAX_INK_SAMPLES + 10 }, (_, at) => ({ x: at % 50, y: 1 }));
  input.inkSamples(flood, []);
  input.up({ x: 1, y: 1 }, NO_MODIFIERS);
  assert((lines[1]?.points.length ?? 0) <= MAX_INK_SAMPLES);
  // Samples with no line under way change nothing.
  input.inkSamples([{ x: 1, y: 1 }], [0.5]);
  assertEquals(lines.length, 2);
});

Deno.test("scene input: with the pen's pressure off every sample is even, and on again it counts (#1100)", () => {
  const { input, lines } = penScene();
  input.setPressureOn(false);
  input.setPressure(0.9);
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  input.inkSamples([{ x: 5, y: 5 }, { x: 8, y: 8 }], [0.8, 1]);
  input.setPressure(0.2);
  input.move({ x: 10, y: 10 }, NO_MODIFIERS);
  input.up({ x: 10, y: 10 }, NO_MODIFIERS);
  assertEquals(lines[0]?.points.map((point) => point.pressure), [0.5, 0.5, 0.5, 0.5]);
  // Turned on again, the next line reads the device's pressure.
  input.setPressureOn(true);
  input.setPressure(0.9);
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  input.inkSamples([{ x: 5, y: 5 }], [0.8]);
  input.up({ x: 10, y: 10 }, NO_MODIFIERS);
  assertEquals(lines[1]?.points.slice(0, 2).map((point) => point.pressure), [0.9, 0.8]);
  // A line drawn with the pressure still on keeps what the device reported at the press.
  input.setPressure(0.6);
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  input.up({ x: 1, y: 1 }, NO_MODIFIERS);
  assertEquals(lines[2]?.points[0]?.pressure, 0.6);
});

/**
 * A scene with the eraser picked over two drawings and a note, whose host finds the drawings near
 * a segment by their boxes and records what the eraser marks and erases (#201).
 */
function eraserScene(): {
  readonly scene: FakeScene;
  readonly input: SceneInput;
  readonly previews: (readonly string[] | null)[];
  readonly erased: { readonly ids: readonly string[]; readonly path: readonly Point[] }[];
} {
  const scene = fakeScene([
    ["d1", block("stroke", 0, 0, 100, 20)],
    ["d2", block("stroke", 0, 100, 100, 20)],
    ["n", block("note", 0, 200, 100, 100)],
  ]);
  scene.state.tool = "erase";
  const previews: (readonly string[] | null)[] = [];
  const erased: { readonly ids: readonly string[]; readonly path: readonly Point[] }[] = [];
  const input = new SceneInput({
    ...scene.host,
    drawingsNear: (from, to, reach) =>
      [...scene.blocks.entries()].flatMap(([id, found]) => {
        if (found.kind !== "stroke") return [];
        const left = Math.min(from.x, to.x) - reach;
        const right = Math.max(from.x, to.x) + reach;
        const top = Math.min(from.y, to.y) - reach;
        const bottom = Math.max(from.y, to.y) + reach;
        const meets = found.x <= right && found.x + found.w >= left && found.y <= bottom &&
          found.y + found.h >= top;
        return meets ? [id] : [];
      }),
    previewErase: (ids) => void previews.push(ids === null ? null : [...ids].sort()),
    erase: (ids, path) => void erased.push({ ids: [...ids].sort(), path: [...path] }),
  });
  return { scene, input, previews, erased };
}

Deno.test("scene input: the eraser marks the drawings it passes over and erases them on release (#201)", () => {
  const { scene, input, previews, erased } = eraserScene();
  input.down({ x: 50, y: 10 }, 0, NO_MODIFIERS);
  assertEquals(previews.at(-1), ["d1"], "marked and dimmed at once");
  input.move({ x: 50, y: 110 }, NO_MODIFIERS);
  // Across the note too, which is never marked.
  input.move({ x: 50, y: 250 }, NO_MODIFIERS);
  assertEquals(previews.at(-1), ["d1", "d2"]);
  input.up({ x: 50, y: 250 }, NO_MODIFIERS);
  assertEquals(previews.at(-1), null);
  assertEquals(erased.map((swipe) => swipe.ids), [["d1", "d2"]]);
  assertEquals(erased[0]?.path.length, 3);
  assertEquals(scene.state.tool, "erase", "the eraser stays");
  assertFalse(lockableTool("erase"));
  // A swipe over nothing erases nothing.
  drag(input, { x: 300, y: 300 }, { x: 400, y: 300 });
  assertEquals(erased.length, 1);
  input.refresh();
  assertEquals(scene.cursors.at(-1), ERASER_CURSOR);
});

Deno.test("hostile: Escape mid-swipe restores the drawings and erases nothing (#201)", () => {
  const { input, previews, erased } = eraserScene();
  input.down({ x: 50, y: 10 }, 0, NO_MODIFIERS);
  input.move({ x: 50, y: 110 }, NO_MODIFIERS);
  assert(input.cancel());
  assertEquals(previews.at(-1), null);
  assertEquals(erased, []);
  // A broken point is ignored, and the swipe still ends where the pointer last was.
  input.down({ x: 50, y: 10 }, 0, NO_MODIFIERS);
  input.move({ x: Number.NaN, y: 50 }, NO_MODIFIERS);
  input.up({ x: Infinity, y: 0 }, NO_MODIFIERS);
  assertEquals(erased.map((swipe) => swipe.ids), [["d1"]]);
  assert(erased[0]?.path.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
});

Deno.test("scene input: a pen's eraser end erases while the tool picked stays, and the cursor follows it (#1101)", () => {
  const { scene, input, erased } = eraserScene();
  scene.state.tool = "select";
  input.setEraserEnd(true);
  assertEquals(scene.cursors.at(-1), ERASER_CURSOR, "the circle shows while the end hovers");
  input.down({ x: 50, y: 10 }, 0, NO_MODIFIERS, "pen");
  input.move({ x: 50, y: 110 }, NO_MODIFIERS);
  // The end changing mid swipe changes nothing under way.
  input.setEraserEnd(false);
  input.up({ x: 50, y: 110 }, NO_MODIFIERS, 0);
  assertEquals(erased.map((swipe) => swipe.ids), [["d1", "d2"]]);
  assertEquals(scene.state.tool, "select", "the tool picked is untouched");
  assertEquals(scene.cursors.at(-1), "default");
  // With the end let go, a press is the tool picked: select, which erases nothing.
  drag(input, { x: 50, y: 10 }, { x: 50, y: 110 });
  assertEquals(erased.length, 1);
});

Deno.test("hostile: a canceled eraser press erases nothing, and setting the end twice is harmless (#1101)", () => {
  const { scene, input, erased } = eraserScene();
  scene.state.tool = "select";
  input.setEraserEnd(true);
  input.setEraserEnd(true);
  input.down({ x: 50, y: 10 }, 0, NO_MODIFIERS, "pen");
  assert(input.cancel());
  input.setEraserEnd(false);
  assertEquals(erased, []);
  assertFalse(input.busy);
});

/**
 * Two cards for a finger (#233): a host with a timer the test runs out (`ripen`) and a record of
 * the pointer kinds the host was told of.
 */
function touchScene(): {
  scene: FakeScene;
  input: SceneInput;
  ripen: () => void;
  kinds: PointerKind[];
} {
  const scene = twoCards();
  const waiting: { run: () => void; stopped: boolean }[] = [];
  const kinds: PointerKind[] = [];
  const input = inputWith(scene, {
    after: (_ms, run) => {
      const entry = { run, stopped: false };
      waiting.push(entry);
      return () => {
        entry.stopped = true;
      };
    },
    pointerKind: (kind) => kinds.push(kind),
  });
  const ripen = () => {
    for (const entry of waiting.splice(0)) if (!entry.stopped) entry.run();
  };
  return { scene, input, ripen, kinds };
}

/**
 * A finger pressed at `from`, slid to `to` and lifted.
 */
function swipe(input: SceneInput, from: Point, to: Point): void {
  input.down(from, 0, NO_MODIFIERS, "touch");
  input.move(to, NO_MODIFIERS);
  input.up(to, NO_MODIFIERS, 0);
}

Deno.test("touch: the kind of pointer is read from pointerType, a mouse for anything else", () => {
  assertEquals(pointerKindOf("touch"), "touch");
  assertEquals(pointerKindOf("pen"), "pen");
  for (const other of ["mouse", "", "Touch", "__proto__", undefined, null, 1, {}]) {
    assertEquals(pointerKindOf(other), "mouse", String(other));
  }
});

Deno.test("touch: a finger's drag on the empty board pans and keeps the selection", () => {
  const { scene, input, kinds } = touchScene();
  scene.state.selection = ["a"];
  swipe(input, { x: 500, y: 300 }, { x: 450, y: 260 });
  assertEquals(scene.state.camera, { x: 50, y: 40, zoom: 1 });
  assertEquals(scene.state.selection, ["a"]);
  assertEquals(scene.gestures, ["pan", null]);
  assertEquals(scene.log, []);
  assertEquals(kinds, ["touch"]);
});

Deno.test("touch: a finger's drag on a card moves it, as a mouse's does", () => {
  const { scene, input } = touchScene();
  swipe(input, { x: 50, y: 50 }, { x: 80, y: 90 });
  assertEquals(commits(scene), ["move a@30,40"]);
  assertEquals(scene.state.selection, ["a"]);
  assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 });
});

Deno.test("touch: a finger resting within its slop is still a tap, not a drag", () => {
  const { scene, input } = touchScene();
  const wobble = TOUCH_DRAG_THRESHOLD - 1;
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS, "touch");
  input.move({ x: 50 + wobble, y: 50 }, NO_MODIFIERS);
  input.up({ x: 50 + wobble, y: 50 }, NO_MODIFIERS, 0);
  assertEquals(scene.log, ["select a"]);
  assert(TOUCH_DRAG_THRESHOLD > DRAG_THRESHOLD);
});

Deno.test("touch: a long press without travel opens the menu at the finger on release", () => {
  const cases = [[{ x: 50, y: 50 }, "menu a"], [{ x: 500, y: 300 }, "menu board"]] as const;
  for (const [at, expected] of cases) {
    const { scene, input, ripen } = touchScene();
    input.down(at, 0, NO_MODIFIERS, "touch");
    ripen();
    // Nothing opens while the finger is down, so a drag can still draw a marquee.
    assertEquals(scene.log, []);
    input.up(at, NO_MODIFIERS, 0);
    assertEquals(scene.log, [expected]);
    assertFalse(input.busy);
  }
});

Deno.test("touch: a long press on a selected card opens its menu, and a drag after it moves", () => {
  const menu = touchScene();
  menu.scene.state.selection = ["a"];
  menu.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS, "touch");
  menu.ripen();
  menu.input.up({ x: 50, y: 50 }, NO_MODIFIERS, 0);
  assertEquals(menu.scene.log, ["menu a"]);
  // The edit a click on the selected card would open does not open.
  assertEquals(menu.scene.edits, []);
  const moved = touchScene();
  moved.scene.state.selection = ["a"];
  moved.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS, "touch");
  moved.ripen();
  moved.input.move({ x: 80, y: 50 }, NO_MODIFIERS);
  moved.input.up({ x: 80, y: 50 }, NO_MODIFIERS, 0);
  assertEquals(commits(moved.scene), ["move a@30,0"]);
});

Deno.test("touch: a long press then a drag on the board draws the precise marquee", () => {
  const { scene, input, ripen } = touchScene();
  input.down({ x: 500, y: 300 }, 0, NO_MODIFIERS, "touch");
  ripen();
  input.move({ x: -10, y: -10 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).preciseMarquee, true);
  assertEquals(scene.state.selection, ["a", "b"]);
  input.up({ x: -10, y: -10 }, NO_MODIFIERS, 0);
  assertEquals(scene.log.at(-1), "select a,b");
  assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 });
  assertFalse(scene.log.some((line) => line.startsWith("menu")));
});

Deno.test("touch: a mouse after a finger is a mouse again: no menu by holding, a board marquee", () => {
  const { scene, input, ripen, kinds } = touchScene();
  input.down({ x: 500, y: 300 }, 0, NO_MODIFIERS, "touch");
  input.up({ x: 500, y: 300 }, NO_MODIFIERS, 0);
  // The mouse moves again: the board takes it back to a mouse's reach.
  input.move({ x: 600, y: 300 }, NO_MODIFIERS, "mouse");
  input.down({ x: 500, y: 300 }, 0, NO_MODIFIERS, "mouse");
  ripen();
  input.up({ x: 500, y: 300 }, NO_MODIFIERS, 0);
  assertFalse(scene.log.some((line) => line.startsWith("menu")));
  drag(input, { x: 500, y: 300 }, { x: -10, y: -10 });
  assertEquals(scene.state.selection, ["a", "b"]);
  assertEquals(kinds, ["touch", "mouse"]);
});

Deno.test("touch: a pen draws a marquee and opens no menu by holding, as a mouse does", () => {
  const { scene, input, ripen } = touchScene();
  input.down({ x: 500, y: 300 }, 0, NO_MODIFIERS, "pen");
  ripen();
  input.up({ x: 500, y: 300 }, NO_MODIFIERS, 0);
  assertFalse(scene.log.some((line) => line.startsWith("menu")));
  input.down({ x: 500, y: 300 }, 0, NO_MODIFIERS, "pen");
  input.move({ x: -10, y: -10 }, NO_MODIFIERS);
  input.up({ x: -10, y: -10 }, NO_MODIFIERS, 0);
  assertEquals(scene.state.selection, ["a", "b"]);
  // A pen's barrel button presses as the right button: the browser's menu event opens the menu.
  input.down({ x: 50, y: 50 }, 2, NO_MODIFIERS, "pen");
  input.up({ x: 50, y: 50 }, NO_MODIFIERS, 2);
  input.contextMenu({ x: 50, y: 50 });
  assertEquals(scene.log.at(-1), "menu a");
});

Deno.test("touch: two fingers pan by their midpoint and zoom by their spread about it", () => {
  const { scene, input } = touchScene();
  input.pinch({ x: 100, y: 100 }, { x: 200, y: 100 });
  assertEquals(scene.gestures, ["pan"]);
  // The midpoint moves 50 to the right: the view pans with it.
  input.pinch({ x: 150, y: 100 }, { x: 250, y: 100 });
  assertEquals(scene.state.camera, { x: -50, y: 0, zoom: 1 });
  // The fingers spread to twice as far apart about 200,100: the board point there stays put.
  const before = { x: -50 + 200, y: 100 };
  input.pinch({ x: 100, y: 100 }, { x: 300, y: 100 });
  const camera = scene.state.camera;
  assertAlmostEquals(camera.zoom, 2);
  assertAlmostEquals(camera.x + 200 / camera.zoom, before.x);
  assertAlmostEquals(camera.y + 100 / camera.zoom, before.y);
  input.endPinch();
  assertEquals(scene.gestures, ["pan", null]);
  assertFalse(input.busy);
  assertEquals(scene.log, []);
});

Deno.test("touch: a second finger ends a drag, a marquee or a resize with nothing committed", () => {
  const starts: readonly {
    name: "move" | "resize";
    at: Point;
    to: Point;
    selection: string[];
  }[] = [
    { name: "move", at: { x: 50, y: 50 }, to: { x: 90, y: 90 }, selection: [] },
    { name: "resize", at: { x: 100, y: 100 }, to: { x: 150, y: 150 }, selection: ["a"] },
  ];
  for (const { name, at, to, selection } of starts) {
    const { scene, input } = touchScene();
    scene.state.selection = selection;
    input.down(at, 0, NO_MODIFIERS, "touch");
    input.move(to, NO_MODIFIERS);
    assertEquals(scene.gestures, [name], name);
    input.pinch(to, { x: 400, y: 400 });
    assertEquals(scene.gestures, [name, null, "pan"], name);
    assertEquals(lastPreview(scene), null, name);
    input.endPinch();
    // The finger left down comes up: it clicks nothing and commits nothing.
    input.up(to, NO_MODIFIERS, 0);
    assertEquals(commits(scene).filter((line) => !line.startsWith("select")), [], name);
    assertEquals(scene.blocks.get("a"), block("note", 0, 0, 100, 100), name);
  }
  // A long press's marquee gives back the selection it replaced.
  const { scene, input, ripen } = touchScene();
  scene.state.selection = ["b"];
  input.down({ x: 500, y: 300 }, 0, NO_MODIFIERS, "touch");
  ripen();
  input.move({ x: -10, y: -10 }, NO_MODIFIERS);
  input.pinch({ x: -10, y: -10 }, { x: 300, y: 300 });
  assertEquals(scene.state.selection, ["b"]);
});

Deno.test("touch: a pinch ignores the one-finger moves and broken points", () => {
  const { scene, input } = touchScene();
  input.pinch({ x: 100, y: 100 }, { x: 200, y: 100 });
  input.move({ x: 700, y: 500 }, NO_MODIFIERS);
  input.pinch({ x: Number.NaN, y: 0 }, { x: 200, y: 100 });
  input.pinch({ x: 100, y: Number.POSITIVE_INFINITY }, { x: 200, y: 100 });
  assertEquals(scene.state.camera, { x: 0, y: 0, zoom: 1 });
  assertEquals(scene.nonFinite, []);
  // A press while two fingers pinch starts nothing.
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS, "touch");
  assertEquals(scene.log, []);
  // endPinch with no pinch, twice, changes nothing more.
  input.endPinch();
  input.endPinch();
  assertEquals(scene.gestures, ["pan", null]);
});

Deno.test("touch: fingers on one spot pan without zooming, then zoom once apart", () => {
  const { scene, input } = touchScene();
  input.pinch({ x: 100, y: 100 }, { x: 100, y: 100 });
  input.pinch({ x: 110, y: 100 }, { x: 110, y: 100 });
  assertEquals(scene.state.camera, { x: -10, y: 0, zoom: 1 });
  // Apart: the spread is measured from here, so no jump in zoom.
  input.pinch({ x: 60, y: 100 }, { x: 160, y: 100 });
  assertEquals(scene.state.camera.zoom, 1);
  input.pinch({ x: 10, y: 100 }, { x: 210, y: 100 });
  assertAlmostEquals(scene.state.camera.zoom, 2);
  assertEquals(scene.nonFinite, []);
  // Spread again and again, the zoom stays within the camera's limits.
  for (let step = 0; step < 50; step++) {
    input.pinch({ x: 0, y: 0 }, { x: 10 + step * 100, y: 0 });
  }
  assert(Number.isFinite(scene.state.camera.zoom) && scene.state.camera.zoom <= 10);
});

Deno.test("touch: a finger's drag from a line pans; a mouse's moves nothing", () => {
  const { scene, input } = touchScene();
  scene.state.lines.set("line", [{ x: 400, y: 300 }, { x: 600, y: 300 }]);
  swipe(input, { x: 500, y: 300 }, { x: 500, y: 250 });
  assertEquals(scene.state.camera, { x: 0, y: 50, zoom: 1 });
  drag(input, { x: 500, y: 250 }, { x: 500, y: 200 });
  assertEquals(scene.state.camera, { x: 0, y: 50, zoom: 1 });
});

/**
 * Two cards on a read-only board (#237), with a count of the writes the gestures refused.
 */
function readOnlyScene(): { scene: FakeScene; input: SceneInput; refused: () => number } {
  const scene = twoCards();
  let refused = 0;
  const input = inputWith(scene, { readOnly: () => true, refusedWrite: () => refused++ });
  return { scene, input, refused: () => refused };
}

Deno.test("read-only: a drag on a card moves nothing, keeps the selection and says why", () => {
  const { scene, input, refused } = readOnlyScene();
  scene.state.selection = ["a"];
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 90 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "not-allowed");
  input.up({ x: 90, y: 90 }, NO_MODIFIERS);
  assertEquals(commits(scene), []);
  assertEquals(scene.state.selection, ["a"]);
  assertEquals(refused(), 1);
});

Deno.test("read-only: clicking, the marquee and panning still work", () => {
  const { scene, input, refused } = readOnlyScene();
  click(input, { x: 50, y: 50 });
  assertEquals(scene.state.selection, ["a"]);
  // A click on the card selected alone selects it again; it opens no editor.
  click(input, { x: 50, y: 50 });
  assertEquals(scene.edits, []);
  drag(input, { x: 500, y: 300 }, { x: -10, y: -10 });
  assertEquals(scene.state.selection, ["a", "b"]);
  input.down({ x: 500, y: 300 }, 1, NO_MODIFIERS);
  input.move({ x: 450, y: 300 }, NO_MODIFIERS);
  input.up({ x: 450, y: 300 }, NO_MODIFIERS, 1);
  assertEquals(scene.state.camera, { x: 50, y: 0, zoom: 1 });
  assertEquals(refused(), 0);
});

Deno.test("read-only: no handle resizes, and the add and line tools add nothing", () => {
  const { scene, input, refused } = readOnlyScene();
  scene.state.selection = ["a"];
  // The bottom right corner of the selected card offers nothing.
  input.move({ x: 100, y: 100 }, NO_MODIFIERS);
  assertFalse(scene.cursors.at(-1)?.endsWith("-resize") ?? false);
  drag(input, { x: 100, y: 100 }, { x: 150, y: 150 }, COMMAND);
  assertFalse(commits(scene).some((line) => line.startsWith("reshape")));
  for (const tool of ["note", "sticky", "connect", "erase"] as const) {
    scene.state.tool = tool;
    drag(input, { x: 500, y: 300 }, { x: 560, y: 340 });
  }
  assertFalse(scene.log.some((line) => line.startsWith("create") || line.startsWith("connect")));
  assertEquals(refused(), 5);
});

Deno.test("read-only: turning writable again gives the gestures back at once", () => {
  const scene = twoCards();
  let readOnly = true;
  const input = inputWith(scene, { readOnly: () => readOnly });
  drag(input, { x: 50, y: 50 }, { x: 90, y: 90 }, COMMAND);
  assertEquals(commits(scene), []);
  readOnly = false;
  drag(input, { x: 50, y: 50 }, { x: 90, y: 90 }, COMMAND);
  assertEquals(commits(scene).filter((line) => line.startsWith("move")), ["move a@40,40"]);
});

/**
 * A group g around notes a and b, a loose note c, and the scene's answers for groups: what a
 * press on a member selects and what a resize of the group scales (ADR-0126).
 */
function groupScene(): { scene: FakeScene; input: SceneInput } {
  const scene = fakeScene([
    ["g", block("group", 100, 100, 250, 50)],
    ["a", block("note", 100, 100, 50, 50, "g")],
    ["b", block("note", 300, 100, 50, 50, "g")],
    ["c", block("note", 100, 400, 50, 50)],
  ]);
  return { scene, input: inputWith(scene, groupAnswers(scene)) };
}

/**
 * The scene's group answers over a fake scene, as `BoardScene` gives them: what a press on a
 * block takes (stopping inside an entered group), the group the selection has entered, and a
 * group's members.
 */
function groupAnswers(scene: FakeScene) {
  const parentOf = (id: string) => scene.blocks.get(id)?.parent ?? null;
  const gathers = (id: string) => scene.blocks.get(id)?.kind === GROUP.kind;
  const selectable = (id: string, within: string | null = null) => {
    let at = id;
    for (let steps = 0; steps < 40; steps++) {
      const parent = parentOf(at);
      if (parent === null || parent === within || !gathers(parent)) return at;
      at = parent;
    }
    return at;
  };
  const entered = () => {
    const parents = new Set(scene.state.selection.map(parentOf));
    const [parent] = parents;
    return parents.size === 1 && parent !== undefined && parent !== null && gathers(parent)
      ? parent
      : null;
  };
  const membersOf = (id: string) =>
    [...scene.blocks].filter(([, each]) => each.parent === id).map(([member]) => member);
  return { selectable, entered, membersOf };
}

Deno.test("scene input: a click on a member of a group selects the group (#188)", () => {
  const { scene, input } = groupScene();
  click(input, { x: 120, y: 120 });
  assertEquals(scene.state.selection, ["g"]);
  // Shift adds the loose note beside the group, and a click on the other member keeps the group.
  click(input, { x: 120, y: 420 }, SHIFT);
  assertEquals(scene.state.selection, ["g", "c"]);
  click(input, { x: 320, y: 120 });
  assertEquals(scene.state.selection, ["g"]);
});

Deno.test("scene input: Ctrl and a click picks a block inside a group, not the group (#992)", () => {
  const { scene, input } = groupScene();
  click(input, { x: 120, y: 120 }, COMMAND);
  assertEquals(scene.state.selection, ["a"]);
  // Ctrl adds the other member, and takes it out again.
  click(input, { x: 320, y: 120 }, COMMAND);
  assertEquals(scene.state.selection, ["a", "b"]);
  click(input, { x: 320, y: 120 }, COMMAND);
  assertEquals(scene.state.selection, ["a"]);
  // A block in no group toggles as before.
  click(input, { x: 120, y: 420 }, COMMAND);
  assertEquals(scene.state.selection, ["a", "c"]);
  click(input, { x: 120, y: 420 }, COMMAND);
  assertEquals(scene.state.selection, ["a"]);
  // A member selected enters its group, as a double click does; from the empty board a click on
  // a member takes the group again, and Ctrl on a member trades the group for the member.
  click(input, { x: 700, y: 700 });
  click(input, { x: 120, y: 120 });
  assertEquals(scene.state.selection, ["g"]);
  click(input, { x: 320, y: 120 }, COMMAND);
  assertEquals(scene.state.selection, ["b"]);
  // Shift keeps to the group; nothing is ungrouped.
  click(input, { x: 120, y: 420 });
  click(input, { x: 120, y: 120 }, SHIFT);
  assertEquals(scene.state.selection, ["c", "g"]);
  assertEquals(commits(scene), []);
});

Deno.test("scene input: with Ctrl held the block under the pointer is outlined, not its group", () => {
  const { scene, input } = groupScene();
  input.move({ x: 120, y: 120 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "g");
  input.move({ x: 121, y: 120 }, COMMAND);
  assertEquals(lastDecorations(scene).hover, "a");
  // Letting go of Ctrl without moving outlines the group again.
  input.setModifiers(NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "g");
  // Ctrl with Shift keeps to the group.
  input.move({ x: 122, y: 120 }, { ...COMMAND, shift: true });
  assertEquals(lastDecorations(scene).hover, "g");
});

Deno.test("scene input: a marquee touching a member takes its group once (#188)", () => {
  const { scene, input } = groupScene();
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 130, y: 130 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["g"]);
  input.move({ x: 400, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["g", "c"]);
  input.up({ x: 400, y: 500 }, NO_MODIFIERS);
});

Deno.test("scene input: dragging a group moves it and every member by the same step (#188)", () => {
  const { scene, input } = groupScene();
  drag(input, { x: 120, y: 120 }, { x: 170, y: 220 });
  assertEquals(scene.state.selection, ["g"]);
  assertEquals(commits(scene), ["move g@150,200 a@150,200 b@350,200"]);
});

Deno.test("scene input: resizing a group scales its members, never the group's box (#188)", () => {
  const { scene, input } = groupScene();
  click(input, { x: 120, y: 120 });
  // The group's box is 100 to 350 by 100 to 150; its south east corner doubles it.
  drag(input, { x: 350, y: 150 }, { x: 600, y: 200 });
  assertEquals(commits(scene), ["reshape a 100,100 100x100 b 500,100 100x100"]);
});

Deno.test("scene input: without the scene's group answers a member is selected alone", () => {
  const { scene } = groupScene();
  click(scene.input, { x: 120, y: 120 });
  assertEquals(scene.state.selection, ["a"]);
});

Deno.test("scene input: a double click on a member enters its group and selects the member (#189)", () => {
  const { scene, input } = groupScene();
  doubleClick(input, { x: 120, y: 120 });
  assertEquals([scene.state.selection, scene.edits.length], [["a"], 0]);
  // Inside the entered group a click takes the other member, and Shift adds members.
  click(input, { x: 320, y: 120 });
  assertEquals(scene.state.selection, ["b"]);
  click(input, { x: 120, y: 120 }, SHIFT);
  assertEquals(scene.state.selection, ["b", "a"]);
  // A click outside the group leaves it: the loose note, then a member again takes the group.
  click(input, { x: 120, y: 420 });
  assertEquals(scene.state.selection, ["c"]);
  click(input, { x: 120, y: 120 });
  assertEquals(scene.state.selection, ["g"]);
});

Deno.test("scene input: a second double click on the entered member edits it (#189)", () => {
  const { scene, input } = groupScene();
  doubleClick(input, { x: 120, y: 120 });
  doubleClick(input, { x: 130, y: 130 });
  assertEquals(scene.state.selection, ["a"]);
  // A note also edits on a click once selected, so every edit is of the member alone.
  const edits = new Set(scene.log.filter((line: string) => line.startsWith("edit")));
  assertEquals([...edits], ["edit a"]);
});

Deno.test("scene input: dragging an entered member moves it alone (#189)", () => {
  const { scene, input } = groupScene();
  doubleClick(input, { x: 320, y: 120 });
  drag(input, { x: 320, y: 120 }, { x: 320, y: 320 });
  assertEquals(scene.state.selection, ["b"]);
  assertEquals(commits(scene), ["move b@300,300"]);
});

Deno.test("scene input: a marquee inside the entered group takes its members, not the rest (#189)", () => {
  const { scene, input } = groupScene();
  doubleClick(input, { x: 120, y: 120 });
  // From the group's empty middle across one member and down past the loose note, either way.
  input.down({ x: 200, y: 110 }, 0, NO_MODIFIERS);
  input.move({ x: 90, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["a"]);
  input.move({ x: 400, y: 500 }, NO_MODIFIERS);
  input.up({ x: 400, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["b"]);
  // Started outside the group, a marquee takes the whole group again.
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.move({ x: 400, y: 500 }, NO_MODIFIERS);
  input.up({ x: 400, y: 500 }, NO_MODIFIERS);
  assertEquals(scene.state.selection, ["g", "c"]);
});

Deno.test("scene input: three groups deep, three more clicks reach the block (#189, ADR-0417 S2)", () => {
  const scene = fakeScene([
    ["outer", block("group", 0, 0, 300, 100)],
    ["middle", block("group", 0, 0, 200, 100, "outer")],
    ["inner", block("group", 0, 0, 100, 100, "middle")],
    ["deep", block("note", 0, 0, 50, 50, "inner")],
    ["near", block("note", 50, 50, 50, 50, "inner")],
    ["side", block("note", 150, 0, 50, 50, "middle")],
    ["far", block("note", 250, 0, 50, 50, "outer")],
  ]);
  const input = inputWith(scene, groupAnswers(scene));
  click(input, { x: 10, y: 10 });
  assertEquals(scene.state.selection, ["outer"]);
  // Each click on the selected group's member steps one level in, as a double click once did.
  const reached: string[] = [];
  for (let step = 0; step < 3; step++) {
    click(input, { x: 10, y: 10 });
    reached.push(...scene.state.selection);
  }
  assertEquals(reached, ["middle", "inner", "deep"]);
  assertEquals(scene.edits.length, 0);
});

Deno.test("hostile: prototype words as group ids enter nothing (#189)", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const scene = fakeScene([
        [word, block("group", 100, 100, 250, 50)],
        ["a", block("note", 100, 100, 50, 50, word)],
        ["b", block("note", 300, 100, 50, 50, word)],
      ]);
      const input = inputWith(scene, groupAnswers(scene));
      doubleClick(input, { x: 120, y: 120 });
      assertEquals(scene.state.selection, ["a"], word);
      doubleClick(input, { x: 2000, y: 2000 });
    }
  });
});

/**
 * Three notes with the lasso picked, whose host takes what a loop holds by the notes' boxes, and a
 * line between the first two (#169). It records each loop the host was asked about.
 */
function lassoScene(): {
  readonly scene: FakeScene;
  readonly input: SceneInput;
  loops: LassoLoop[];
} {
  const scene = fakeScene([
    ["a", block("note", 20, 20, 80, 80)],
    ["b", block("note", 150, 20, 80, 80)],
    ["c", block("note", 400, 20, 80, 80)],
  ]);
  scene.state.tool = "lasso";
  scene.state.lines.set("ab", [{ x: 100, y: 60 }, { x: 150, y: 60 }]);
  const loops: LassoLoop[] = [];
  const lassoTaken = (loop: LassoLoop): LassoTaken => {
    loops.push(loop);
    const blocks = [...scene.blocks].flatMap(([id, found]) =>
      loop.holds(found) && !scene.state.lockedInPlace.has(id) ? [id] : []
    );
    const connectors = [...scene.state.lines].flatMap(([id, ends]) =>
      loop.holdsLine(ends) ? [id] : []
    );
    return { blocks, connectors };
  };
  return { scene, input: inputWith(scene, { lassoTaken }), loops };
}

/**
 * Draws a loop with the lasso through `points`, released at the last, with `modifiers` held.
 */
function lassoThrough(
  input: SceneInput,
  points: readonly Point[],
  modifiers: Modifiers = NO_MODIFIERS,
): void {
  const [first, ...rest] = points;
  if (first === undefined) return;
  input.down(first, 0, modifiers);
  for (const point of rest) input.move(point, modifiers);
  input.up(points.at(-1) ?? first, modifiers);
}

/**
 * A loop around the first two notes, clear of the third.
 */
const AROUND_TWO: readonly Point[] = [
  { x: 0, y: 0 },
  { x: 300, y: 0 },
  { x: 300, y: 300 },
  { x: 0, y: 300 },
];

Deno.test("scene input: a lasso around two of three notes selects exactly those two (#169)", () => {
  const { scene, input } = lassoScene();
  lassoThrough(input, AROUND_TWO);
  assertEquals(scene.state.selection, ["a", "b"]);
  assertEquals(scene.state.connectors, ["ab"], "the line between them is held too");
  assertEquals(scene.state.tool, "lasso", "the lasso stays for the next loop");
  assertFalse(lockableTool("lasso"));
  // The loop is drawn while it grows, and cleared on release.
  const drawn = scene.decorations.filter((decorations) => decorations.lasso !== undefined);
  assertEquals(drawn.at(-1)?.lasso?.length, 4);
  assertEquals(lastDecorations(scene).lasso, undefined);
});

Deno.test("scene input: a lasso that crosses a note's corner leaves it out (#169)", () => {
  const { scene, input } = lassoScene();
  lassoThrough(input, [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);
  assertEquals(scene.state.selection, ["a"], "the loop runs through b");
  assertEquals(scene.state.connectors, ["ab"], "the line between them is still inside");
});

Deno.test("scene input: Shift adds what the lasso holds, Alt takes it away (#169)", () => {
  const { scene, input } = lassoScene();
  scene.state.selection = ["c"];
  lassoThrough(input, AROUND_TWO, SHIFT);
  assertEquals(scene.state.selection, ["c", "a", "b"]);
  lassoThrough(
    input,
    [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 120 }, { x: 0, y: 120 }],
    ALT,
  );
  assertEquals(scene.state.selection, ["c", "b"]);
  // Without either, the loop's take is the selection.
  lassoThrough(input, [{ x: 380, y: 0 }, { x: 500, y: 0 }, { x: 500, y: 120 }, { x: 380, y: 120 }]);
  assertEquals(scene.state.selection, ["c"]);
});

Deno.test("scene input: a click or a straight stroke with the lasso changes nothing (#169)", () => {
  const { scene, input, loops } = lassoScene();
  scene.state.selection = ["c"];
  click(input, { x: 50, y: 50 });
  lassoThrough(input, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }]);
  assertEquals(scene.state.selection, ["c"]);
  assertEquals(loops, [], "a loop with no area is never asked about");
});

Deno.test("scene input: the lasso skips points closer than its step and stops at the most (#169)", () => {
  const { scene, input } = lassoScene();
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  input.move({ x: LASSO_STEP / 2, y: 0 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).lasso?.length, 1, "half a step adds nothing");
  input.move({ x: LASSO_STEP, y: 0 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).lasso?.length, 2);
  for (let at = 0; at < MAX_LASSO_POINTS + 50; at++) {
    input.move({ x: LASSO_STEP * (at + 2), y: at % 2 === 0 ? 0 : 50 }, NO_MODIFIERS);
  }
  assertEquals(lastDecorations(scene).lasso?.length, MAX_LASSO_POINTS);
  input.up({ x: 0, y: 0 }, NO_MODIFIERS);
});

Deno.test("hostile: Escape mid-loop and broken points change no selection (#169)", () => {
  const { scene, input } = lassoScene();
  scene.state.selection = ["c"];
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  input.move({ x: 300, y: 0 }, NO_MODIFIERS);
  assert(input.cancel());
  assertEquals(scene.state.selection, ["c"]);
  assertEquals(lastDecorations(scene).lasso, undefined);
  // A point that is not finite never joins the loop.
  input.down({ x: 0, y: 0 }, 0, NO_MODIFIERS);
  for (const value of NUMERIC_EDGES) input.move({ x: value, y: value }, NO_MODIFIERS);
  const points = lastDecorations(scene).lasso ?? [];
  assert(points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
  input.up({ x: Number.NaN, y: 0 }, NO_MODIFIERS);
  // A locked note inside the loop is never taken.
  scene.state.lockedInPlace.add("a");
  lassoThrough(input, AROUND_TWO);
  assertEquals(scene.state.selection, ["b"]);
});

Deno.test("scene input: a lasso works on a read-only board, since it only selects (#169)", () => {
  const { scene } = lassoScene();
  const input = inputWith(scene, {
    readOnly: () => true,
    lassoTaken: () => ({ blocks: ["a"], connectors: [] }),
  });
  lassoThrough(input, AROUND_TWO);
  assertEquals(scene.state.selection, ["a"]);
});

Deno.test("lasso changed: replace, add and remove, each id once", async () => {
  assertEquals(lassoChanged(["x"], ["a", "a", "b"], false, false), ["a", "b"]);
  assertEquals(lassoChanged(["x", "a"], ["a", "b"], true, false), ["x", "a", "b"]);
  assertEquals(lassoChanged(["x", "a"], ["a", "b"], false, true), ["x"]);
  assertEquals(lassoChanged(["x"], ["a"], true, true), ["x"], "Alt wins over Shift");
  assertEquals(lassoChanged([], [], false, false), []);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(lassoChanged([word], [word], true, false), [word]);
      assertEquals(lassoChanged([word], [word], false, true), []);
    }
  });
});

/**
 * A fake scene over a collapsed note "n" at the origin, whose header chevron answers presses from
 * 4 to 36 across and 12 to 44 down (#777), with each toggle the press asked for.
 */
function chevronScene(tool: Tool) {
  const scene = fakeScene([["n", block("note", 0, 0, 320, 56)]]);
  scene.state.tool = tool;
  const toggles: string[] = [];
  const input = new SceneInput({
    ...scene.host,
    collapseToggleAt: (screen) =>
      screen.x >= 4 && screen.x <= 36 && screen.y >= 12 && screen.y <= 44
        ? { id: "n", collapsed: true }
        : undefined,
    toggleCollapsed: (id, collapsed) => void toggles.push(`${id} ${collapsed}`),
  });
  return { scene, input, toggles };
}

Deno.test("scene input: a press on a note's chevron toggles it whatever the tool, and starts no gesture (#777)", () => {
  for (const tool of ["select", "note", "sticky", "connect", "lasso", "erase"] as const) {
    const { scene, input, toggles } = chevronScene(tool);
    input.down({ x: 20, y: 28 }, 0, NO_MODIFIERS);
    // A slip of the pointer after the press neither drags nor draws.
    input.move({ x: 200, y: 200 }, NO_MODIFIERS);
    input.up({ x: 200, y: 200 }, NO_MODIFIERS);
    assertEquals(toggles, ["n true"], tool);
    assertEquals(commits(scene), [], tool);
    assertEquals(scene.log.filter((line) => line.startsWith("create")), [], tool);
    assertEquals(scene.previews.filter((preview) => preview !== null), [], tool);
  }
});

Deno.test("scene input: beside the chevron, or with another button or the hand, a press is a gesture (#777)", () => {
  const beside = chevronScene("select");
  click(beside.input, { x: 60, y: 28 });
  assertEquals([beside.toggles, beside.scene.log], [[], ["select n"]]);
  for (const button of [1, 2]) {
    const pressed = chevronScene("select");
    pressed.input.down({ x: 20, y: 28 }, button, NO_MODIFIERS);
    pressed.input.up({ x: 20, y: 28 }, NO_MODIFIERS);
    assertEquals(pressed.toggles, [], String(button));
  }
  const hand = chevronScene("hand");
  click(hand.input, { x: 20, y: 28 });
  assertEquals(hand.toggles, []);
});

/**
 * A fake scene over an embed "v" at the origin whose play glyph answers presses from 128 to 192
 * across and 58 to 122 down (#182, ADR-0270), with each card the press asked to play.
 */
function glyphScene(tool: Tool) {
  const scene = fakeScene([["v", block("linkCard", 0, 0, 320, 180)]]);
  scene.state.tool = tool;
  const plays: string[] = [];
  const input = new SceneInput({
    ...scene.host,
    playAt: (screen) =>
      screen.x >= 128 && screen.x <= 192 && screen.y >= 58 && screen.y <= 122 ? "v" : undefined,
    play: (id) => void plays.push(id),
  });
  return { scene, input, plays };
}

Deno.test("scene input: a press on an embed's play glyph plays it whatever the tool, and starts no gesture (#182)", () => {
  for (const tool of ["select", "note", "sticky", "connect", "lasso", "erase"] as const) {
    const { scene, input, plays } = glyphScene(tool);
    input.down({ x: 160, y: 90 }, 0, NO_MODIFIERS);
    // A slip of the pointer after the press neither drags nor draws.
    input.move({ x: 300, y: 170 }, NO_MODIFIERS);
    input.up({ x: 300, y: 170 }, NO_MODIFIERS);
    assertEquals(plays, ["v"], tool);
    assertEquals(commits(scene), [], tool);
    assertEquals(scene.log.filter((line) => line.startsWith("create")), [], tool);
    assertEquals(scene.previews.filter((preview) => preview !== null), [], tool);
  }
});

Deno.test("scene input: beside the glyph, with another button or the hand, a press on an embed is a gesture (#182)", () => {
  const beside = glyphScene("select");
  click(beside.input, { x: 20, y: 20 });
  assertEquals([beside.plays, beside.scene.log], [[], ["select v"]]);
  for (const button of [1, 2]) {
    const pressed = glyphScene("select");
    pressed.input.down({ x: 160, y: 90 }, button, NO_MODIFIERS);
    pressed.input.up({ x: 160, y: 90 }, NO_MODIFIERS);
    assertEquals(pressed.plays, [], String(button));
  }
  const hand = glyphScene("hand");
  click(hand.input, { x: 160, y: 90 });
  assertEquals(hand.plays, []);
});

/**
 * Two cards with the comment tool in use, and the comment clicks the host was told of.
 */
function commentScene(): {
  readonly scene: FakeScene;
  readonly input: SceneInput;
  readonly clicks: { readonly point: Point; readonly block?: string | undefined }[];
} {
  const scene = twoCards();
  scene.state.tool = "comment";
  const clicks: { readonly point: Point; readonly block?: string | undefined }[] = [];
  const input = inputWith(scene, {
    comment: (point, target) => void clicks.push({ point, block: target.block }),
  });
  return { scene, input, clicks };
}

Deno.test("scene input: the comment tool reports a click over a card and over the empty board (#208)", () => {
  const { scene, input, clicks } = commentScene();
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  input.up({ x: 50, y: 50 }, NO_MODIFIERS);
  input.down({ x: 150, y: 500 }, 0, NO_MODIFIERS);
  input.up({ x: 150, y: 500 }, NO_MODIFIERS);
  assertEquals(clicks.map((click) => click.block), ["a", undefined]);
  assertEquals(clicks[1]?.point, { x: 150, y: 500 });
  // The tool stays, nothing is selected or moved, and it cannot be locked.
  assertEquals(scene.state.tool, "comment");
  assertEquals(scene.state.selection, []);
  assertEquals(commits(scene), []);
  assertFalse(lockableTool("comment"));
  input.refresh();
  assertEquals(scene.cursors.at(-1), COMMENT_CURSOR);
});

Deno.test("scene input: hostile: dragging with the comment tool moves no card, and a host without comments ignores it (#208)", () => {
  const { scene, input, clicks } = commentScene();
  drag(input, { x: 50, y: 50 }, { x: 80, y: 90 });
  assertEquals(commits(scene), []);
  assertEquals(clicks.length >= 1, true);
  const bare = twoCards();
  bare.state.tool = "comment";
  drag(bare.input, { x: 50, y: 50 }, { x: 80, y: 90 });
  assertEquals(commits(bare), []);
  // A point that is not a number is ignored as every tool's is.
  input.down({ x: Number.NaN, y: 0 }, 0, NO_MODIFIERS);
  input.up({ x: Number.NaN, y: 0 }, NO_MODIFIERS);
  assert(clicks.every((click) => Number.isFinite(click.point.x)));
});

/**
 * A scene with the line from the first block's right side to the second's left side selected and
 * a bend handle at each of its points: its middle (a stretch) and, once it has waypoints, each waypoint (#102).
 */
function bendScene(waypoints: readonly { x: number; y: number }[] = []): FakeScene {
  // The anchors run from the line's start through each waypoint to its end; a handle sits on each
  // waypoint and at the middle of each stretch between two anchors.
  const scene = reconnectScene();
  const start = { x: 220, y: 100 };
  const end = { x: 400, y: 100 };
  scene.state.bendAt = (point) => {
    const anchors = [start, ...waypoints, end];
    for (const [index, at] of waypoints.entries()) {
      if (Math.hypot(at.x - point.x, at.y - point.y) <= 6) {
        return {
          connector: "line",
          handle: { kind: "waypoint", index, at },
          waypoints,
          start,
          end,
        };
      }
    }
    for (let index = 0; index + 1 < anchors.length; index++) {
      const before = anchors[index] ?? start;
      const after = anchors[index + 1] ?? end;
      const at = { x: (before.x + after.x) / 2, y: (before.y + after.y) / 2 };
      if (Math.hypot(at.x - point.x, at.y - point.y) <= 6) {
        return { connector: "line", handle: { kind: "stretch", index, at }, waypoints, start, end };
      }
    }
    return undefined;
  };
  return scene;
}

/**
 * The bends the scene asked for.
 */
function bends(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("bend ") && !line.startsWith("bend preview"));
}

Deno.test("input: dragging a stretch's handle adds a waypoint there, one bend edit", () => {
  const scene = bendScene();
  drag(scene.input, { x: 310, y: 100 }, { x: 310, y: 240 });
  assertEquals(bends(scene), ['bend line [{"x":310,"y":240}]']);
  assert(scene.log.some((line) => line === 'bend preview line [{"x":310,"y":240}]'), "previewed");
  assertEquals(scene.gestures, ["connect", null]);
});

Deno.test("input: dragging a segment handle moves the piece along its normal, one bend edit", () => {
  const scene = bendScene();
  const route = [{ x: 220, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 200 }, { x: 400, y: 200 }];
  scene.state.bendAt = (point) =>
    Math.hypot(300 - point.x, 150 - point.y) <= 6
      ? {
        connector: "line",
        handle: { kind: "segment", index: 1, axis: "x", at: { x: 300, y: 150 } },
        waypoints: [],
        start: { x: 220, y: 100 },
        end: { x: 400, y: 200 },
        route,
      }
      : undefined;
  drag(scene.input, { x: 300, y: 150 }, { x: 340, y: 190 });
  assertEquals(bends(scene), ['bend line [{"x":340,"y":100},{"x":340,"y":200}]']);
  assertEquals(scene.gestures, ["connect", null]);
  // A drag along the piece alone moves nothing and makes no edit.
  const along = bendScene();
  along.state.bendAt = scene.state.bendAt;
  drag(along.input, { x: 300, y: 150 }, { x: 300, y: 190 });
  assertEquals(bends(along), []);
});

Deno.test("input: dragging a waypoint moves it, and the handle wins over the line and the block under it", () => {
  const scene = bendScene([{ x: 300, y: 200 }]);
  drag(scene.input, { x: 301, y: 199 }, { x: 330, y: 260 });
  assertEquals(bends(scene), ['bend line [{"x":330,"y":260}]']);
  // The press did not select anything or move a block.
  assertEquals(scene.previews.filter((preview) => preview !== null), []);
});

Deno.test("input: a drag that does not travel is a click and bends nothing", () => {
  const scene = bendScene();
  drag(scene.input, { x: 310, y: 100 }, { x: 311, y: 101 });
  assertEquals(bends(scene), []);
  assertEquals(scene.gestures, [], "a click on a handle is no gesture the app hears of");
});

Deno.test("input: a waypoint dropped on the line's start, its end or a neighbor is merged away", () => {
  const onStart = bendScene([{ x: 300, y: 200 }]);
  drag(onStart.input, { x: 300, y: 200 }, { x: 224, y: 104 });
  assertEquals(bends(onStart), ["bend line []"]);
  const onEnd = bendScene([{ x: 300, y: 200 }]);
  drag(onEnd.input, { x: 300, y: 200 }, { x: 398, y: 98 });
  assertEquals(bends(onEnd), ["bend line []"]);
  const beside = bendScene([{ x: 300, y: 200 }, { x: 350, y: 260 }]);
  drag(beside.input, { x: 300, y: 200 }, { x: 345, y: 255 });
  assertEquals(bends(beside), ['bend line [{"x":350,"y":260}]']);
  // 14 pixels off an end is a waypoint of its own.
  const apart = bendScene([{ x: 300, y: 200 }]);
  drag(apart.input, { x: 300, y: 200 }, { x: 230, y: 110 });
  assertEquals(bends(apart), ['bend line [{"x":230,"y":110}]']);
});

Deno.test("input: a dragged waypoint snaps level or upright with a neighbor within 6 pixels", () => {
  const scene = bendScene([{ x: 300, y: 200 }]);
  drag(scene.input, { x: 300, y: 200 }, { x: 222, y: 296 });
  // Upright with the start at x 220 would be 2 away; level with the end at y 100 is far.
  assertEquals(bends(scene), ['bend line [{"x":220,"y":296}]']);
  const level = bendScene([{ x: 300, y: 200 }]);
  drag(level.input, { x: 300, y: 200 }, { x: 330, y: 96 });
  assertEquals(bends(level), ['bend line [{"x":330,"y":100}]']);
});

Deno.test("input: Escape mid-drag puts the line back and commits nothing", () => {
  const scene = bendScene();
  scene.input.down({ x: 310, y: 100 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 310, y: 240 }, NO_MODIFIERS);
  assert(scene.input.cancel());
  scene.input.up({ x: 310, y: 240 }, NO_MODIFIERS);
  assertEquals(bends(scene), []);
  assertEquals(scene.log.at(-1), "bend preview off");
});

Deno.test("input: two quick presses on a waypoint remove it; presses on two waypoints, or on a stretch, do not", () => {
  const scene = bendScene([{ x: 300, y: 200 }, { x: 350, y: 260 }]);
  click(scene.input, { x: 300, y: 200 });
  assertEquals(bends(scene), [], "one click bends nothing");
  scene.input.down({ x: 300, y: 200 }, 0, NO_MODIFIERS);
  scene.input.up({ x: 300, y: 200 }, NO_MODIFIERS);
  assertEquals(bends(scene), ['bend line [{"x":350,"y":260}]']);
  // The second waypoint after the first press on another one is a first press again.
  const other = bendScene([{ x: 300, y: 200 }, { x: 350, y: 260 }]);
  click(other.input, { x: 300, y: 200 });
  click(other.input, { x: 350, y: 260 });
  assertEquals(bends(other), []);
  // A stretch's handle pressed twice is no waypoint to remove.
  const stretch = bendScene();
  click(stretch.input, { x: 310, y: 100 });
  click(stretch.input, { x: 310, y: 100 });
  assertEquals(bends(stretch), []);
});

Deno.test("input: a bend handle is grabbed with the select tool only", () => {
  const scene = bendScene();
  scene.state.tool = "hand";
  drag(scene.input, { x: 310, y: 100 }, { x: 310, y: 240 });
  assertEquals(bends(scene), []);
});

Deno.test("hostile: bends at points that are no numbers or far off the board commit only finite waypoints", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of NUMERIC_EDGES) {
      if (typeof value !== "number") continue;
      const scene = bendScene();
      scene.input.down({ x: 310, y: 100 }, 0, NO_MODIFIERS);
      scene.input.move({ x: value, y: 240 }, NO_MODIFIERS);
      scene.input.up({ x: value, y: 240 }, NO_MODIFIERS);
      assertEquals(scene.nonFinite, [], `${value}`);
      for (const line of bends(scene)) assert(!/null|NaN|Infinity/.test(line), `${value}: ${line}`);
    }
  });
});

/**
 * A frame holding a card, with a smaller frame inside it, and a note outside both (#47).
 */
function framedLineScene(): FakeScene {
  const scene = fakeScene([
    ["outer", block("frame", 0, 0, 600, 400)],
    ["inner", block("frame", 100, 100, 300, 200)],
    ["card", block("note", 150, 150, 50, 50)],
    ["far", block("note", 800, 0, 50, 50)],
  ]);
  scene.state.tool = "connect";
  return scene;
}

Deno.test("input: a line from a card ends on a frame's border within 12 pixels, not in its middle (#47)", () => {
  const border = framedLineScene();
  drag(border.input, { x: 810, y: 10 }, { x: 590, y: 300 });
  assertEquals(connected(border).map((line) => line.split(" ")[1]), ["far>outer"]);
  // 12 pixels from the border takes the frame, 13 does not.
  const edge = framedLineScene();
  drag(edge.input, { x: 810, y: 10 }, { x: 588, y: 300 });
  assertEquals(connected(edge).length, 1);
  const inside = framedLineScene();
  drag(inside.input, { x: 810, y: 10 }, { x: 587, y: 300 });
  assertEquals(connected(inside), [], "13 pixels in is the empty middle");
  assertEquals(dropped(inside).length, 1, "so the end is free");
});

Deno.test("input: a frame's name band takes a line, the innermost border wins, a card beats the frame (#47)", () => {
  const band = framedLineScene();
  drag(band.input, { x: 810, y: 10 }, { x: 300, y: -10 });
  assertEquals(connected(band).map((line) => line.split(" ")[1]), ["far>outer"]);
  const nested = framedLineScene();
  drag(nested.input, { x: 810, y: 10 }, { x: 250, y: 105 });
  assertEquals(connected(nested).map((line) => line.split(" ")[1]), ["far>inner"]);
  const card = framedLineScene();
  drag(card.input, { x: 810, y: 10 }, { x: 160, y: 160 });
  assertEquals(connected(card).map((line) => line.split(" ")[1]), ["far>card"]);
});

Deno.test("input: the pointer at the zoom keeps the 12 pixel reach in screen pixels (#47)", () => {
  const scene = framedLineScene();
  scene.state.camera = { ...scene.state.camera, zoom: 0.5 };
  // 20 board units is 10 screen pixels at half zoom: on the border.
  assertEquals(scene.host.connectTarget?.({ x: 580, y: 300 }), "outer");
  assertEquals(scene.host.connectTarget?.({ x: 570, y: 300 }), undefined);
  assertEquals(scene.host.connectTarget?.({ x: Number.NaN, y: 300 }), undefined);
});

/**
 * A board with one line, `line`, from (0, 100) to (400, 100), its label `l1` drawn at its middle as
 * a chip 80 by 20, and the label hooks recording what a drag asks for (#108).
 */
function labelScene(overrides: Partial<InputHost> = {}) {
  // One straight line, and what the drag drew and set.
  const scene = fakeScene();
  scene.state.lines.set("line", [{ x: 0, y: 100 }, { x: 400, y: 100 }]);
  const previews: (number | null)[] = [];
  const moves: number[] = [];
  let share: (point: Point) => number | undefined = (point) => point.x / 400;
  // The label is hit within its chip; its share is along the line, unclamped unless set.
  const input = inputWith(scene, {
    labelAt: (point) =>
      Math.abs(point.x - 200) <= 40 && Math.abs(point.y - 100) <= 10
        ? { connector: "line", label: "l1", position: 0.5 }
        : undefined,
    labelShare: (connector, point) => connector === "line" ? share(point) : undefined,
    previewLabel: (_connector, _label, position) => void previews.push(position),
    moveLabel: (connector, label, position) => {
      scene.log.push(`label ${connector} ${label} ${position}`);
      moves.push(position);
    },
    ...overrides,
  });
  // A test can break the share mid-drag, as a line removed would.
  return {
    scene,
    input,
    previews,
    moves,
    setShare: (next: (point: Point) => number | undefined) => {
      share = next;
    },
  };
}

Deno.test("label drag: a label slides along its line and is set once where it is let go", () => {
  const { scene, input, previews, moves } = labelScene();
  input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  input.move({ x: 260, y: 140 }, NO_MODIFIERS);
  input.move({ x: 300, y: 90 }, NO_MODIFIERS);
  // Drawn at each place it passes, the nearest point of the line however far off it.
  assertEquals(previews, [0.65, 0.75]);
  assertEquals(scene.gestures.at(-1), "move", "the chrome steps aside as for a move");
  assertEquals(scene.cursors.at(-1), "move");
  input.up({ x: 300, y: 90 }, NO_MODIFIERS);
  assertEquals(moves, [0.75], "one change on release");
  assertEquals(scene.gestures.at(-1), null);
  // Nothing else: no selection, no block moved, no marquee.
  assertEquals(scene.log, ["label line l1 0.75"]);
});

Deno.test("label drag: past either end it stops at the end, never off the line", () => {
  for (const [to, end] of [[{ x: -900, y: 400 }, 0], [{ x: 5000, y: -50 }, 1]] as const) {
    const { input, moves, setShare } = labelScene();
    // The scene's share is clamped already; a hostile one past the ends is clamped here too.
    setShare((point) => point.x / 400);
    drag(input, { x: 200, y: 100 }, to);
    assertEquals(moves, [end]);
  }
});

Deno.test("label drag: a label held at its line's end still asks for frames at the viewport edge, so the board scrolls (#3418)", () => {
  const { input, previews, moves } = labelScene();
  input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  input.move({ x: 400, y: 100 }, NO_MODIFIERS);
  assertEquals(previews, [1], "the label reaches its line's end");
  // Away from the edge a label that cannot slide further asks for nothing.
  input.move({ x: 500, y: 100 }, NO_MODIFIERS);
  input.move({ x: 600, y: 100 }, NO_MODIFIERS);
  assertEquals(previews, [1], "no frame asked for while the pointer is clear of the edge");
  // In the edge zone the scene must be asked for a frame, the one the edge scroll runs in.
  input.move({ x: VIEWPORT.width - 2, y: 100 }, NO_MODIFIERS);
  assertEquals(previews, [1, 1], "a frame is asked for at the right edge");
  input.move({ x: 400, y: VIEWPORT.height - 2 }, NO_MODIFIERS);
  assertEquals(previews, [1, 1, 1], "and at the bottom edge");
  input.up({ x: VIEWPORT.width - 2, y: 100 }, NO_MODIFIERS);
  assertEquals(moves, [1], "still one change on release");
});

Deno.test("label drag: a viewport that cannot be measured, or a broken share, asks for no frame at the edge (#3418)", () => {
  for (const size of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY]) {
    const { input, previews } = labelScene({ viewport: () => ({ width: size, height: size }) });
    input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
    input.move({ x: 400, y: 100 }, NO_MODIFIERS);
    input.move({ x: 790, y: 100 }, NO_MODIFIERS);
    assertEquals(previews, [1], `a viewport of ${size} has no edge`);
  }
  const { input, previews, setShare } = labelScene();
  input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  setShare(() => Number.NaN);
  input.move({ x: VIEWPORT.width - 2, y: 100 }, NO_MODIFIERS);
  assertEquals(previews, [], "a share that is not a number is ignored at the edge too");
});

Deno.test("label drag: a click on a label selects its line; dropped where it began sends nothing", () => {
  const { scene, input, previews, moves } = labelScene();
  click(input, { x: 210, y: 104 });
  assertEquals(scene.log, ["lines line"], "a click selects the line, as on the line");
  assertEquals([previews, moves], [[], []]);
  // Out and back to where it was: drawn as the board holds it, and no change.
  input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  input.move({ x: 320, y: 100 }, NO_MODIFIERS);
  input.move({ x: 200, y: 100 }, NO_MODIFIERS);
  input.up({ x: 200, y: 100 }, NO_MODIFIERS);
  assertEquals(previews, [0.8, 0.5, null]);
  assertEquals(moves, []);
});

Deno.test("adversarial: Escape mid-drag puts the label back; a line gone keeps its last place", () => {
  const { input, previews, moves, setShare } = labelScene();
  input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  input.move({ x: 100, y: 100 }, NO_MODIFIERS);
  assert(input.cancel(), "Escape ends the drag");
  assertEquals([previews, moves], [[0.25, null], []]);
  input.up({ x: 100, y: 100 }, NO_MODIFIERS);
  assertEquals(moves, [], "the release after Escape sends nothing");
  // The line removed mid-drag, or a broken share: the label stays where it last was.
  input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS);
  input.move({ x: 300, y: 100 }, NO_MODIFIERS);
  for (const broken of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    setShare(() => broken);
    input.move({ x: 50, y: 100 }, NO_MODIFIERS);
  }
  input.up({ x: 50, y: 100 }, NO_MODIFIERS);
  assertEquals(moves, [0.75]);
});

Deno.test("label drag: refused on a read-only board, saying why; a finger slides it too", () => {
  let refused = 0;
  const readOnly = labelScene({ readOnly: () => true, refusedWrite: () => void refused++ });
  drag(readOnly.input, { x: 200, y: 100 }, { x: 320, y: 100 });
  assertEquals([readOnly.previews, readOnly.moves, refused], [[], [], 1]);
  // A finger's drag on a line pans, but on a label it slides the label (#233, #108).
  const touch = labelScene();
  touch.input.down({ x: 200, y: 100 }, 0, NO_MODIFIERS, "touch");
  touch.input.move({ x: 100, y: 100 }, NO_MODIFIERS, "touch");
  touch.input.up({ x: 100, y: 100 }, NO_MODIFIERS);
  assertEquals(touch.moves, [0.25]);
});

Deno.test("label hover: the move cursor and its line marked; on a read-only board a pointer", () => {
  const { scene, input } = labelScene();
  input.move({ x: 200, y: 100 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "move");
  assertEquals(lastDecorations(scene).hoverConnector, "line");
  const readOnly = labelScene({ readOnly: () => true });
  readOnly.input.move({ x: 200, y: 100 }, NO_MODIFIERS);
  assertEquals(readOnly.scene.cursors.at(-1), "pointer");
});

Deno.test("label drag: a label over a selected line's bend handle is taken before the handle", () => {
  // The line selected, its stretch handle at its middle, under the label drawn there.
  const bends: string[] = [];
  const { scene, input, moves } = labelScene({
    bendHandleAt: (point) =>
      Math.hypot(point.x - 200, point.y - 100) <= 6
        ? {
          connector: "line",
          handle: { kind: "stretch", index: 0, at: { x: 200, y: 100 } },
          waypoints: [],
          start: { x: 0, y: 100 },
          end: { x: 400, y: 100 },
        }
        : undefined,
    bend: (connector) => void bends.push(connector),
  });
  scene.state.connectors = ["line"];
  drag(input, { x: 200, y: 100 }, { x: 100, y: 100 });
  assertEquals([moves, bends], [[0.25], []]);
});

Deno.test("double click: on a selected line's stretch handle it adds a label; on a waypoint it removes it", () => {
  // The selected line's stretch handle at (100, 100), a waypoint's at (300, 100), no label there.
  const opened: string[] = [];
  const bends: number[] = [];
  const at = (x: number, kind: "stretch" | "waypoint") => ({
    connector: "line",
    handle: { kind, index: 0, at: { x, y: 100 } },
    waypoints: [{ x: 300, y: 100 }],
    start: { x: 0, y: 100 },
    end: { x: 400, y: 100 },
  });
  const { scene, input } = labelScene({
    bendHandleAt: (point) =>
      Math.hypot(point.x - 100, point.y - 100) <= 6
        ? at(100, "stretch")
        : Math.hypot(point.x - 300, point.y - 100) <= 6
        ? at(300, "waypoint")
        : undefined,
    bend: (_connector, waypoints) => void bends.push(waypoints.length),
    lineAt: (point) => ({ connector: "line", position: point.x / 400 }),
    editLabel: (connector, label, position) =>
      void opened.push(`${connector} ${label} ${position}`),
  });
  scene.state.connectors = ["line"];
  doubleClick(input, { x: 100, y: 100 });
  assertEquals(opened, ["line null 0.25"], "a new label where the line was double-clicked");
  assertEquals(bends, [], "the stretch is not bent");
  doubleClick(input, { x: 300, y: 100 });
  assertEquals([opened.length, bends], [1, [0]], "the waypoint removed, no label opened");
});

/**
 * A scene holding two shapes, a sticky, and a frame with a sticky inside, all selected: their box
 * runs from 0, 0 to 700, 600, its middle at 350, 300.
 */
function turningGroupScene(): FakeScene {
  const scene = fakeScene([
    ["s1", block("shape", 0, 0, 100, 100)],
    ["s2", block("shape", 300, 0, 100, 100)],
    ["n1", block("sticky", 0, 300, 200, 200)],
    ["f1", block("frame", 300, 300, 400, 300)],
    ["n2", block("sticky", 350, 350, 100, 100, "f1")],
  ]);
  scene.state.selection = ["s1", "s2", "n1", "f1", "n2"];
  return scene;
}

/**
 * The rotate handle of the group scene's box, and the point a quarter turn clockwise from it
 * about the box's middle.
 */
const GROUP_BOX = Object.freeze({ x: 0, y: 0, w: 700, h: 600 });
const GROUP_HANDLE = rotateHandlePoint(GROUP_BOX, 0, 1);
const GROUP_QUARTER = turnPoint(GROUP_HANDLE, { x: 350, y: 300 }, 90);

/**
 * The selection turns a scene's log holds, in order.
 */
function groupTurnsOf(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("rotate group "));
}

Deno.test("rotate group: a quarter turn with Shift turns shapes, moves stickies and carries the frame's card", () => {
  const scene = turningGroupScene();
  scene.input.move(GROUP_HANDLE, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), ROTATE_CURSOR);
  scene.input.down(GROUP_HANDLE, 0, SHIFT);
  assertEquals(scene.gestures.at(-1), "rotate");
  scene.input.move(GROUP_QUARTER, SHIFT);
  assertEquals(scene.decorations.at(-1)?.label?.text, "90°");
  // While it goes on, the shapes are shown turned and every block at its new place.
  assertEquals(turnsOf(scene).slice(-2), ["turn s1 90", "turn s2 90"]);
  const preview = lastPreview(scene);
  assertEquals(preview?.get("n2")?.x, 50);
  assertEquals(preview?.get("f1")?.x, 0);
  scene.input.up(GROUP_QUARTER, SHIFT);
  assertEquals(groupTurnsOf(scene), [
    "rotate group moves s1@550,-50 s2@550,250 n1@150,-50 f1@0,300 n2@50,350 turns s1:90 s2:90",
  ]);
  assertEquals(scene.gestures.at(-1), null);
  assertEquals(scene.nonFinite, []);
});

Deno.test("rotate group: Escape, a lost pointer and blur show every block back; no turn commits nothing", () => {
  for (const label of ["Escape", "lost pointer", "blur"]) {
    const scene = turningGroupScene();
    scene.input.down(GROUP_HANDLE, 0, NO_MODIFIERS);
    scene.input.move(GROUP_QUARTER, NO_MODIFIERS);
    assert(scene.input.cancel(), label);
    assertEquals(turnsOf(scene).slice(-2), ["turn s1 back", "turn s2 back"], label);
    assertEquals(lastPreview(scene), null, label);
    assertEquals(groupTurnsOf(scene), [], label);
    assertEquals(scene.gestures.at(-1), null, label);
  }
  // A release where it was pressed, or after a full turn back, turns nothing.
  const still = turningGroupScene();
  still.input.down(GROUP_HANDLE, 0, NO_MODIFIERS);
  still.input.move(GROUP_QUARTER, NO_MODIFIERS);
  still.input.move(GROUP_HANDLE, NO_MODIFIERS);
  still.input.up(GROUP_HANDLE, NO_MODIFIERS);
  assertEquals(groupTurnsOf(still), []);
  assertEquals(turnsOf(still).slice(-2), ["turn s1 back", "turn s2 back"]);
});

Deno.test("rotate group: no handle for one block, only stickies, or a block locked in place", () => {
  const one = turningGroupScene();
  one.state.selection = ["s1"];
  assertEquals(one.host.rotateGroupTarget?.(GROUP_HANDLE), undefined);
  const stickies = turningGroupScene();
  stickies.state.selection = ["n1", "f1"];
  assertEquals(stickies.host.rotateGroupTarget?.(GROUP_HANDLE), undefined);
  const locked = turningGroupScene();
  locked.state.lockedInPlace.add("s2");
  assertEquals(locked.host.rotateGroupTarget?.(GROUP_HANDLE), undefined);
  // A card locked in place inside a selected frame still lets the box turn: it goes with the frame.
  const inside = turningGroupScene();
  inside.state.lockedInPlace.add("n2");
  assertEquals(inside.host.rotateGroupTarget?.(GROUP_HANDLE)?.ids, ["s1", "s2", "n1", "f1"]);
});

Deno.test("rotate group: a block someone else holds, selected or inside a selected frame, turns none", () => {
  for (const held of ["s1", "n1", "n2"]) {
    const scene = turningGroupScene();
    scene.state.locks.set(held, "Agent 1");
    scene.input.down(GROUP_HANDLE, 0, NO_MODIFIERS);
    assertEquals(scene.cursors.at(-1), "not-allowed", held);
    scene.input.move(GROUP_QUARTER, NO_MODIFIERS);
    scene.input.up(GROUP_QUARTER, NO_MODIFIERS);
    assertEquals(groupTurnsOf(scene), [], held);
    assertEquals(turnsOf(scene), [], held);
  }
  // Hovering the handle says so before the press, for a selected block someone holds.
  const hover = turningGroupScene();
  hover.state.locks.set("s2", "Agent 1");
  hover.input.move(GROUP_HANDLE, NO_MODIFIERS);
  assertEquals(hover.cursors.at(-1), "not-allowed");
});

Deno.test("rotate group: a drag through the middle and pointers at no number never jump or commit NaN", () => {
  const scene = turningGroupScene();
  scene.input.down(GROUP_HANDLE, 0, NO_MODIFIERS);
  scene.input.move(GROUP_QUARTER, NO_MODIFIERS);
  const before = turnsOf(scene).at(-1);
  scene.input.move({ x: 350, y: 300 }, NO_MODIFIERS);
  scene.input.move({ x: NaN, y: 300 }, NO_MODIFIERS);
  scene.input.move({ x: Infinity, y: -Infinity }, NO_MODIFIERS);
  assertEquals(turnsOf(scene).at(-1), before);
  scene.input.up({ x: 350, y: 300 }, NO_MODIFIERS);
  const [committed] = groupTurnsOf(scene);
  assert(committed !== undefined && !committed.includes("NaN"), committed);
  assertEquals(scene.nonFinite, []);
});

Deno.test("rotate group: 500 blocks, mixed shapes and stickies, turn as one change", () => {
  const entries = Array.from({ length: 500 }, (_, index): [string, FakeBlock] => [
    `b${index}`,
    block(
      index % 2 === 0 ? "shape" : "sticky",
      (index % 25) * 120,
      Math.floor(index / 25) * 120,
      100,
      100,
    ),
  ]);
  const scene = fakeScene(entries);
  scene.state.selection = entries.map(([id]) => id);
  const box = { x: 0, y: 0, w: 24 * 120 + 100, h: 19 * 120 + 100 };
  const middle = { x: box.w / 2, y: box.h / 2 };
  const handle = rotateHandlePoint(box, 0, 1);
  const started = performance.now();
  scene.input.down(handle, 0, SHIFT);
  scene.input.move(turnPoint(handle, middle, 180), SHIFT);
  scene.input.up(turnPoint(handle, middle, 180), SHIFT);
  const took = performance.now() - started;
  const [committed] = groupTurnsOf(scene);
  assert(committed !== undefined, "one change");
  assertEquals(groupTurnsOf(scene).length, 1);
  // Every shape turns half way round; each block lands mirrored through the middle.
  assertEquals(committed.split(":180").length - 1, 250);
  assert(committed.includes(`b0@${box.w - 100},${box.h - 100}`), committed.slice(0, 80));
  assertFasterThan(took, 500, `500 blocks took ${took} ms`);
});

/**
 * The pill a hover over `pill` finds on block `a`, for the reaction hover tests (#1313).
 */
const HOVERED_PILL: ReactionPill = {
  id: "a",
  emoji: "thumbs-up",
  count: 2,
  mine: false,
  box: { x: 40, y: 40, w: 30, h: 22 },
  by: [],
};

/**
 * Two cards whose host finds a reaction pill inside `HOVERED_PILL.box`, counting how often each
 * of its reaction queries is asked: with `hover` false the host has no `hoverReaction`.
 */
function reactionScene(hover: boolean): {
  readonly scene: FakeScene;
  readonly input: SceneInput;
  readonly asked: { hover: (Point | undefined)[]; at: number };
} {
  const scene = twoCards();
  const asked: { hover: (Point | undefined)[]; at: number } = { hover: [], at: 0 };
  const pillAt = (screen: Point) =>
    containsPoint(HOVERED_PILL.box, screen) ? HOVERED_PILL : undefined;
  const reactionAt = (screen: Point) => {
    asked.at++;
    return pillAt(screen);
  };
  const hoverReaction = (screen: Point | undefined) => {
    asked.hover.push(screen);
    return screen === undefined ? undefined : pillAt(screen);
  };
  const host: InputHost = hover
    ? { ...scene.host, reactionAt, hoverReaction }
    : { ...scene.host, reactionAt };
  return { scene, input: new SceneInput(host), asked };
}

Deno.test("scene input: a hover finds the reaction pills once a move", () => {
  const { scene, input, asked } = reactionScene(true);
  input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  // Over the pill: the hover's own answer gives the pointer cursor, and reactionAt is never asked.
  assertEquals(scene.cursors.at(-1), "pointer");
  input.move({ x: 20, y: 20 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).hover, "a");
  assertEquals(asked.hover, [{ x: 50, y: 50 }, { x: 20, y: 20 }]);
  assertEquals(asked.at, 0);
  // Leaving the board clears the hover, and still asks nothing more.
  input.leave();
  assertEquals(asked.hover.at(-1), undefined);
  assertEquals(asked.at, 0);
  // A press on the pill still asks reactionAt, which the press needs.
  input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  assertEquals(asked.at, 1);
});

Deno.test("scene input: a host with no reaction hover still finds the pill under the pointer", () => {
  const { scene, input, asked } = reactionScene(false);
  input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(scene.cursors.at(-1), "pointer");
  assertEquals(asked.at, 1);
  input.move({ x: 20, y: 20 }, NO_MODIFIERS);
  assertEquals(asked.at, 2);
  assertEquals(lastDecorations(scene).hover, "a");
});

Deno.test("scene input: 10,000 hover moves ask for the pills once each, a hostile one never twice", () => {
  const { scene, input, asked } = reactionScene(true);
  for (let step = 0; step < 10_000; step++) {
    input.move(step % 2 === 0 ? { x: 50, y: 50 } : { x: 20, y: 20 }, NO_MODIFIERS);
  }
  assertEquals([asked.hover.length, asked.at], [10_000, 0]);
  assertEquals(scene.cursors.at(-1), "default");
  // A point that is no number is asked at most once, and nothing breaks.
  input.move({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, NO_MODIFIERS);
  assert(asked.hover.length <= 10_001, String(asked.hover.length));
  assertEquals(asked.at, 0);
});

/**
 * A selection that counts each time it is searched or copied whole (#1316): `includes`,
 * `indexOf` and every walk through its iterator, as `new Set(selection)` and a spread make.
 */
class SearchedSelection extends Array<string> {
  searches = 0;

  /**
   * Whether the selection holds `id`, counted.
   */
  override includes(id: string, from?: number): boolean {
    this.searches++;
    return super.includes(id, from);
  }

  /**
   * Where the selection holds `id`, counted.
   */
  override indexOf(id: string, from?: number): number {
    this.searches++;
    return super.indexOf(id, from);
  }

  /**
   * A walk through the selection, counted.
   */
  override [Symbol.iterator](): ArrayIterator<string> {
    this.searches++;
    return super[Symbol.iterator]();
  }
}

const LARGE_SELECTION = 10_000;

/**
 * A selection of `first` and LARGE_SELECTION less their count of other ids, and the set the host
 * answers from, with the count of searches back at zero.
 */
function largeSelection(first: readonly string[]): {
  readonly list: SearchedSelection;
  readonly set: Set<string>;
} {
  const list = new SearchedSelection();
  for (const id of first) list.push(id);
  for (let at = list.length; at < LARGE_SELECTION; at++) list.push(`selected-${at}`);
  const set = new Set<string>();
  for (let at = 0; at < list.length; at++) set.add(list[at] ?? "");
  list.searches = 0;
  return { list, set };
}

/**
 * An engine over the fake scene that answers whether a block is selected from `set`. The fake's
 * selection handles, rotate targets and dots read its selection list, where the scene reads its
 * own summaries (#1105), so they answer nothing here and every search counted is the engine's.
 */
function selectedFrom(scene: FakeScene, set: ReadonlySet<string>, more: Partial<InputHost> = {}) {
  return inputWith(scene, {
    selected: (id) => set.has(id),
    handle: () => undefined,
    rotateTarget: () => undefined,
    rotateGroupTarget: () => undefined,
    dotAt: () => undefined,
    ...more,
  });
}

Deno.test("scene input: a hover over a frame with 10,000 selected never searches the selection", () => {
  const scene = fakeScene([["empty", block("frame", 100, 100, 300, 200)]]);
  const { list, set } = largeSelection(["elsewhere"]);
  scene.state.selection = list;
  const input = selectedFrom(scene, set);
  // 993 moves over the empty frame, as the hover probe makes.
  for (let step = 0; step < 993; step++) input.move({ x: 150 + step % 200, y: 200 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).inside, "empty");
  assertEquals(list.searches, 0);
  // Selected too, it is outlined no more, and the selection is still not searched.
  set.add("empty");
  input.move({ x: 151, y: 201 }, NO_MODIFIERS);
  input.refresh();
  assertEquals(lastDecorations(scene).hover, null);
  assertEquals(list.searches, 0);
});

Deno.test("scene input: Alt measuring with 10,000 selected never copies the selection", () => {
  const scene = marqueeScene();
  const { list, set } = largeSelection(["a"]);
  scene.state.selection = list;
  let frameQueries = 0;
  const input = selectedFrom(scene, set, {
    frameAt: (point, except) => {
      frameQueries++;
      return scene.host.frameAt(point, except);
    },
  });
  for (let step = 0; step < 500; step++) {
    input.move({ x: 320 + step % 20, y: 120 }, ALT);
    assertEquals(lastDecorations(scene).measure, "b");
  }
  // Over the selection itself there is nothing to measure.
  input.move({ x: 120, y: 120 }, ALT);
  assertEquals(lastDecorations(scene).measure, null);
  // Inside the frame it measures to the frame, and not once the frame is selected.
  input.move({ x: 120, y: 420 }, ALT);
  assertEquals(lastDecorations(scene).measure, "frame");
  set.add("frame");
  input.move({ x: 121, y: 421 }, ALT);
  assertEquals(lastDecorations(scene).measure ?? null, null);
  assert(frameQueries > 0);
  assertEquals(list.searches, 0);
});

Deno.test("scene input: a press with 10,000 selected asks the set, not the selection", () => {
  const scene = marqueeScene();
  const { list, set } = largeSelection(["frame"]);
  scene.state.selection = list;
  const input = selectedFrom(scene, set);
  // A press on the selected frame's empty inside takes the frame, and searches nothing.
  input.down({ x: 120, y: 420 }, 0, NO_MODIFIERS);
  assertEquals(list.searches, 0);
  input.up({ x: 120, y: 420 }, NO_MODIFIERS);
  // A press on an unselected card is no press on the selection.
  const card = largeSelection(["frame"]);
  scene.state.selection = card.list;
  const pressing = selectedFrom(scene, card.set);
  pressing.down({ x: 120, y: 120 }, 0, NO_MODIFIERS);
  assertEquals(card.list.searches, 0);
});

Deno.test("scene input: a selected answer for hostile ids is only an answer", async () => {
  const scene = fakeScene([["empty", block("frame", 100, 100, 300, 200)]]);
  const hostile = [...PROTOTYPE_WORDS, ...TEXT_EDGES, "emptyа"];
  const { list, set } = largeSelection(hostile);
  scene.state.selection = list;
  const input = selectedFrom(scene, set);
  await expectPrototypeUntouched(() => {
    input.move({ x: 250, y: 200 }, NO_MODIFIERS);
    input.move({ x: 251, y: 200 }, ALT);
  });
  // The look-alike is not the frame, so its inside is read as an unselected frame's.
  input.move({ x: 252, y: 200 }, NO_MODIFIERS);
  assertEquals(lastDecorations(scene).inside, "empty");
  assertEquals(list.searches, 0);
});

/**
 * Two stickies, `a` at 0,0 and `b` at 300,0, both selected, for the held arrow nudge (#1398).
 */
function nudgeScene(): FakeScene {
  const scene = fakeScene([["a", block("sticky", 0, 0, 100, 100)], [
    "b",
    block("sticky", 300, 0, 100, 100),
  ]]);
  scene.state.selection = ["a", "b"];
  return scene;
}

/**
 * The held nudges the scene landed, from its log.
 */
function nudges(scene: FakeScene): string[] {
  return scene.log.filter((line) => line.startsWith("nudge"));
}

const BOTH = () => ["a", "b"];

Deno.test("scene input: a held arrow shows its repeats and lands them as one change on release", () => {
  const scene = nudgeScene();
  scene.input.nudge(BOTH, 1, 0, "ArrowRight", false);
  for (let repeat = 0; repeat < 29; repeat++) scene.input.nudge(BOTH, 1, 0, "ArrowRight", true);
  assert(scene.input.nudging);
  assertFalse(scene.input.busy, "the arrows still reach the board while it shows");
  assertEquals(lastPreview(scene)?.get("b"), { x: 330, y: 0, w: 100, h: 100 });
  assertEquals(nudges(scene), [], "nothing sent while the key is down");
  scene.input.releaseKey("ShiftLeft");
  assertEquals(nudges(scene), [], "another key coming up lands nothing");
  scene.input.releaseKey("ArrowRight");
  assertEquals(nudges(scene), ["nudge a@30,0 b@330,0"]);
  assertEquals(lastPreview(scene), null, "the preview goes as the change lands");
  assertFalse(scene.input.nudging);
  scene.input.releaseKey("ArrowRight");
  assertEquals(nudges(scene).length, 1, "a second release sends nothing");
});

Deno.test("scene input: the blocks a nudge moves are read once, when it starts", () => {
  const scene = nudgeScene();
  let asked = 0;
  const ids = () => {
    asked++;
    return ["a"];
  };
  scene.input.nudge(ids, 0, 10, "ArrowDown", false);
  scene.input.nudge(ids, 0, 10, "ArrowDown", true);
  scene.input.nudge(ids, 0, 10, "ArrowDown", true);
  assertEquals(asked, 1, "a locked block's message is said once a hold, not once a repeat");
  scene.input.releaseKey("ArrowDown");
  assertEquals(nudges(scene), ["nudge a@0,30"]);
});

Deno.test("scene input: Escape drops a held nudge, and the key still down moves nothing more", () => {
  const scene = nudgeScene();
  scene.input.nudge(BOTH, 10, 0, "ArrowRight", false);
  scene.input.nudge(BOTH, 10, 0, "ArrowRight", true);
  assert(scene.input.dropNudge());
  assertEquals(lastPreview(scene), null, "the blocks are shown back where they are");
  assertFalse(scene.input.dropNudge(), "nothing left to drop");
  scene.input.nudge(BOTH, 10, 0, "ArrowRight", true);
  assertFalse(scene.input.nudging, "a repeat after Escape starts nothing");
  scene.input.releaseKey("ArrowRight");
  assertEquals(nudges(scene), [], "nothing sent, on the release either");
  scene.input.nudge(BOTH, 10, 0, "ArrowRight", false);
  scene.input.releaseKey("ArrowRight");
  assertEquals(nudges(scene), ["nudge a@10,0 b@310,0"], "the next press nudges again");
});

Deno.test("scene input: a press whose release was lost lands the hold before it", () => {
  const scene = nudgeScene();
  scene.input.nudge(BOTH, -1, 0, "ArrowLeft", false);
  scene.input.nudge(BOTH, -1, 0, "ArrowLeft", false);
  assertEquals(nudges(scene), ["nudge a@-1,0 b@299,0"], "each press stays a change of its own");
  scene.input.releaseKey("ArrowLeft");
  assertEquals(nudges(scene), ["nudge a@-1,0 b@299,0", "nudge a@-2,0 b@298,0"]);
});

Deno.test("scene input: a blur lands a held nudge and forgets its keys; a press lands it first", () => {
  const scene = nudgeScene();
  scene.input.nudge(BOTH, 0, 1, "ArrowDown", false);
  scene.input.blurred();
  assertEquals(nudges(scene), ["nudge a@0,1 b@300,1"]);
  scene.input.nudge(BOTH, 0, 1, "ArrowDown", false);
  assertEquals(nudges(scene).length, 1, "after a blur the same key starts a new hold");
  scene.input.down({ x: 700, y: 700 }, 0, NO_MODIFIERS);
  assertEquals(nudges(scene), ["nudge a@0,1 b@300,1", "nudge a@0,2 b@300,2"]);
  scene.input.up({ x: 700, y: 700 }, NO_MODIFIERS);
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene input: no nudge starts during a pointer gesture", () => {
  const scene = nudgeScene();
  scene.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 90, y: 50 }, NO_MODIFIERS);
  assert(scene.input.busy);
  scene.input.nudge(BOTH, 10, 0, "ArrowRight", false);
  assertFalse(scene.input.nudging);
  scene.input.up({ x: 90, y: 50 }, NO_MODIFIERS);
  scene.input.releaseKey("ArrowRight");
  assertEquals(nudges(scene), []);
});

Deno.test("scene input: a nudge leaves blocks someone holds, and lands without one removed", async () => {
  const scene = nudgeScene();
  scene.state.locks.set("b", "agent");
  scene.input.nudge(BOTH, 5, 5, "ArrowRight", false);
  assertEquals([...lastPreview(scene)?.keys() ?? []], ["a"], "the held block stays");
  scene.blocks.delete("a");
  scene.input.releaseKey("ArrowRight");
  assertEquals(nudges(scene), [], "the only moved block is gone: nothing sent");
  assertFalse(scene.input.nudging);
  const hostile = fakeScene(PROTOTYPE_WORDS.map((word) => [word, block("sticky", 0, 0, 10, 10)]));
  await expectPrototypeUntouched(() => {
    hostile.input.nudge(() => PROTOTYPE_WORDS, 1, Number.NaN, "__proto__", false);
    hostile.input.nudge(() => PROTOTYPE_WORDS, 1, 0, "__proto__", true);
    hostile.input.releaseKey("__proto__");
  });
  assertEquals(nudges(hostile).length, 1, "prototype words are ids like any other");
  assertEquals(hostile.nonFinite, []);
});

/**
 * Two cards where `a` links somewhere (#1253), with the ids followed and whether the board is
 * only viewed or `b`'s text is being edited chosen by the test.
 */
function linkedScene(
  options: { readOnly?: boolean; editing?: string | null; linked?: readonly string[] } = {},
): { scene: FakeScene; input: SceneInput; followed: string[] } {
  const scene = twoCards();
  const followed: string[] = [];
  const linked = options.linked ?? ["a"];
  const input = inputWith(scene, {
    readOnly: () => options.readOnly === true,
    linked: (id) => linked.includes(id),
    followLink: (id) => void followed.push(id),
    editingBlock: () => options.editing ?? null,
  });
  return { scene, input, followed };
}

Deno.test("link click: on a board being edited a click selects, and Ctrl+click adds, never follows (M3)", () => {
  const { scene, input, followed } = linkedScene();
  click(input, { x: 50, y: 50 });
  assertEquals([followed, scene.state.selection], [[], ["a"]]);
  // A second click on the selected card edits it, as before.
  click(input, { x: 50, y: 50 });
  assertEquals([followed, scene.edits.length > 0], [[], true]);
  scene.state.selection = [];
  // Ctrl does what Shift does: the linked card is added, and nothing opens (ADR-0417 M3).
  click(input, { x: 50, y: 50 }, COMMAND);
  assertEquals([followed, scene.state.selection], [[], ["a"]]);
  click(input, { x: 250, y: 50 }, COMMAND);
  assertEquals([followed, scene.state.selection], [[], ["a", "b"]]);
  // A second Ctrl+click takes it out again, as Shift does (M1).
  click(input, { x: 50, y: 50 }, COMMAND);
  assertEquals(scene.state.selection, ["b"]);
});

Deno.test("link click: on a board only viewed one click follows the link and selects nothing", () => {
  const { scene, input, followed } = linkedScene({ readOnly: true });
  click(input, { x: 50, y: 50 });
  assertEquals([followed, scene.state.selection, scene.edits], [["a"], [], []]);
  // Shift selects instead, and a card with no link still selects.
  click(input, { x: 50, y: 50 }, SHIFT);
  assertEquals([followed, scene.state.selection], [["a"], ["a"]]);
  click(input, { x: 250, y: 50 });
  assertEquals([followed, scene.state.selection], [["a"], ["b"]]);
});

Deno.test("link click: a drag, a held press and a press in text being edited follow nothing", () => {
  const viewed = linkedScene({ readOnly: true });
  drag(viewed.input, { x: 50, y: 50 }, { x: 90, y: 90 });
  assertEquals(viewed.followed, [], "a drag is refused on a read-only board, not a click");
  const edited = linkedScene();
  drag(edited.input, { x: 50, y: 50 }, { x: 90, y: 90 }, COMMAND);
  assertEquals(edited.followed, [], "a Ctrl drag moves the card");
  assert(commits(edited.scene).some((line) => line.startsWith("move a")));
  const typing = linkedScene({ readOnly: true, editing: "a" });
  click(typing.input, { x: 50, y: 50 });
  assertEquals(typing.followed, [], "the editor's press");
  // A pinch begun over the card is the view's, whatever follows it.
  const pinched = linkedScene({ readOnly: true });
  pinched.input.down({ x: 50, y: 50 }, 0, NO_MODIFIERS, "touch");
  pinched.input.pinch({ x: 40, y: 50 }, { x: 120, y: 50 });
  pinched.input.up({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(pinched.followed, []);
});

Deno.test("link click: the pointer says a click follows only where the board is viewed", () => {
  const edited = linkedScene();
  edited.input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(edited.scene.cursors.at(-1), "default");
  edited.input.move({ x: 51, y: 50 }, COMMAND);
  assertEquals(edited.scene.cursors.at(-1), "default", "Ctrl adds, so it promises no follow");
  const viewed = linkedScene({ readOnly: true });
  viewed.input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  assertEquals(viewed.scene.cursors.at(-1), "pointer");
  viewed.input.move({ x: 250, y: 50 }, NO_MODIFIERS);
  assertEquals(viewed.scene.cursors.at(-1), "default", "a card with no link");
});

Deno.test("link click: a host that knows no links, or cannot follow, leaves every press as it was", () => {
  const scene = twoCards();
  const input = inputWith(scene, { readOnly: () => true });
  click(input, { x: 50, y: 50 });
  assertEquals(scene.state.selection, ["a"]);
  const noFollow = twoCards();
  const stuck = inputWith(noFollow, { linked: () => true, readOnly: () => true });
  click(stuck, { x: 50, y: 50 });
  assertEquals(noFollow.state.selection, ["a"]);
});

Deno.test("hostile: rapid repeated clicks follow once per click and never select or move", () => {
  const { scene, input, followed } = linkedScene({ readOnly: true });
  for (let press = 0; press < 200; press++) click(input, { x: 50, y: 50 });
  assertEquals(followed.length, 200);
  assertEquals([scene.state.selection, commits(scene), scene.edits], [[], [], []]);
  assertEquals(scene.nonFinite, []);
  // A double click is two clicks and the double click event: still nothing selected or edited.
  doubleClick(input, { x: 50, y: 50 });
  assertEquals(scene.state.selection, []);
});

Deno.test("hostile: prototype words as ids and points that are no points follow nothing", async () => {
  const words = PROTOTYPE_WORDS.map((word) => [word, block("note", 0, 0, 100, 100)] as const);
  const scene = fakeScene(words);
  const followed: string[] = [];
  const input = inputWith(scene, {
    readOnly: () => true,
    linked: (id) => id === "never",
    followLink: (id) => void followed.push(id),
  });
  await expectPrototypeUntouched(() => click(input, { x: 50, y: 50 }));
  input.down({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, 0, NO_MODIFIERS);
  input.up({ x: Number.NaN, y: 0 }, NO_MODIFIERS);
  assertEquals(followed, []);
});

Deno.test("link click: Ctrl+click on a linked card inside a group adds that card, never follows", () => {
  const scene = fakeScene([
    ["g", block("group", 100, 100, 250, 50)],
    ["a", block("note", 100, 100, 50, 50, "g")],
    ["b", block("note", 300, 100, 50, 50, "g")],
  ]);
  const followed: string[] = [];
  const input = inputWith(scene, {
    ...groupAnswers(scene),
    linked: (id) => id === "a",
    followLink: (id) => void followed.push(id),
  });
  // Ctrl on a member adds the member itself, linked or not (ADR-0417 M2, M3).
  click(input, { x: 120, y: 120 }, COMMAND);
  assertEquals([followed, scene.state.selection], [[], ["a"]]);
  click(input, { x: 320, y: 120 }, COMMAND);
  assertEquals([followed, scene.state.selection], [[], ["a", "b"]]);
});

Deno.test("link click: with 10,000 linked blocks a hover or a press asks about one block, never walks them", () => {
  const entries = Array.from(
    { length: 10_000 },
    (_, index) =>
      [
        `b${index}`,
        block("note", (index % 100) * 110, Math.floor(index / 100) * 110, 100, 100),
      ] as const,
  );
  const scene = fakeScene(entries);
  let asked = 0;
  const followed: string[] = [];
  const input = inputWith(scene, {
    readOnly: () => true,
    linked: () => (asked++, true),
    followLink: (id) => void followed.push(id),
  });
  const presses = 500;
  for (let press = 0; press < presses; press++) {
    const at = { x: (press % 100) * 110 + 50, y: Math.floor(press / 100) * 110 + 50 };
    input.move(at, NO_MODIFIERS);
    click(input, at);
  }
  // A move asks about the block under it, and a press once for the hover, once for the click.
  assert(asked <= presses * 3, `${asked} answers asked of the host for ${presses} presses`);
  assertEquals(followed.length, presses);
  assertEquals(followed[0], "b0");
  assertEquals(scene.nonFinite, []);
});

Deno.test("scene draw: a sticky's drag keeps its proportions unless Shift frees them (ADR-0417 P2)", () => {
  const kept = drawingScene("sticky");
  drag(kept.input, { x: 100, y: 100 }, { x: 300, y: 200 });
  assertEquals(created(kept), ["create sticky 100,100 w200 h200"]);
  const freed = drawingScene("sticky");
  freed.input.down({ x: 100, y: 100 }, 0, { ...NO_MODIFIERS, shift: true });
  freed.input.move({ x: 300, y: 200 }, { ...NO_MODIFIERS, shift: true });
  assertEquals(lastDecorations(freed).draftKind, "sticky");
  freed.input.up({ x: 300, y: 200 }, { ...NO_MODIFIERS, shift: true });
  assertEquals(created(freed), ["create sticky 100,100 w200 h100"]);
  // Escape mid-drag adds nothing and leaves no preview behind.
  const canceled = drawingScene("sticky");
  canceled.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  canceled.input.move({ x: 300, y: 200 }, NO_MODIFIERS);
  assert(canceled.input.cancel());
  assertEquals(lastDecorations(canceled).draftKind, undefined);
  canceled.input.up({ x: 300, y: 200 }, NO_MODIFIERS);
  assertEquals(created(canceled), []);
});

Deno.test("scene draw: the note tool places its size on a click, draws its box on a drag, and Escape draws none (#1840)", () => {
  // A click places the note's own size about the press.
  const click = drawingScene("note");
  click.input.down({ x: 400, y: 300 }, 0, NO_MODIFIERS);
  click.input.up({ x: 400, y: 300 }, NO_MODIFIERS);
  assertEquals(created(click), ["create note 400,300"]);
  // A drag draws the box, its width as drawn; the note grows past its height to fit its text.
  const drawn = drawingScene("note");
  drag(drawn.input, { x: 100, y: 100 }, { x: 500, y: 160 });
  assertEquals(created(drawn), ["create note 100,100 w400 h60"]);
  // Narrower than the note's smallest width, it is held to 160.
  const narrow = drawingScene("note");
  drag(narrow.input, { x: 100, y: 100 }, { x: 120, y: 200 });
  assertEquals(created(narrow), ["create note 100,100 w160 h100"]);
  // Escape mid-drag adds nothing and leaves no preview behind.
  const canceled = drawingScene("note");
  canceled.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  canceled.input.move({ x: 500, y: 300 }, NO_MODIFIERS);
  assert(canceled.input.cancel());
  assertEquals(lastDecorations(canceled).draftKind, undefined);
  canceled.input.up({ x: 500, y: 300 }, NO_MODIFIERS);
  assertEquals(created(canceled), []);
});

Deno.test("scene draw: a rectangle sticky's drag keeps 1.5 to 1, and Escape mid-drag adds nothing (#1800)", () => {
  // The size a click would place, a small rectangle, gives the ratio the drag keeps.
  const wide = drawingScene("sticky");
  wide.state.placeSize = { w: 300, h: 200, centered: true };
  drag(wide.input, { x: 100, y: 100 }, { x: 400, y: 150 });
  assertEquals(created(wide), ["create sticky 100,100 w300 h200"]);
  // Pulled down further than across, the height leads and the width follows.
  const tall = drawingScene("sticky");
  tall.state.placeSize = { w: 300, h: 200, centered: true };
  drag(tall.input, { x: 100, y: 100 }, { x: 150, y: 400 });
  assertEquals(created(tall), ["create sticky 100,100 w450 h300"]);
  // Escape mid-drag adds nothing and leaves no preview behind.
  const canceled = drawingScene("sticky");
  canceled.state.placeSize = { w: 300, h: 200, centered: true };
  canceled.input.down({ x: 100, y: 100 }, 0, NO_MODIFIERS);
  canceled.input.move({ x: 400, y: 150 }, NO_MODIFIERS);
  assertEquals(lastDecorations(canceled).draft, { x: 100, y: 100, w: 300, h: 200 });
  assert(canceled.input.cancel());
  assertEquals(lastDecorations(canceled).draftKind, undefined);
  canceled.input.up({ x: 400, y: 150 }, NO_MODIFIERS);
  assertEquals(created(canceled), []);
  // A broken size draws a square, never a box of no size.
  const broken = drawingScene("sticky");
  broken.state.placeSize = { w: 300, h: 0, centered: true };
  drag(broken.input, { x: 100, y: 100 }, { x: 300, y: 150 });
  assertEquals(created(broken), ["create sticky 100,100 w200 h200"]);
});

Deno.test("scene input: a second click on a selected group's member steps one level in (ADR-0417 S2)", () => {
  const { scene, input } = groupScene();
  click(input, { x: 120, y: 120 });
  assertEquals(scene.state.selection, ["g"]);
  click(input, { x: 120, y: 120 });
  assertEquals(scene.state.selection, ["a"], "the member, as a double click gives");
  assertEquals(scene.edits, [], "stepping in edits nothing");
  // A double click from nothing steps in once: its second click steps, the event adds no more.
  const twice = groupScene();
  doubleClick(twice.input, { x: 120, y: 120 });
  assertEquals([twice.scene.state.selection, twice.scene.edits], [["a"], []]);
  // With Shift held the second click toggles the group, as Shift always does (M1).
  const shifted = groupScene();
  click(shifted.input, { x: 120, y: 120 });
  click(shifted.input, { x: 120, y: 120 }, SHIFT);
  assertEquals(shifted.scene.state.selection, []);
});

Deno.test("scene input: Shift and Ctrl each add a block and take a selected one out (ADR-0417 M1, M2)", () => {
  for (const held of [SHIFT, COMMAND]) {
    const scene = twoCards();
    const { input } = scene;
    click(input, { x: 50, y: 50 }, held);
    click(input, { x: 250, y: 50 }, held);
    assertEquals(scene.state.selection, ["a", "b"]);
    click(input, { x: 50, y: 50 }, held);
    assertEquals(scene.state.selection, ["b"], "a selected block is taken out");
    // A click on the empty board with either held keeps the selection.
    click(input, { x: 900, y: 900 }, held);
    assertEquals(scene.state.selection, ["b"]);
  }
});

/**
 * A text block at `x`, `y`, 100 by 30, whose first baseline is `first` below its top and, with
 * more lines, whose last is `last` below it, turned `rotation` degrees (#1877).
 */
function textBlock(
  x: number,
  y: number,
  lines: { readonly first: number; readonly last?: number } = { first: 22 },
  rotation = 0,
): FakeBlock {
  return {
    kind: "textBlock",
    x,
    y,
    w: 100,
    h: 30,
    baseline: lines,
    ...(rotation === 0 ? {} : { rotation }),
  };
}

/**
 * The baseline guide the last move drew, if any.
 */
function baselineGuide(scene: FakeScene) {
  return lastDecorations(scene).guides.find((guide) => guide.baseline === true);
}

Deno.test("scene input: a dragged text block's first baseline snaps to a neighbor's first baseline", () => {
  // b's first baseline is at 205 + 10 = 215. The raw drag puts a's, 22 below its top, at 220,
  // and no edge or center of a is within reach of b's.
  const scene = fakeScene([["a", textBlock(0, 0)], ["b", textBlock(300, 205, { first: 10 })]]);
  scene.state.selection = ["a"];
  scene.input.down({ x: 50, y: 15 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 250, y: 213 }, NO_MODIFIERS);
  assertEquals(baselineGuide(scene)?.position, 215);
  assertEquals(baselineGuide(scene)?.axis, "y");
  scene.input.up({ x: 250, y: 213 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@200,193"]);
});

Deno.test("scene input: a dragged text block's first baseline snaps to a neighbor's last baseline", () => {
  // b's baselines are at 10 and 60. a's first, raw at 41 + 22 = 63, goes the 3 to the last.
  const scene = fakeScene([["a", textBlock(0, 0)], [
    "b",
    textBlock(300, 0, { first: 10, last: 60 }),
  ]]);
  scene.state.selection = ["a"];
  scene.input.down({ x: 50, y: 15 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 250, y: 56 }, NO_MODIFIERS);
  assertEquals(baselineGuide(scene)?.position, 60);
  scene.input.up({ x: 250, y: 56 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@200,38"]);
});

Deno.test("scene input: turned text blocks snap by where the turn carries their baselines (E3)", () => {
  // Turned half way round, a baseline 22 below the top of a 30 high block is 8 below it, and one
  // 10 below is 20 below. b's is at 205 + 20 = 225; a's, raw at 215 + 8 = 223, goes the 2 to it.
  const scene = fakeScene([
    ["a", textBlock(0, 0, { first: 22 }, 180)],
    ["b", textBlock(300, 205, { first: 10 }, 180)],
  ]);
  scene.state.selection = ["a"];
  scene.input.down({ x: 50, y: 15 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 250, y: 230 }, NO_MODIFIERS);
  assertEquals(baselineGuide(scene)?.position, 225);
  scene.input.up({ x: 250, y: 230 }, NO_MODIFIERS);
  assertEquals(commits(scene), ["move a@200,217"]);
});

Deno.test("scene input: Ctrl turns baseline snapping off", () => {
  const scene = fakeScene([
    ["a", textBlock(0, 0)],
    ["c", textBlock(0, 100)],
    ["b", textBlock(300, 205, { first: 10 })],
  ]);
  scene.state.selection = ["a"];
  scene.input.down({ x: 50, y: 15 }, 0, COMMAND);
  scene.input.move({ x: 250, y: 213 }, COMMAND);
  assertEquals(baselineGuide(scene), undefined);
  scene.input.up({ x: 250, y: 213 }, COMMAND);
});

Deno.test("scene input: two text blocks dragged together have no one baseline, so only edges snap", () => {
  const scene = fakeScene([
    ["a", textBlock(0, 0)],
    ["c", textBlock(0, 100)],
    ["b", textBlock(300, 205, { first: 10 })],
  ]);
  scene.state.selection = ["a", "c"];
  scene.input.down({ x: 50, y: 15 }, 0, NO_MODIFIERS);
  scene.input.move({ x: 250, y: 213 }, NO_MODIFIERS);
  assertEquals(baselineGuide(scene), undefined);
});

Deno.test("scene draw: the note's drawn width is within one board unit at 25%, 100% and 400% (#1840)", () => {
  for (const zoom of [0.25, 1, 4]) {
    const scene = drawingScene("note");
    scene.state.camera = { x: 0, y: 0, zoom };
    // A drag across 300 board units, drawn in screen pixels at this zoom.
    drag(scene.input, { x: 100, y: 100 }, { x: 100 + 300 * zoom, y: 100 + 80 * zoom });
    const [entry] = created(scene);
    const width = Number(/ w(\d+(?:\.\d+)?)/.exec(entry ?? "")?.[1]);
    assert(Math.abs(width - 300) <= 1, `at ${zoom * 100}% the drawn width is ${width}: ${entry}`);
  }
});

Deno.test("scene input: with Precise selection on, a locked block is never taken and a frame is taken at 90 percent, where an ordinary marquee needs it whole (#2965)", () => {
  for (const on of [true, false]) {
    const scene = fakeScene([
      ["held", block("note", 100, 100, 50, 50)],
      ["frame", block("frame", 300, 100, 100, 100)],
    ]);
    scene.state.lockedInPlace.add("held");
    scene.input.setPreciseSelection(on);
    // From the empty board, round the locked note whole and 95 percent of the frame.
    scene.input.down({ x: 500, y: 300 }, 0, NO_MODIFIERS);
    scene.input.move({ x: 90, y: 95 }, NO_MODIFIERS);
    scene.input.up({ x: 90, y: 95 }, NO_MODIFIERS);
    // A marquee from the lower right to the upper left covers both whole, so only the lock decides.
    assertEquals(
      scene.state.selection.includes("held"),
      false,
      "a locked block is left, on or off",
    );
    assertEquals(scene.state.selection.includes("frame"), true, `the frame covered whole, ${on}`);
  }
  // Covering 95 percent of the frame only: the ordinary marquee leaves it, the precise one takes it.
  for (const [on, taken] of [[false, false], [true, true]] as const) {
    const scene = fakeScene([["frame", block("frame", 300, 100, 100, 100)]]);
    scene.input.setPreciseSelection(on);
    scene.input.down({ x: 500, y: 300 }, 0, NO_MODIFIERS);
    scene.input.move({ x: 305, y: 95 }, NO_MODIFIERS);
    scene.input.up({ x: 305, y: 95 }, NO_MODIFIERS);
    assertEquals(scene.state.selection.includes("frame"), taken, `95 percent of a frame, ${on}`);
  }
});

Deno.test("scene input: a pointer move asks for the handles as last drawn and a press asks for the board as it is (#3212)", () => {
  const scene = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  scene.state.selection = ["frame"];
  scene.state.handleReads = [];
  scene.input.move({ x: 50, y: 50 }, NO_MODIFIERS);
  scene.input.move({ x: 150, y: 150 }, NO_MODIFIERS);
  const hovered = scene.state.handleReads.length;
  assertEquals(hovered > 0 && scene.state.handleReads.every((read) => read), true);
  scene.state.handleReads.length = 0;
  scene.input.down({ x: 150, y: 150 }, 0, NO_MODIFIERS);
  // The press itself read the board as it is; the hover that follows its release reads the drawn one.
  assertEquals(scene.state.handleReads.length > 0, true);
  assertEquals(scene.state.handleReads.some((read) => read), false);
  scene.input.up({ x: 150, y: 150 }, NO_MODIFIERS);
});

Deno.test("scene input: a pointer move over an empty selection asks nothing of the handles and hurts nothing", () => {
  const scene = fakeScene([["frame", block("frame", 100, 100, 200, 100)]]);
  scene.state.handleReads = [];
  scene.input.move({ x: 150, y: 150 }, NO_MODIFIERS);
  assertEquals(scene.state.handleReads.some((read) => !read), false);
});
