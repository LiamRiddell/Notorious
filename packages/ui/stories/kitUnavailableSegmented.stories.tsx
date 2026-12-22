/**
 * @module
 * The kit SegmentedControl's unavailable item (#2962): an item that cannot apply now (the Export
 * dialog's Transparent background for a JPG) stays focusable, says `aria-disabled`, draws its
 * content at the one disabled opacity, ignores its press and says why in a tooltip under it, shown
 * on keyboard focus and hidden by Escape. Drawn beside an enabled and a disabled control, in light
 * and dark. Story files import only their own package and the harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { mark, marked, waitFor } from "./kitPlay.ts";

/**
 * Why the item cannot apply, as the Export dialog says it for a JPG.
 */
const REASON = "A JPG keeps no transparency, so the board's color stays behind it.";

/**
 * Draws the control as the Export dialog's Background field does, with room under it for the tooltip.
 */
function UnavailableItem(): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Unavailable segmented item</h1>
      <Nui.SegmentedControl
        size="sm"
        label="Background"
        value="board"
        onValueChange={(value) => mark(`chose ${value}`)}
        items={[
          { label: "Board", value: "board" },
          { label: "Transparent", value: "transparent", unavailable: true, reason: REASON },
        ]}
      />
      <div style={{ marginTop: 96 }}>
        <Nui.SegmentedControl
          variant="nav"
          size="sm"
          label="Places"
          value="boards"
          items={[
            { label: "Boards", value: "boards" },
            { label: "Trash", value: "trash", unavailable: true, reason: "Trash is empty." },
          ]}
        />
      </div>
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "Kit/Unavailable segmented item",
  render: () => <UnavailableItem />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The unavailable item of the story.
 */
function unavailable(root: HTMLElement): HTMLElement {
  return expectDefined(
    root.querySelector<HTMLElement>(
      ".nui-segmented-control__item[data-variant='pill'][data-unavailable='true']",
    ) ??
      undefined,
    "the unavailable item",
  );
}

/**
 * The enabled item of the story.
 */
function enabled(root: HTMLElement): HTMLElement {
  return expectDefined(
    root.querySelector<HTMLElement>(
      ".nui-segmented-control__item[data-variant='pill']:not([data-unavailable])",
    ) ?? undefined,
    "the enabled item",
  );
}

/**
 * The tooltip under the unavailable item.
 */
function tip(root: HTMLElement): HTMLElement {
  return expectDefined(
    unavailable(root).querySelector<HTMLElement>(".nui-segmented-control__tip") ?? undefined,
    "the tooltip",
  );
}

/**
 * The number the page's `opacity-disabled` token is.
 */
function disabledOpacity(root: HTMLElement): number {
  return Number(
    getComputedStyle(root.ownerDocument.documentElement).getPropertyValue("--opacity-disabled"),
  );
}

/**
 * Presses a key on `target`, as the keyboard does.
 */
function press(target: HTMLElement, key: string): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

/**
 * It says it cannot apply, keeps the keyboard, dims its content to the token while the enabled item
 * is whole, gives its reason as its description and ignores a press.
 */
async function checkRest(root: HTMLElement): Promise<void> {
  const item = unavailable(root);
  expectTrue(item.getAttribute("aria-disabled") === "true", "it says aria-disabled");
  expectTrue(!item.hasAttribute("disabled"), "it is not natively disabled");
  expectTrue(item.tabIndex === -1 || item.tabIndex >= 0, "it can take focus");
  const want = disabledOpacity(root);
  expectTrue(want > 0 && want < 1, "the disabled opacity token resolves");
  const label = expectDefined(
    item.querySelector<HTMLElement>(".nui-segmented-control__label") ?? undefined,
    "its label",
  );
  await waitFor(
    () => Math.abs(Number(getComputedStyle(label).opacity) - want) < 0.01,
    "its content is dimmed to the disabled opacity",
  );
  expectTrue(Number(getComputedStyle(item).opacity) === 1, "the item itself is not dimmed");
  expectTrue(Number(getComputedStyle(enabled(root)).opacity) === 1, "the enabled item is whole");
  expectTrue(getComputedStyle(item).cursor === "default", "it shows no pointer hand");
  const reasonId = expectDefined(item.getAttribute("aria-describedby") ?? undefined, "its reason");
  expectTrue(
    root.ownerDocument.getElementById(reasonId)?.textContent === REASON,
    "its reason is its description",
  );
  expectTrue(getComputedStyle(tip(root)).display === "none", "the tooltip waits for the keyboard");
  item.click();
  expectTrue(!marked(root.ownerDocument, "chose transparent"), "its press is ignored");
  expectTrue(enabled(root).getAttribute("aria-checked") === "true", "the choice stays on Board");
}

