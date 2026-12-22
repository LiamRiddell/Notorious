/**
 * @module
 *
 * The limits, delays and sizes the board scene works with.
 */
import "pixi.js/unsafe-eval";
import {
  MAX_GROUP_DEPTH,
  resolveConnectorStyle,
  type ResolvedConnectorStyle,
} from "@notorious/model/blocks";
import { DURATION } from "@notorious/ui/motion";
import { GRID_LEVELS } from "../gridBackground.ts";
import { MAX_RANK } from "../spatialIndex.ts";

/**
 * How near a selected connector's end handle a press takes it, in screen pixels: a 12 pixel
 * hit area around the 10 pixel handle (#48).
 */
export const END_HANDLE_REACH = 6;

/**
 * How many selected connectors are marked without asking which are on screen.
 */
export const MARKS_UNTESTED = 64;

/**
 * How far past the screen, in screen pixels, a selected connector is still marked, so an end
 * handle at the edge is drawn whole.
 */
export const MARK_MARGIN = 24;

/**
 * The most connectors selected for which bend handles are drawn and grabbed (#102): a larger
 * selection is a bulk edit, not a bend.
 */
export const MAX_BEND_SELECTION = 8;

/**
 * How long the pointer rests on a connection dot before its copy is shown (#79): `duration-settle`.
 */
export const GHOST_DELAY: number = DURATION["duration-settle"];

/**
 * How faint a drawing the eraser has marked is drawn until it is let go (#201).
 */
export const ERASE_DIM = 0.3;

/**
 * The look of a connector that names no style.
 */
export const PLAIN_LINE: ResolvedConnectorStyle = resolveConnectorStyle(undefined);

/**
 * The narrowest a block may be on screen, in pixels, and still offer its rotate handle (#97), so
 * a block too small to grab is not turned by a stray press beside it.
 */
export const MIN_TURNED_SIDE = 12;

/**
 * How many levels a walk up from a block through the groups around it takes at most: past the
 * deepest nesting the board allows (ADR-0126), so a loop in a broken board still ends.
 */
export const MAX_GROUP_WALK = MAX_GROUP_DEPTH + 1;

/**
 * The id a label not on the board yet is edited under, until the app names it.
 */
export const NEW_LABEL = "new";

/**
 * The size a label's text is drawn at, in board units: the kit's caption type at 100%.
 */
export const LABEL_TEXT_SIZE = 13;

/**
 * How far past the screen's edges blocks are drawn, in screen pixels, so a small pan shows
 * them already drawn.
 */
export const MARGIN = 200;

/**
 * How many milliseconds a frame spends changing how blocks are drawn (#159, #1104, ADR-0296): a
 * block's form (far, bars, glyphs), its text, and the lines of its text. A zoom across a
 * threshold changes every block on screen; the changes made until the slice is spent are the
 * frame's and the rest keep the form they had until a later frame, so crossing it never stalls a
 * frame, however costly each change is.
 */
export const FORM_SLICE_MS = 4;

/**
 * With at least this many connectors, a zoom step that changes their width works out the ones
 * near the screen and leaves the rest owed (#1103, ADR-0296); with fewer, every one at once.
 */
export const INCREMENTAL_ROUTES = 1_000;

/**
 * How many milliseconds a frame spends working out the connectors a zoom step left owed that are
 * not near the screen.
 */
export const ROUTE_SLICE_MS = 2;

/**
 * How many owed connectors are worked out between two readings of the clock.
 */
export const ROUTE_BATCH = 64;

/**
 * What a new sprite adds to the frame that draws it, in milliseconds: its first render builds its
 * geometry (measured: 400 new sprites added 30 ms to one render). Charged to the slice when the
 * sprite is made, since the clock cannot see it until the frame is drawn.
 */
export const NEW_SPRITE_MS = 0.07;

/**
 * How a block is drawn in each form: a far tile, the shape with its text as bars, or with its
 * text as glyphs.
 */
export const FAR_DRAWING = Object.freeze({ showText: false, far: true, bars: false });

/**
 * What a far block draws as bars of its lines.
 */
export const BARS_DRAWING = Object.freeze({ showText: false, far: false, bars: true });

/**
 * What a block draws when its text is shown as glyphs.
 */
export const GLYPHS_DRAWING = Object.freeze({ showText: true, far: false, bars: false });

/**
 * How many Pixi Text objects (a line, or a line's result) one frame builds across every block.
 * A block's lines are built a few each frame from this, so one very long note draws over as
 * many frames as it needs and never stalls one (#469).
 */
export const LINE_TEXTS_PER_FRAME = 96;

/**
 * The board's grid step, in board units: the finest level of the grid drawn behind it, and what
 * blocks snap to where it shows; further out they snap to the coarser level drawn (#183).
 */
export const GRID_SIZE = GRID_LEVELS[0] ?? 20;

/**
 * How far a block being dragged rises in the stacking order, over every block in its layer and
 * under every block in the layer above (see `SpatialIndex.stack`): past the highest rank a layer
 * uses, and short of the span between layers.
 */
export const LIFTED = 2 * MAX_RANK;

/**
 * How far outside a shape's outline a press still takes it, in screen pixels (#53).
 */
export const OUTLINE_REACH = 4;

/**
 * The one empty list the scene shares wherever it has none of a kind of thing to hand on (no
 * results, far blocks, badges, linked blocks or reaction rows), so a frame with none compares as
 * unchanged from the last.
 */
export const NOTHING: readonly never[] = Object.freeze([]);
