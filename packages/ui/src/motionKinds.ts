/**
 * @module
 * Every named motion of the design specification's section 5.2, from the tokens: its keyframes,
 * duration and curve, and the reduced form that keeps its meaning (a fade for an enter, nothing for
 * an exit, a jump for an indicator). `motion.ts` runs them; nothing here touches the page.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { DURATION, EASING, SCALE } from "./motionTokens.ts";
import { BLUR_TOKENS, SPACING_TOKENS } from "./tokens.ts";

/**
 * One keyframe: the CSS properties a motion animates. Only `transform`, `opacity` and `filter`
 * animate on the page (motion.md).
 */
export interface MotionFrame {
  readonly opacity?: number;
  readonly transform?: string;
  readonly filter?: string;
}

/**
 * How one form of a motion runs: its keyframes, its duration in ms and its curve as CSS.
 */
export interface MotionForm {
  readonly keyframes: readonly MotionFrame[];
  readonly duration: number;
  readonly easing: string;
}

/**
 * A named motion: how it runs, and how it runs when motion is reduced.
 */
export interface MotionSpecification extends MotionForm {
  readonly reduced: MotionForm;
}

/**
 * The named motions, as section 5.4 lists them.
 */
export const MOTION_KINDS = Object.freeze(
  [
    "menu.enter",
    "menu.exit",
    "flyout.enter",
    "toolbar.enter",
    "toolbar.exit",
    "toolbar.glide",
    "toast.enter",
    "toast.exit",
    "banner.enter",
    "dialog.enter",
    "dialog.exit",
    "scrim.enter",
    "panel.enter",
    "panel.exit",
    "content.swap",
    "indicator.move",
    "cascade.item",
    "row.add",
    "row.remove",
    "row.move",
    "header.form",
    "header.actions",
    "island.enter",
    "island.exit",
    "island.pulse",
    "peek.enter",
    "outline.enter",
    "outline.exit",
  ] as const,
);

/**
 * A named motion.
 */
export type MotionKind = (typeof MOTION_KINDS)[number];

/**
 * The distances an entering surface moves toward its place: `space-1` for menus, flyouts,
 * toolbars and rows, `space-2` for dialogs, banners and cascades, `space-4` for a toast.
 */
const NEAR = `${SPACING_TOKENS["space-1"]}px`;
const FAR = `${SPACING_TOKENS["space-2"]}px`;
const TOAST = `${SPACING_TOKENS["space-4"]}px`;

/**
 * Where every enter lands and every move ends: the surface as it is laid out.
 */
const REST: MotionFrame = Object.freeze({ opacity: 1, transform: "none" });

/**
 * The reduced form of an enter: a fade in over `duration-fast`.
 */
const FADE_IN: MotionForm = Object.freeze({
  keyframes: Object.freeze([{ opacity: 0 }, { opacity: 1 }]),
  duration: DURATION["duration-fast"],
  easing: EASING["ease-standard"],
});

/**
 * The reduced form of an exit, an indicator or a layout move: the end state at once.
 */
const AT_ONCE: MotionForm = Object.freeze({
  keyframes: Object.freeze([]),
  duration: 0,
  easing: EASING["ease-standard"],
});

/**
 * An enter from `from`, over `duration` on `easing`, fading in when motion is reduced.
 */
function enter(from: MotionFrame, duration: number, easing: string): MotionSpecification {
  return Object.freeze({
    keyframes: Object.freeze([from, REST]),
    duration,
    easing,
    reduced: FADE_IN,
  });
}

/**
 * An exit: a fade with at most `space-2` of travel, over `duration-swap` on `ease-exit`, never
 * scaling, gone at once when motion is reduced.
 */
function exit(transform = "none"): MotionSpecification {
  return Object.freeze({
    keyframes: Object.freeze([{ opacity: 1, transform: "none" }, { opacity: 0, transform }]),
    duration: DURATION["duration-swap"],
    easing: EASING["ease-exit"],
    reduced: AT_ONCE,
  });
}

/**
 * A move from wherever the element is drawn to where it is laid out: the caller gives the start
 * (`animateSurface`'s `from`); a jump when motion is reduced.
 */
function move(duration: number, easing: string): MotionSpecification {
  return Object.freeze({ keyframes: Object.freeze([REST]), duration, easing, reduced: AT_ONCE });
}

/**
 * The menu family's enter: a fade, `scale-menu-enter` and `space-1` from the anchor.
 */
const MENU_ENTER = enter(
  { opacity: 0, transform: `translateY(-${NEAR}) scale(${SCALE["scale-menu-enter"]})` },
  DURATION["duration-slow"],
  EASING["ease-out-expo"],
);

/**
 * A floating island's end pulse (#1802, the board timer's end): a scale to 1.04 (timer.md section 5,
 * no token yet) and back over `duration-base` on `ease-standard`, once, never a loop; nothing when motion is
 * reduced.
 */