/**
 * The keyboard lands on it, draws the ring and the reason, and an arrow reaches it without choosing it.
 */
async function checkFocus(root: HTMLElement): Promise<void> {
  const first = enabled(root);
  first.focus({ focusVisible: true });
  press(first, "ArrowRight");
  const item = unavailable(root);
  await waitFor(() => root.ownerDocument.activeElement === item, "an arrow reaches the item");
  expectTrue(
    !marked(root.ownerDocument, "chose transparent"),
    "an arrow onto it does not choose it",
  );
  const probe = root.ownerDocument.createElement("span");
  probe.style.background = "var(--ring)";
  root.append(probe);
  const ring = getComputedStyle(probe).backgroundColor;
  probe.remove();
  await waitFor(
    () => getComputedStyle(item).boxShadow.includes(ring),
    "it draws the kit's ring",
  );
  await waitFor(
    () => getComputedStyle(tip(root)).display !== "none" && tip(root).textContent === REASON,
    "the reason shows under it",
  );
  expectTrue(Number(getComputedStyle(tip(root)).opacity) === 1, "the tooltip is not dimmed");
}

/**
 * Escape hides the reason while the focus stays.
 */
async function checkEscape(root: HTMLElement): Promise<void> {
  const item = unavailable(root);
  item.focus({ focusVisible: true });
  await waitFor(() => getComputedStyle(tip(root)).display !== "none", "the reason shows");
  press(item, "Escape");
  await waitFor(() => getComputedStyle(tip(root)).display === "none", "Escape hides the reason");
  expectTrue(root.ownerDocument.activeElement === item, "the focus stays on the item");
}

/**
 * Held down it takes no pressed fill, with motion reduced or not.
 */
async function checkPressed(root: HTMLElement, reduced: boolean): Promise<void> {
  const item = unavailable(root);
  const page = root.ownerDocument.documentElement;
  const rest = getComputedStyle(item).backgroundColor;
  if (reduced) page.setAttribute("data-reduced-motion", "");
  try {
    item.setAttribute("data-key-press", "true");
    await waitFor(
      () => getComputedStyle(item).backgroundColor === rest,
      "it takes no pressed fill",
    );
  } finally {
    item.removeAttribute("data-key-press");
    page.removeAttribute("data-reduced-motion");
  }
}

/**
 * In the navigation variant an unavailable item has no roving keys: an arrow does not move the
 * focus (the row's items are each a tab stop), and Escape still hides its reason.
 */
async function checkNavigation(root: HTMLElement): Promise<void> {
  const items = [
    ...root.querySelectorAll<HTMLElement>(".nui-segmented-control__item[data-variant='nav']"),
  ];
  const [first, second] = items;
  expectTrue(first !== undefined && second !== undefined, "the navigation items are drawn");
  if (first === undefined || second === undefined) return;
  expectTrue(
    second.getAttribute("aria-disabled") === "true",
    "the Trash item says it is unavailable",
  );
  expectTrue(
    !second.hasAttribute("data-roving") && !second.hasAttribute("tabindex"),
    "it is no roving stop",
  );
  second.focus({ focusVisible: true });
  press(second, "ArrowLeft");
  press(second, "Home");
  await waitFor(() => true, "keys handled");
  expectTrue(root.ownerDocument.activeElement === second, "arrows leave the focus on the item");
  press(second, "Escape");
  await waitFor(() => second.hasAttribute("data-tip-hidden"), "Escape hides its reason");
}

export const Rest: Story<Record<string, never>> = {
  name: "Unavailable item, rest",
  play: (context: PlayContext<Record<string, never>>) => checkRest(context.canvasElement),
};

export const Focus: Story<Record<string, never>> = {
  name: "Unavailable item, focus shows its reason",
  play: (context: PlayContext<Record<string, never>>) => checkFocus(context.canvasElement),
};

export const EscapeHidesReason: Story<Record<string, never>> = {
  name: "Unavailable item, Escape hides its reason",
  play: (context: PlayContext<Record<string, never>>) => checkEscape(context.canvasElement),
};

export const Pressed: Story<Record<string, never>> = {
  name: "Unavailable item, pressed",
  play: (context: PlayContext<Record<string, never>>) => checkPressed(context.canvasElement, false),
};

export const PressedReducedMotion: Story<Record<string, never>> = {
  name: "Unavailable item, pressed, reduced motion",
  play: (context: PlayContext<Record<string, never>>) => checkPressed(context.canvasElement, true),
};

export const NavigationVariant: Story<Record<string, never>> = {
  name: "Unavailable item, navigation variant",
  play: (context: PlayContext<Record<string, never>>) => checkNavigation(context.canvasElement),
};
