/**
 * @module
 * The motion policy on a menu (design specification 5.4, ADR-0412), in light and dark: a menu
 * enters from its anchor over `duration-slow` on `ease-out-expo`; with Reduce motion on it fades in
 * over `duration-fast` and the page's root carries `data-reduced-motion`; an exit that interrupts
 * the enter starts from where the enter is. Story files import only their own package and the
 * harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { animateSurface, DURATION, motionPolicy, REDUCED_MOTION_ATTRIBUTE } from "../motion.ts";
import { nothing } from "./kitPlay.ts";

/**
 * A story's arguments: none.
 */
type MotionArgs = Record<string, never>;

/**
 * A menu in the app's root, for the motions to run on.
 */
function MotionStory(): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Motion</h1>
      <Nui.Menu
        label="Board"
        autoFocus={false}
        items={[{ label: "Add note", value: "note" }, { label: "Export board", value: "export" }]}
        onSelect={nothing}
        onClose={nothing}
      />
    </div>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<MotionArgs> = {
  title: "Kit/Motion",
  render: () => <MotionStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The menu the story draws.
 */
function menuOf(root: HTMLElement): HTMLElement {
  return expectDefined(root.querySelector<HTMLElement>(".nui-menu") ?? undefined, "a menu");
}

/**
 * The animations the motion API started on `element`. The kit's menu also draws its own CSS enter
 * (`nui-menu-enter`) when it mounts, which the motion API neither starts nor stops, so it is left
 * out here.
 */
function scriptedAnimations(element: HTMLElement): Animation[] {
  return element.getAnimations().filter((animation) => !(animation instanceof CSSAnimation));
}

/**
 * The timing of the one animation the motion API runs on `element`.
 */
function runningTiming(element: HTMLElement): ComputedEffectTiming {
  const [animation] = scriptedAnimations(element);
  return expectDefined(animation?.effect?.getComputedTiming(), "a running animation");
}

/**
 * A menu enters from its anchor over `duration-slow`, and an exit interrupting it starts at once.
 */
export const MenuEnter: Story<MotionArgs> = {
  name: "Menu enters, then an exit interrupts it",
  play: async (context: PlayContext<MotionArgs>) => {
    const menu = menuOf(context.canvasElement);
    void animateSurface(menu, "menu.enter", { origin: "top left" });
    expectTrue(runningTiming(menu).duration === DURATION["duration-slow"], "the enter is slow");
    // The kit's own CSS enter is expected beside the scripted one: the menu draws it when it
    // mounts. The scripted motions run after it in the effect stack, so they win on a property
    // both set; the checks below hold that it is the only CSS animation and that no scripted
    // one is left running once the exit is over.
    const css = menu.getAnimations().filter((animation) => animation instanceof CSSAnimation);
    const kitEnter = css[0];
    expectTrue(
      css.length === 1 && kitEnter instanceof CSSAnimation &&
        kitEnter.animationName === "nui-menu-enter",
      "the kit's own enter, nui-menu-enter, is the one CSS animation on the menu",
    );
    const leaving = animateSurface(menu, "menu.exit");
    expectTrue(scriptedAnimations(menu).length === 1, "the exit replaces the enter");
    expectTrue(runningTiming(menu).duration === DURATION["duration-swap"], "the exit is swap");
    await leaving;
    expectTrue(
      scriptedAnimations(menu).every((animation) => animation.playState === "finished"),
      "no scripted animation is still running once the exit is over",
    );
    // It opens again, so the picture shows the menu where it rests.
    await animateSurface(menu, "menu.enter");
  },
};

/**
 * With Reduce motion on, the menu fades in over `duration-fast` and the root is marked; the next
 * motion follows the setting with no reload.
 */
export const MenuEnterReducedMotion: Story<MotionArgs> = {
  name: "Menu enters, reduced motion",
  play: async (context: PlayContext<MotionArgs>) => {
    const menu = menuOf(context.canvasElement);
    const root = menu.ownerDocument.documentElement;
    motionPolicy.choose("on");
    try {
      expectTrue(root.hasAttribute(REDUCED_MOTION_ATTRIBUTE), "the root says motion is reduced");
      const entering = animateSurface(menu, "menu.enter");
      expectTrue(runningTiming(menu).duration === DURATION["duration-fast"], "it fades in fast");
      await entering;
      await animateSurface(menu, "menu.exit");
      await animateSurface(menu, "menu.enter");
    } finally {
      motionPolicy.choose("system");
    }
    expectTrue(!root.hasAttribute(REDUCED_MOTION_ATTRIBUTE), "back on the system's answer");
  },
};
