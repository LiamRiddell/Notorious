/**
 * @module
 * Drawings that count how often the scene reads them, for the story that checks nothing is
 * drawn or looked up per block while the board pans (docs/architecture/block-modules.md,
 * performance rule 1). Each kind's real drawing is wrapped once, so the scene draws exactly what
 * it draws in the app; only the counts are added.
 */
import { type BlockDrawing, drawingOf, type SceneOptions } from "@notorious/canvas";

/**
 * How often the scene asked for a kind's drawing, drew a shape and read a text look.
 */
export interface DrawingCounts {
  lookups: number;
  shapes: number;
  looks: number;
}

/**
 * The counts every counted scene adds to.
 */
const COUNTS: DrawingCounts = { lookups: 0, shapes: 0, looks: 0 };

/**
 * Each real drawing with its counted copy, made once.
 */
const COUNTED = new Map<BlockDrawing, BlockDrawing>();

/**
 * The counted copy of a drawing.
 */
function counted(drawing: BlockDrawing): BlockDrawing {
  const known = COUNTED.get(drawing);
  if (known !== undefined) return known;
  const copy: BlockDrawing = Object.freeze({
    kind: drawing.kind,
    grip: drawing.grip,
    nameLabel: drawing.nameLabel,
    clickEdits: drawing.clickEdits,
    drawShape(...parts: Parameters<BlockDrawing["drawShape"]>): void {
      COUNTS.shapes++;
      drawing.drawShape(...parts);
    },
    textLook(...parts: Parameters<BlockDrawing["textLook"]>) {
      COUNTS.looks++;
      return drawing.textLook(...parts);
    },
    originalSize: (...parts: Parameters<BlockDrawing["originalSize"]>) =>
      drawing.originalSize(...parts),
    mapLook: (...parts: Parameters<BlockDrawing["mapLook"]>) => drawing.mapLook(...parts),
  });
  COUNTED.set(drawing, copy);
  return copy;
}

/**
 * Scene options whose drawings count every lookup, shape and text look.
 */
export const COUNTED_OPTIONS: SceneOptions = Object.freeze({
  drawings: (kind: unknown) => {
    COUNTS.lookups++;
    return counted(drawingOf(kind));
  },
});

/**
 * The counts so far.
 */
export function drawingCounts(): Readonly<DrawingCounts> {
  return { ...COUNTS };
}

/**
 * Starts the counts again from zero.
 */
export function resetDrawingCounts(): void {
  COUNTS.lookups = 0;
  COUNTS.shapes = 0;
  COUNTS.looks = 0;
}
