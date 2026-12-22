/**
 * @module
 * A stroke's points, as they travel (#167, ADR-0106): one flat list of numbers, three to a point,
 * its x and y in board units from the stroke block's top left corner and the pen's pressure there
 * from 0 to 1. A stroke holds at least one point and at most `MAX_STROKE_POINTS`; only a stroke
 * takes points, which its block definition says (`@notorious/model`). The raw points are kept, not
 * the outline drawn from them, so a stroke is drawn again at any size and exported as a path.
 */
import { list, number, refine } from "@notorious/validation";

/**
 * The most points one stroke holds.
 */
export const MAX_STROKE_POINTS = 10_000;

/**
 * The numbers each point takes: x, y and pressure.
 */
export const STROKE_POINT_SIZE = 3;

/**
 * How far from its block's corner a point may lie, either way, in board units: past any box the
 * board holds, so a hostile 1e308 never reaches the drawing.
 */
export const MAX_STROKE_OFFSET = 1e7;

/**
 * A stroke's points as an edit and a read carry them: x, y and pressure for each, at least one
 * point and at most `MAX_STROKE_POINTS`.
 */
export const STROKE_POINTS = refine(
  list(number({ min: -MAX_STROKE_OFFSET, max: MAX_STROKE_OFFSET }), {
    max: MAX_STROKE_POINTS * STROKE_POINT_SIZE,
    min: STROKE_POINT_SIZE,
    description: "The stroke's points: x, y (board units from its top left) and pressure (0 to 1)",
  }),
  (points) => points.length >= STROKE_POINT_SIZE && points.length % STROKE_POINT_SIZE === 0,
  "must hold x, y and pressure for each of at least one point",
);
