/**
 * @module
 * @notorious/ui/motion: the motion policy and the named motions (design specification 5.4,
 * ADR-0412), with no component in it, so the canvas can read the same answer and the same tokens
 * as the page without loading the kit.
 */
export {
  type AnimatedSurface,
  animateSurface,
  bezierPoints,
  type CanvasMotion,
  canvasMotion,
  CASCADE_STEPS,
  cascadeDelay,
  cubicBezier,
  isReduceMotion,
  type MotionEnvironment,
  MotionPolicy,
  motionPolicy,
  type MotionRoot,
  pageMotionEnvironment,
  REDUCE_MOTION_CHOICES,
  REDUCED_MOTION_ATTRIBUTE,
  type ReduceMotion,
  type RunningMotion,
  type SurfaceMotionOptions,
  type SystemMotionQuery,
} from "./src/motion.ts";
export {
  isMotionKind,
  motion,
  MOTION_KINDS,
  type MotionForm,
  type MotionFrame,
  type MotionKind,
  type MotionSpecification,
} from "./src/motionKinds.ts";
export { DURATION, EASING, OPACITY, SCALE } from "./src/motionTokens.ts";
export {
  holdMenuExit,
  MENU_CLOSING_ATTRIBUTE,
  MENU_EXIT_MS,
  type MenuExitClock,
  type MenuExitElement,
  PAGE_MENU_CLOCK,
} from "./src/menuExit.ts";
export {
  type ContrastEnvironment,
  ContrastPolicy,
  contrastPolicy,
  isMoreContrast,
  MORE_CONTRAST_ATTRIBUTE,
  MORE_CONTRAST_CHOICES,
  type MoreContrast,
  pageContrastEnvironment,
} from "./src/contrast.ts";
