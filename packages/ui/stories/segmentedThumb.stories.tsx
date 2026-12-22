/**
 * @module
 * The segmented control's one sliding thumb (design specification 4.7 and the motion table's
 * "Segmented thumb", #1711), in light and dark: it is under the chosen item from the first frame,
 * to the hundredth of a pixel and in the item's own size, wherever the control sits (in a
 * positioned ancestor, or in one that is still scaling in, as a dialog or a menu is); it slides to
 * the item that is chosen over `duration-base` on `ease-standard`; it follows Left, Right, Home and
 * End and never sits on a disabled item; the chosen item shows only its focus ring over it; a page
 * turned right to left puts the order and the thumb the other way; and with Reduce motion on it
 * jumps. The pressed look of an item is in `Kit/States` ("Segment"). Story files import only their
 * own package and the harness (ADR-0020).
 */
import { type ReactNode, useState } from "react";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { DURATION, motionPolicy } from "../motion.ts";

/**
 * A story's arguments: which scene the control is drawn in.
 */
interface ThumbArgs {
  readonly scene: "plain" | "positioned" | "scaling";
}

/**
 * How far, in pixels, the thumb may be from the item it sits under, in any side.
 */
const REST_TOLERANCE = 0.02;

/**
 * One control, chosen by the person: three items, the last disabled, in the variant asked.
 */
function Choice(props: { readonly variant: "pill" | "nav"; readonly label: string }): ReactNode {
  const [value, setValue] = useState("list");
  return (
    <Nui.SegmentedControl
      label={props.label}
      variant={props.variant}
      size="sm"
      value={value}
      onValueChange={setValue}
      items={[
        { label: "List", value: "list", icon: "list" },
        { label: "Thumbnails", value: "thumbnails", icon: "layout-grid" },
        { label: "Table", value: "table", icon: "table", disabled: true },
      ]}
    />
  );
}

/**
 * The scenes: both variants on the page; one control inside a positioned ancestor and away from
 * its corner (a panel's body); one in an ancestor held halfway through a scale-in, as a dialog's or a menu's enter, which
 * a play lets finish.
 */
