/**
 * @module
 * Every named motion under Reduce motion, in light and dark (design specification 5.4 and 6.3,
 * ADR-0412, issue 1749). One story for each kind of the kit's motion table that no other story
 * plays reduced: the page's setting is turned on, the kind runs on a surface, and the story
 * checks the reduced form of the table. An enter fades in over `duration-fast` and ends at its rest
 * state; an exit, an indicator, a layout move or a pulse ends at once with no animation running; no
 * reduced form moves or filters the surface, and the root says motion is reduced while it runs.
 * Story files import only their own package and the harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  animateSurface,
  DURATION,
  motion,
  type MotionFrame,
  type MotionKind,
  motionPolicy,
  REDUCED_MOTION_ATTRIBUTE,
} from "../motion.ts";

/**
 * A story's arguments: the motion kind to run.
 */
interface KindArgs {
  readonly kind: MotionKind;
}

/**
 * The start a move gives `animateSurface`: the surface's old place, as a transform from its new one.
 */
const MOVE_FROM: MotionFrame = Object.freeze({ transform: "translate(48px, 0px)" });

/**
 * The kinds that move from an old place, so the run gives them where they started.
 */
const MOVES: ReadonlySet<MotionKind> = new Set<MotionKind>([
  "toolbar.glide",
  "indicator.move",
  "row.move",
  "header.form",
]);

/**
 * A surface to run the motion on, named by the kind, in the app's root.
 */
function KindStory(props: KindArgs): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Reduced motion</h1>
      <div
        data-motion-surface
        className="text-body"
        style={{
          width: 320,
          padding: "var(--space-4)",
          background: "var(--card)",
          color: "var(--card-foreground)",
          borderRadius: "var(--radius-island)",
          boxShadow: "var(--shadow-float)",
        }}
      >
        <strong>{props.kind}</strong>
        <p style={{ margin: 0, color: "var(--muted-foreground)" }}>Runs with Reduce motion on.</p>
      </div>
    </div>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<KindArgs> = {
  title: "Kit/Reduced motion",
  render: (args) => <KindStory {...args} />,
  args: { kind: "menu.exit" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The surface the story runs the motion on.
 */
function surfaceOf(root: HTMLElement): HTMLElement {
  return expectDefined(
    root.querySelector<HTMLElement>("[data-motion-surface]") ?? undefined,
    "the motion surface",
  );
}

/**
 * Checks that no frame of a reduced form moves or filters the surface: it fades or it is at once.
 */
function expectOpacityOnly(kind: MotionKind): void {
  for (const frame of motion(kind).reduced.keyframes) {
    expectTrue(
      frame.transform === undefined && frame.filter === undefined,
      `${kind} reduced form changes only opacity`,
    );
  }
}

/**
 * Runs `kind` on the story's surface with Reduce motion on and checks the reduced form: a fade over
 * `duration-fast` that ends at the rest state, or the end state at once with nothing running.
 */
async function checkReduced(root: HTMLElement, kind: MotionKind): Promise<void> {
  const surface = surfaceOf(root);
  const page = surface.ownerDocument.documentElement;
  const reduced = motion(kind).reduced;
  const fades = reduced.duration > 0 && reduced.keyframes.length > 0;
  expectOpacityOnly(kind);
  motionPolicy.choose("on");
  try {
    expectTrue(page.hasAttribute(REDUCED_MOTION_ATTRIBUTE), "the root says motion is reduced");
    const running = animateSurface(surface, kind, MOVES.has(kind) ? { from: MOVE_FROM } : {});
    if (fades) {
      const [animation] = surface.getAnimations();
      const timing = expectDefined(animation?.effect?.getComputedTiming(), `${kind} fades`);
      expectTrue(timing.duration === DURATION["duration-fast"], `${kind} fades over fast`);
      await running;
      expectTrue(getComputedStyle(surface).opacity === "1", `${kind} ends in place`);
    } else {
      expectTrue(surface.getAnimations().length === 0, `${kind} runs no animation`);
      await running;
    }
    expectTrue(getComputedStyle(surface).transform === "none", `${kind} leaves it where it is`);
  } finally {
    surface.getAnimations().forEach((animation) => animation.cancel());
    motionPolicy.choose("system");
  }
  expectTrue(!page.hasAttribute(REDUCED_MOTION_ATTRIBUTE), "back on the system's answer");
}

/**
 * The reduced motion story of `kind`.
 */
function reducedStory(kind: MotionKind, name: string): Story<KindArgs> {
  return {
    name,
    args: { kind },
    play: (context: PlayContext<KindArgs>) => checkReduced(context.canvasElement, kind),
  };
}

export const MenuExitReducedMotion = reducedStory("menu.exit", "Menu exit, reduced motion");
export const FlyoutEnterReducedMotion = reducedStory(
  "flyout.enter",
  "Flyout enter, reduced motion",
);
export const ToolbarEnterReducedMotion = reducedStory(
  "toolbar.enter",
  "Toolbar enter, reduced motion",
);
export const ToolbarExitReducedMotion = reducedStory(
  "toolbar.exit",
  "Toolbar exit, reduced motion",
);
export const ToastEnterReducedMotion = reducedStory("toast.enter", "Toast enter, reduced motion");
export const ToastExitReducedMotion = reducedStory("toast.exit", "Toast exit, reduced motion");
export const DialogEnterReducedMotion = reducedStory(
  "dialog.enter",
  "Dialog enter, reduced motion",
);
export const DialogExitReducedMotion = reducedStory("dialog.exit", "Dialog exit, reduced motion");
export const ScrimEnterReducedMotion = reducedStory("scrim.enter", "Scrim enter, reduced motion");
export const PanelEnterReducedMotion = reducedStory("panel.enter", "Panel enter, reduced motion");
export const PanelExitReducedMotion = reducedStory("panel.exit", "Panel exit, reduced motion");
export const IndicatorMoveReducedMotion = reducedStory(
  "indicator.move",
  "Indicator move, reduced motion",
);
export const RowAddReducedMotion = reducedStory("row.add", "Row add, reduced motion");
export const RowRemoveReducedMotion = reducedStory("row.remove", "Row remove, reduced motion");
export const RowMoveReducedMotion = reducedStory("row.move", "Row move, reduced motion");
export const HeaderFormReducedMotion = reducedStory("header.form", "Header form, reduced motion");
export const HeaderActionsReducedMotion = reducedStory(
  "header.actions",
  "Header actions, reduced motion",
);
export const IslandEnterReducedMotion = reducedStory(
  "island.enter",
  "Island enter, reduced motion",
);
export const IslandExitReducedMotion = reducedStory("island.exit", "Island exit, reduced motion");
export const IslandPulseReducedMotion = reducedStory(
  "island.pulse",
  "Island pulse, reduced motion",
);
