/**
 * @module
 * @notorious/ui/skeleton: where a skeleton's bars go (ADR-0434), with no component in it, so the
 * canvas draws the same bars at the middle and far levels as the kit's `Skeleton` draws close up.
 */
export {
  SKELETON_BAR,
  SKELETON_GAP,
  SKELETON_LINE,
  SKELETON_MOST_BARS,
  SKELETON_ROW,
  SKELETON_SHAPES,
  type SkeletonBar,
  skeletonBars,
  type SkeletonRequest,
  type SkeletonShape,
} from "./src/skeleton.ts";