const ISLAND_PULSE: MotionSpecification = Object.freeze({
  keyframes: Object.freeze([
    { transform: "none" },
    { transform: "scale(1.04)" },
    { transform: "none" },
  ]),
  duration: DURATION["duration-base"],
  easing: EASING["ease-standard"],
  reduced: AT_ONCE,
});

/**
 * One half of a block's outline cross fade (#1895, a shape switching outline): the new outline
 * fades in and the old one out together, over `duration-swap` on `ease-standard`; at once when
 * motion is reduced.
 */
function crossFade(from: number, to: number): MotionSpecification {
  return Object.freeze({
    keyframes: Object.freeze([{ opacity: from }, { opacity: to }]),
    duration: DURATION["duration-swap"],
    easing: EASING["ease-standard"],
    reduced: AT_ONCE,
  });
}

/**
 * Every named motion, by name.
 */
const MOTIONS: Readonly<Record<MotionKind, MotionSpecification>> = Object.freeze({
  "menu.enter": MENU_ENTER,
  "menu.exit": exit(`translateY(-${NEAR})`),
  "flyout.enter": MENU_ENTER,
  "toolbar.enter": MENU_ENTER,
  "toolbar.exit": exit(`translateY(${NEAR})`),
  "toolbar.glide": move(DURATION["duration-base"], EASING["ease-out-soft"]),
  "toast.enter": enter(
    { opacity: 0, transform: `translateY(${TOAST})` },
    DURATION["duration-base"],
    EASING["ease-out-strong"],
  ),
  "toast.exit": exit(`translateY(${FAR})`),
  "banner.enter": enter(
    { opacity: 0, transform: `translateY(-${FAR})` },
    DURATION["duration-base"],
    EASING["ease-out-strong"],
  ),
  "dialog.enter": enter(
    { opacity: 0, transform: `translateY(${FAR}) scale(${SCALE["scale-dialog-enter"]})` },
    DURATION["duration-base"],
    EASING["ease-out-strong"],
  ),
  "dialog.exit": exit(),
  "scrim.enter": enter({ opacity: 0 }, DURATION["duration-base"], EASING["ease-standard"]),
  "panel.enter": enter(
    { opacity: 0, transform: "translateX(100%)" },
    DURATION["duration-base"],
    EASING["ease-in-out-sharp"],
  ),
  "panel.exit": exit("translateX(100%)"),
  "content.swap": Object.freeze({
    keyframes: Object.freeze([
      { opacity: 0, filter: `blur(${BLUR_TOKENS["blur-swap"]}px)` },
      { opacity: 1, filter: "none" },
    ]),
    duration: DURATION["duration-swap"],
    easing: EASING["ease-standard"],
    reduced: AT_ONCE,
  }),
  "indicator.move": move(DURATION["duration-base"], EASING["ease-standard"]),
  "cascade.item": enter(
    { opacity: 0, transform: `translateY(${FAR})` },
    DURATION["duration-entrance"],
    EASING["ease-out-strong"],
  ),
  "row.add": Object.freeze({
    ...enter(
      { opacity: 0, transform: `translateY(-${NEAR})` },
      DURATION["duration-base"],
      EASING["ease-out-strong"],
    ),
    reduced: AT_ONCE,
  }),
  "row.remove": exit(),
  "row.move": move(DURATION["duration-base"], EASING["ease-out-soft"]),
  "header.form": move(DURATION["duration-fast"], EASING["ease-standard"]),
  "island.enter": enter(
    { opacity: 0, transform: `translateY(-${NEAR})` },
    DURATION["duration-base"],
    EASING["ease-out-strong"],
  ),
  "island.exit": exit(`translateY(-${NEAR})`),
  "island.pulse": ISLAND_PULSE,
  // A collapsed card's peek grows from its header (#1875, note.md section 11).
  "peek.enter": enter(
    { opacity: 0, transform: `scale(${SCALE["scale-menu-enter"]})` },
    DURATION["duration-base"],
    EASING["ease-out-strong"],
  ),
  "outline.enter": crossFade(0, 1),
  "outline.exit": crossFade(1, 0),
  "header.actions": Object.freeze({
    keyframes: Object.freeze([{ opacity: 0 }, { opacity: 1 }]),
    duration: DURATION["duration-fast"],
    easing: EASING["ease-standard"],
    reduced: FADE_IN,
  }),
});

/**
 * True when `kind` is a named motion. Inherited names such as `constructor` are not.
 */
export function isMotionKind(kind: unknown): kind is MotionKind {
  return typeof kind === "string" && Object.hasOwn(MOTIONS, kind);
}

/**
 * The full specification of a named motion, refused by name when there is no motion of that name.
 */
export function motion(kind: MotionKind): MotionSpecification {
  // A caller's value can be anything at run time, whatever its type says.
  const name: unknown = kind;
  if (!isMotionKind(name)) {
    throw new ArgumentError({ message: "there is no motion of that name", part: "page" });
  }
  return MOTIONS[name];
}
