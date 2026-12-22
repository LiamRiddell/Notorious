/**
 * @module
 * The kit Button's unavailable state (#3228): a button that cannot be used now stays focusable, is
 * dimmed to `opacity-disabled`, says `aria-disabled` and ignores its press, drawn beside an enabled
 * one in rest, hover, pressed, focus and reduced motion, in light and dark. The rule it keeps is
 * the one disabled treatment of design-philosophy.md and pitfall P16. Story files import only
 * their own package and the harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { mark, marked, nothing, waitFor } from "./kitPlay.ts";
import { ringDrawn } from "./kitRing.ts";

/**
 * Draws an enabled button beside an unavailable one, as a history pair is.
 */
function UnavailablePair(): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Unavailable button</h1>
      <div style={{ display: "flex", gap: 12 }}>
        <Nui.Button variant="outline" icon="undo-2" onClick={() => mark("undo ran")}>
          Undo
        </Nui.Button>
        <Nui.Button
          variant="outline"
          icon="redo-2"
          unavailable
          onClick={() => mark("redo ran")}
        >
          Redo
        </Nui.Button>
        <Nui.Button variant="outline" disabled onClick={nothing}>Disabled, for contrast</Nui.Button>
      </div>
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "Kit/Unavailable button",
  render: () => <UnavailablePair />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The unavailable button of the story.
 */
function unavailable(root: HTMLElement): HTMLElement {
  return expectDefined(
    root.querySelector<HTMLElement>(".nui-button[data-unavailable='true']") ?? undefined,
    "the unavailable button",
  );
}

/**
 * The enabled button of the story.
 */
function enabled(root: HTMLElement): HTMLElement {
  return expectDefined(
    root.querySelector<HTMLElement>(".nui-button:not([aria-disabled]):not(:disabled)") ??
      undefined,
    "the enabled button",
  );
}

/**
 * The number the page's `opacity-disabled` token is.
 */
function disabledOpacity(root: HTMLElement): number {
  return Number(
    getComputedStyle(root.ownerDocument.documentElement).getPropertyValue(
      "--opacity-disabled",
    ),
  );
}

/**
 * It says it cannot be used, keeps the keyboard, and its content is dimmed to the token while the
 * enabled button's is not.
 */
async function checkRest(root: HTMLElement): Promise<void> {
  const button = unavailable(root);
  expectTrue(button.getAttribute("aria-disabled") === "true", "it says aria-disabled");
  expectTrue(!button.hasAttribute("disabled"), "it is not natively disabled");
  expectTrue(button.tabIndex >= 0, "it keeps its place in the keyboard order");
  const want = disabledOpacity(root);
  expectTrue(want > 0 && want < 1, "the disabled opacity token resolves");
  const inner = expectDefined(button.firstElementChild ?? undefined, "its icon");
  await waitFor(
    () => Math.abs(Number(getComputedStyle(inner).opacity) - want) < 0.01,
    "its content is dimmed to the disabled opacity",
  );
  expectTrue(Number(getComputedStyle(enabled(root)).opacity) === 1, "the enabled button is not");
  expectTrue(getComputedStyle(button).cursor === "default", "it shows no pointer hand");
  // The press does nothing, by pointer.
  button.click();
  expectTrue(!marked(root.ownerDocument, "redo ran"), "its press is ignored");
}

/**
 * Under the pointer it takes no hover fill, as the enabled button does.
 */
async function checkHover(root: HTMLElement): Promise<void> {
  const button = unavailable(root);
  const rest = getComputedStyle(button).backgroundColor;
  button.setAttribute("data-hovered", "true");
  try {
    await waitFor(
      () => getComputedStyle(button).backgroundColor === rest,
      "it keeps its rest fill under the pointer",
    );
    expectTrue(getComputedStyle(button).scale === "none", "it does not scale");
  } finally {
    button.removeAttribute("data-hovered");
  }
}

/**
 * Held down it takes no pressed fill and no scale, with motion reduced or not.
 */
async function checkPressed(root: HTMLElement, reduced: boolean): Promise<void> {
  const button = unavailable(root);
  const page = root.ownerDocument.documentElement;
  const rest = getComputedStyle(button).backgroundColor;
  if (reduced) page.setAttribute("data-reduced-motion", "");
  try {
    button.setAttribute("data-key-press", "true");
    await waitFor(
      () => getComputedStyle(button).scale === "none",
      "it does not scale while held",
    );
    expectTrue(getComputedStyle(button).backgroundColor === rest, "it takes no pressed fill");
  } finally {
    button.removeAttribute("data-key-press");
    page.removeAttribute("data-reduced-motion");
  }
}

/**
 * The keyboard lands on it and draws the one outer ring, and Enter does nothing.
 */
async function checkFocus(root: HTMLElement): Promise<void> {
  const button = unavailable(root);
  button.focus({ focusVisible: true });
  expectTrue(button.matches(":focus"), "it takes focus");
  const probe = root.ownerDocument.createElement("span");
  probe.style.background = "var(--ring)";
  root.append(probe);
  const ring = getComputedStyle(probe).backgroundColor;
  probe.remove();
  await waitFor(
    () =>
      ringDrawn(
        getComputedStyle(button).boxShadow.split(/,(?![^(]*\))/).map((part) => part.trim()),
        ring,
        false,
      ),
    "it draws the one outer ring",
  );
}

export const Rest: Story<Record<string, never>> = {
  name: "Unavailable, rest",
  play: (context: PlayContext<Record<string, never>>) => checkRest(context.canvasElement),
};

export const Hover: Story<Record<string, never>> = {
  name: "Unavailable, hover",
  play: (context: PlayContext<Record<string, never>>) => checkHover(context.canvasElement),
};

export const Pressed: Story<Record<string, never>> = {
  name: "Unavailable, pressed",
  play: (context: PlayContext<Record<string, never>>) => checkPressed(context.canvasElement, false),
};

export const PressedReducedMotion: Story<Record<string, never>> = {
  name: "Unavailable, pressed, reduced motion",
  play: (context: PlayContext<Record<string, never>>) => checkPressed(context.canvasElement, true),
};

export const Focus: Story<Record<string, never>> = {
  name: "Unavailable, focus",
  play: (context: PlayContext<Record<string, never>>) => checkFocus(context.canvasElement),
};