function Scene(props: ThumbArgs): ReactNode {
  if (props.scene === "positioned") {
    return (
      <div data-scene="positioned" style={{ position: "absolute", left: 120, top: 80 }}>
        <div data-control="pill" style={{ padding: 24 }}>
          <Choice variant="pill" label="Show frames as" />
        </div>
      </div>
    );
  }
  if (props.scene === "scaling") {
    return (
      <>
        <style>{"@keyframes nui-story-scale-in { from { transform: scale(0.5); } }"}</style>
        <div
          data-scene="scaling"
          style={{
            width: "max-content",
            transformOrigin: "top left",
            animation: "nui-story-scale-in 400ms linear both paused",
            animationDelay: "-200ms",
          }}
        >
          <div data-control="pill">
            <Choice variant="pill" label="Show frames as" />
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <div data-control="pill">
        <Choice variant="pill" label="Show frames as" />
      </div>
      <div data-control="nav" style={{ marginTop: 24 }}>
        <Choice variant="nav" label="Navigate" />
      </div>
    </>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<ThumbArgs> = {
  title: "Kit/Segmented thumb",
  render: (args) => (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Segmented thumb</h1>
      <Scene {...args} />
    </div>
  ),
  args: { scene: "plain" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The control of one variant.
 */
function controlOf(root: HTMLElement, variant: "pill" | "nav"): HTMLElement {
  return expectDefined(
    root.querySelector<HTMLElement>(`[data-control='${variant}'] .nui-segmented-control`) ??
      undefined,
    `the ${variant} control`,
  );
}

/**
 * The control's thumb.
 */
function thumbOf(control: HTMLElement): HTMLElement {
  return expectDefined(
    control.querySelector<HTMLElement>(".nui-segmented-control__thumb") ?? undefined,
    "the thumb",
  );
}

/**
 * The control's item with `label`.
 */
function itemOf(control: HTMLElement, label: string): HTMLButtonElement {
  const item = [...control.querySelectorAll<HTMLButtonElement>(".nui-segmented-control__item")]
    .find((candidate) => candidate.textContent?.includes(label) === true);
  return expectDefined(item, `the ${label} item`);
}

/**
 * The control's chosen item.
 */
function chosenOf(control: HTMLElement): HTMLElement {
  return expectDefined(
    control.querySelector<HTMLElement>(".nui-segmented-control__item[data-state='active']") ??
      undefined,
    "the chosen item",
  );
}

/**
 * How far the thumb is from the chosen item, per side, in pixels, as the page draws both: left,
 * top, width and height.
 */
function gaps(control: HTMLElement): readonly number[] {
  const thumb = thumbOf(control).getBoundingClientRect();
  const item = chosenOf(control).getBoundingClientRect();
  return [
    Math.abs(thumb.left - item.left),
    Math.abs(thumb.top - item.top),
    Math.abs(thumb.width - item.width),
    Math.abs(thumb.height - item.height),
  ];
}

/**
 * Whether the thumb is under the chosen item in place and in size.
 */
function underChosen(control: HTMLElement): boolean {
  return gaps(control).every((gap) => gap <= REST_TOLERANCE);
}

/**
 * Presses the item with `label` and waits until the page has chosen it, so the slide that follows
 * is the thumb's own.
 */
async function choose(control: HTMLElement, label: string): Promise<void> {
  itemOf(control, label).click();
  await waitUntil(
    () => chosenOf(control).textContent?.includes(label) === true,
    `${label} chosen`,
  );
}

/**
 * Waits one animation frame.
 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Waits until the thumb rests under the chosen item, answering how many frames it took and how
 * many of them showed it between the two places.
 */
async function slideOf(
  control: HTMLElement,
): Promise<{ frames: number; between: number; slowest: number }> {
  const start = performance.now();
  const from = thumbOf(control).getBoundingClientRect().left;
  let frames = 0;
  let between = 0;
  let slowest = 0;
  while (!underChosen(control)) {
    expectTrue(performance.now() - start < 3000, "the thumb comes to rest");
    const before = performance.now();
    await nextFrame();
    slowest = Math.max(slowest, performance.now() - before);
    frames += 1;
    if (Math.abs(thumbOf(control).getBoundingClientRect().left - from) > REST_TOLERANCE) {
      between += 1;
    }
  }
  return { frames, between, slowest };
}

/**
 * The thumb's transition duration in milliseconds, as the page computes it.
 */
function transitionMilliseconds(thumb: HTMLElement): number {
  const first = getComputedStyle(thumb).transitionDuration.split(",")[0]?.trim() ?? "0s";
  return first.endsWith("ms") ? parseFloat(first) : parseFloat(first) * 1000;
}

/**
 * The kit's one focus ring on a card, as the page computes it: a `focus-ring-gap` of the card, then
 * a `focus-ring-width` of `ring`, outside the control.
 */
function oneFocusRing(): string {
  const probe = document.createElement("span");
  probe.style.boxShadow = "0 0 0 var(--focus-ring-gap) var(--card), " +
    "0 0 0 calc(var(--focus-ring-gap) + var(--focus-ring-width)) var(--ring)";
  document.body.append(probe);
  const ring = getComputedStyle(probe).boxShadow;
  probe.remove();
  return ring;
}

/**
 * Sends a key to what holds the keyboard, as the page would hear it.
 */
function press(key: string): void {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

/**
 * Both controls have their thumb under the chosen item on the first frame, in place at once, and in
 * place and size once it settles (the first measure can come before the fonts do), behind the items
 * and out of the reading order.
 */
export const ThumbRests: Story<ThumbArgs> = {
  name: "Thumb rests under the chosen item",
  play: async (context: PlayContext<ThumbArgs>) => {
    for (const variant of ["pill", "nav"] as const) {
      const control = controlOf(context.canvasElement, variant);
      const thumb = thumbOf(control);
      // The first frame: the place is right, so a thumb measured against the wrong parent is caught.
      const [left, top] = gaps(control);
      expectTrue(
        (left ?? 1) <= REST_TOLERANCE && (top ?? 1) <= REST_TOLERANCE,
        `${variant}: the thumb is in place on the first frame`,
      );
      await slideOf(control);
      expectTrue(underChosen(control), `${variant}: the thumb is the chosen item's size and place`);
      expectTrue(thumb.getAttribute("aria-hidden") === "true", `${variant}: hidden from readers`);
      expectTrue(
        getComputedStyle(thumb).zIndex === "0" &&
          getComputedStyle(chosenOf(control)).zIndex === "1",
        `${variant}: the item draws over the thumb`,
      );
    }
  },
};

/**
 * In an ancestor placed away from the page's corner the thumb is in place on the first frame: it is
 * measured against the control, which is its positioned parent from the first draw.
 */
export const ThumbInPositionedAncestor: Story<ThumbArgs> = {
  name: "Thumb in a positioned ancestor",
  args: { scene: "positioned" },
  play: (context: PlayContext<ThumbArgs>) => {
    const control = controlOf(context.canvasElement, "pill");
    const [left, top] = gaps(control);
    expectTrue(
      (left ?? 1) <= REST_TOLERANCE && (top ?? 1) <= REST_TOLERANCE,
      `in place on the first frame, off by ${left} and ${top}`,
    );
    return Promise.resolve();
  },
};

/**
 * A control that mounts while its ancestor is still scaling in (a dialog's or a menu's enter) is
 * measured in layout pixels: the thumb matches the item while the ancestor is at half scale and
 * after the scale has run out, with no new measure in between.
 */
export const ThumbInScalingAncestor: Story<ThumbArgs> = {
  name: "Thumb mounted mid-scale",
  args: { scene: "scaling" },
  play: async (context: PlayContext<ThumbArgs>) => {
    const scene = expectDefined(
      context.canvasElement.querySelector<HTMLElement>("[data-scene='scaling']") ?? undefined,
      "the scaling ancestor",
    );
    const control = controlOf(context.canvasElement, "pill");
    const scale = scene.getBoundingClientRect().width / parseFloat(getComputedStyle(scene).width);
    expectTrue(scale > 0.7 && scale < 0.8, `the ancestor is part way in, at ${scale}`);
    expectTrue(underChosen(control), `at ${scale} the thumb is under the item: ${gaps(control)}`);
    const animation = expectDefined(scene.getAnimations()[0], "the scale-in");
    animation.play();
    await animation.finished;
    expectTrue(underChosen(control), `at rest the thumb is under the item: ${gaps(control)}`);
    const rest = scene.getBoundingClientRect().width / parseFloat(getComputedStyle(scene).width);
    expectTrue(Math.abs(rest - 1) < 0.001, "the ancestor is at full scale");
  },
};

/**
 * Choosing another item slides the thumb there over `duration-base`: it is seen between the two
 * places, comes to rest under the new item in its size, and the old item's own fill never shows.
 */
export const ThumbSlides: Story<ThumbArgs> = {
  name: "Thumb slides to the chosen item",
  play: async (context: PlayContext<ThumbArgs>) => {
    for (const variant of ["pill", "nav"] as const) {
      const control = controlOf(context.canvasElement, variant);
      expectTrue(
        transitionMilliseconds(thumbOf(control)) === DURATION["duration-base"],
        `${variant}: the slide lasts duration-base`,
      );
      await slideOf(control);
      // The transition itself is heard, so a slow machine whose frames are longer than the slide
      // (a hosted runner drawing in software) still proves the thumb slides and does not jump.
      let transitions = 0;
      const count = (): void => void (transitions += 1);
      thumbOf(control).addEventListener("transitionrun", count);
      await choose(control, "Thumbnails");
      const slide = await slideOf(control);
      thumbOf(control).removeEventListener("transitionrun", count);
      expectTrue(transitions > 0, `${variant}: the thumb runs a transition to the new place`);
      // Frames that fit inside the slide, at most two; none are asked of frames longer than it.
      const fitting = Math.floor(DURATION["duration-base"] / Math.max(slide.slowest, 1)) - 1;
      expectTrue(
        slide.between >= Math.max(0, Math.min(2, fitting)),
        `${variant}: seen between the places in ${slide.between} frames`,
      );
      expectTrue(
        getComputedStyle(chosenOf(control)).backgroundColor === "rgba(0, 0, 0, 0)",
        `${variant}: the item takes no fill of its own while the thumb is there`,
      );
      // And back, from wherever it is.
      await choose(control, "List");
      await slideOf(control);
    }
  },
};

/**
 * Right, Left, Home and End move the keyboard and the choice and the thumb follows; the disabled
 * item never takes the keyboard, the choice or the thumb; and the item that holds the keyboard
 * shows only the kit's one focus ring over the thumb, never a second chip, even while the thumb is still on
 * its way.
 */
export const ThumbFollowsTheKeys: Story<ThumbArgs> = {
  name: "Thumb follows the keys and skips a disabled item",
  play: async (context: PlayContext<ThumbArgs>) => {
    const control = controlOf(context.canvasElement, "pill");
    const list = itemOf(control, "List");
    const thumbnails = itemOf(control, "Thumbnails");
    const table = itemOf(control, "Table");
    expectTrue(table.disabled, "Table is disabled");
    await slideOf(control);
    list.focus();
    expectTrue(document.activeElement === list, "the keyboard is on List");
    // Each key: where the keyboard and the choice are, and that the thumb arrives under it.
    const steps: readonly (readonly [string, HTMLElement])[] = [
      ["ArrowRight", thumbnails],
      ["ArrowRight", list],
      ["ArrowLeft", thumbnails],
      ["Home", list],
      ["End", thumbnails],
    ];
    for (const [key, expected] of steps) {
      press(key);
      expectTrue(
        document.activeElement === expected,
        `${key} puts the keyboard on ${expected.textContent}`,
      );
      await waitUntil(
        () => chosenOf(control) === expected,
        `${key} chooses ${expected.textContent}`,
      );
      expectTrue(document.activeElement !== table, `${key} never lands on the disabled item`);
      // On the next frame the thumb is still on its way, and the chosen item has no chip of its own.
      await nextFrame();
      expectTrue(
        getComputedStyle(expected).backgroundColor === "rgba(0, 0, 0, 0)",
        `${key}: no fill on the chosen item`,
      );
      expectTrue(expected.matches(":focus-visible"), `${key}: the focus ring shows`);
      // Its shadow is the kit's one focus ring (a gap of the card, then the ring), read once the
      // 120 ms transition into it has ended, and never the retired inset ring or a chip's shadow.
      await Promise.allSettled(expected.getAnimations().map((animation) => animation.finished));
      expectTrue(
        getComputedStyle(expected).boxShadow === oneFocusRing(),
        `${key}: the one focus ring, got ${getComputedStyle(expected).boxShadow}`,
      );
      await slideOf(control);
    }
    expectTrue(
      Math.abs(thumbOf(control).getBoundingClientRect().left - table.getBoundingClientRect().left) >
        1,
      "the thumb never sat on Table",
    );
  },
};

/**
 * With Reduce motion on, the thumb jumps: no transition runs, and it is under the chosen item by
 * the next frame.
 */
export const ThumbJumpsReducedMotion: Story<ThumbArgs> = {
  name: "Thumb jumps, reduced motion",
  play: async (context: PlayContext<ThumbArgs>) => {
    motionPolicy.choose("on");
    try {
      for (const variant of ["pill", "nav"] as const) {
        const control = controlOf(context.canvasElement, variant);
        await slideOf(control);
        expectTrue(transitionMilliseconds(thumbOf(control)) === 0, `${variant}: no transition`);
        await choose(control, "Thumbnails");
        await nextFrame();
        await nextFrame();
        expectTrue(underChosen(control), `${variant}: under the chosen item within two frames`);
      }
    } finally {
      motionPolicy.choose("system");
    }
  },
};
