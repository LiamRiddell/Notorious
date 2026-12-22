/**
 * @module
 * The connectors of an exported picture, painted a few at a time (#3484): the 10,000 block board's
 * lines worked out and stroked in one go held a page frame for 477 ms. Each path's outline is
 * worked out in chunks, and an opaque group of lines drawn alike is drawn in chunks of paths, a
 * part at a time (every line, then the caps), so the work shares the slices' budget like the
 * blocks and the picture is the one a single call draws. A group that is not fully opaque is drawn
 * whole in one call, since two strokes that overlap would show the overlap twice; 10,000
 * translucent connectors in one look therefore still cost one long frame, as does grouping them.
 */
import { type ConnectorPath, pathBetween } from "@notorious/model/blocks";
import {
  drawGroup,
  type GroupContext,
  hasCapPart,
  type LineGroup,
  traceCaps,
  traceLines,
} from "./connectorDrawing.ts";
import { clipPath } from "./connectorClip.ts";
import { lineGroups, type StyledPath } from "./lineLooks.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * How many paths are worked out, or stroked, between two looks at the clock.
 */
export const LINE_CHUNK = 200;

/**
 * The parts of a group in the order `drawGroup` draws them: its lines, the solid caps, the hollow
 * caps' fill, their edge, and the open runs.
 */
const PHASES = ["lines", "solid", "hollowFill", "hollowEdge", "strokes"] as const;

type Phase = (typeof PHASES)[number];

/**
 * Whether a phase has anything to draw for `group`.
 */
function usesPhase(group: LineGroup, phase: Phase): boolean {
  if (phase === "lines") return true;
  const part = phase === "hollowFill" || phase === "hollowEdge" ? "hollow" : phase;
  return hasCapPart(group.paths, part);
}

/**
 * Draws one phase of `group` for `slice` of its paths, in the look `drawGroup` gives it.
 */
function drawPhase(
  context: GroupContext,
  group: LineGroup,
  phase: Phase,
  slice: readonly ConnectorPath[],
  board: string,
): void {
  context.globalAlpha = group.opacity;
  context.lineWidth = group.width;
  context.lineJoin = "miter";
  context.strokeStyle = group.color;
  context.fillStyle = group.color;
  context.lineCap = phase === "lines" && group.round === true ? "round" : "butt";
  context.beginPath();
  if (phase === "lines") {
    // Every line of the slice in one stroke.
    traceLines(context, slice);
    context.stroke();
  } else if (phase === "solid") {
    traceCaps(context, slice, "solid");
    context.fill();
  } else if (phase === "hollowFill") {
    // A hollow cap is filled in the board's color before any is edged, so no edge is covered.
    traceCaps(context, slice, "hollow");
    context.fillStyle = board;
    context.fill();
  } else if (phase === "hollowEdge") {
    traceCaps(context, slice, "hollow");
    context.stroke();
  } else {
    traceCaps(context, slice, "strokes");
    context.stroke();
  }
  context.globalAlpha = 1;
}

/**
 * Paints the connectors of a picture over several calls to `step`.
 */
export class LinePainter {
  readonly #sources: readonly StyledPath[];
  readonly #context: GroupContext;
  readonly #theme: SceneTheme;
  readonly #board: string;
  readonly #exact: StyledPath[] = [];
  #worked = 0;
  #groups: LineGroup[] | null = null;
  #group = 0;
  #path = 0;
  #phase = 0;

  constructor(
    sources: readonly StyledPath[],
    context: GroupContext,
    theme: SceneTheme,
    board: string,
  ) {
    this.#sources = sources;
    this.#context = context;
    this.#theme = theme;
    this.#board = board;
  }

  /**
   * Works and strokes until `over` says the slice's budget has passed (checked after each chunk,
   * so every call does at least one); answers whether every connector is painted.
   */
  step(over: () => boolean): boolean {
    while (this.#groups === null) {
      const end = Math.min(this.#sources.length, this.#worked + LINE_CHUNK);
      for (; this.#worked < end; this.#worked++) this.#work(this.#sources[this.#worked]);
      if (this.#worked >= this.#sources.length) {
        this.#groups = lineGroups(this.#exact, this.#theme);
      }
      if (over() && this.#groups === null) return false;
    }
    while (this.#group < this.#groups.length) {
      const group = this.#groups[this.#group];
      if (group === undefined) break;
      this.#drawChunk(group);
      if (over() && this.#group < this.#groups.length) return false;
    }
    return true;
  }

  /**
   * Draws the next chunk of `group` and moves on. A group not fully opaque is drawn whole (one
   * call, not budgeted), or its overlaps would be composited twice. An opaque group is drawn a
   * phase at a time, every chunk of the lines before any cap, as `drawGroup` orders them, so a
   * later chunk's line never crosses an earlier chunk's hollow cap.
   */
  #drawChunk(group: LineGroup): void {
    if (group.opacity < 1) {
      drawGroup(this.#context, group, this.#board);
      this.#nextGroup();
      return;
    }
    const slice = group.paths.slice(this.#path, this.#path + LINE_CHUNK);
    drawPhase(this.#context, group, PHASES[this.#phase] ?? "lines", slice, this.#board);
    this.#path += LINE_CHUNK;
    if (this.#path < group.paths.length) return;
    this.#path = 0;
    this.#phase++;
    // A phase no path of the group uses is skipped, as `drawGroup` skips it.
    while (this.#phase < PHASES.length && !usesPhase(group, PHASES[this.#phase] ?? "lines")) {
      this.#phase++;
    }
    if (this.#phase >= PHASES.length) this.#nextGroup();
  }

  #nextGroup(): void {
    this.#group++;
    this.#path = 0;
    this.#phase = 0;
  }

  #work(source: StyledPath | undefined): void {
    if (source === undefined) return;
    const { path, style, clip } = source;
    const whole = pathBetween(
      path.start,
      path.end,
      style.width,
      style,
      path.via,
      path.controls,
      path.sharp === true,
    );
    // A line whose ends sit in clipping frames among the blocks is cut to them (#1102).
    const drawn = whole === null || clip === undefined ? whole : clipPath(whole, clip);
    if (drawn !== null) this.#exact.push({ path: drawn, style });
  }
}
