/**
 * @module
 * The pressed state, the one focus ring and the reduced motion form of every interactive kit part,
 * in light and dark (#1693, ADR-0410, design specification 2.1.11 and 2.1.12). A pressed story
 * holds the control down (`data-key-press="true"`, as a held Enter or Space marks it) and checks it takes
 * its ground's pressed fill and, for a button, a tool or a swatch, `scale-pressed`. A focus story
 * focuses it from the keyboard and checks the ring is the one outer ring: a gap, then `ring`, never
 * inset. The reduced motion stories check a press keeps its fill and drops its scale. Story files
 * import only their own package and the harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { waitFor } from "./kitPlay.ts";
import { hasInsideRing, ringDrawn } from "./kitRing.ts";
import { STATE_PARTS, type StatePart } from "./kitStateParts.tsx";

/**
 * A story's arguments: the part to draw.
 */
interface StateArgs {
  readonly part: string;
}

/**
 * Draws a part in the app's root, under headings that name it.
 */
function StateStory(props: StateArgs): ReactNode {
  const part = Object.hasOwn(STATE_PARTS, props.part) ? STATE_PARTS[props.part] : undefined;
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Kit states</h1>
      <h2 className="sr-only">{props.part}</h2>
      {part === undefined ? <p>No part named {props.part}</p> : part.draw()}
    </div>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<StateArgs> = {
  title: "Kit/States",
  render: (args) => <StateStory {...args} />,
  args: { part: "GhostButton" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The part named `name`, refused by name when no part has it.
 */
function partNamed(name: string): StatePart {
  return expectDefined(
    Object.hasOwn(STATE_PARTS, name) ? STATE_PARTS[name] : undefined,
    `a part named ${name}`,
  );
}

/**
 * The first element matching `selector` in the story, refused by name when there is none.
 */
function find(root: HTMLElement, selector: string): HTMLElement {
  return expectDefined(root.querySelector<HTMLElement>(selector) ?? undefined, selector);
}

/**
 * The color a token resolves to here, read from a probe painted in it.
 */
function tokenColor(root: HTMLElement, token: string): string {
  const probe = root.ownerDocument.createElement("span");
  probe.style.background = `var(--${token})`;
  root.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

/**
 * Holds the part's control down, then checks its fill and scale, with `reduced` the app's reduced
 * motion setting on for the check.
 */
async function checkPressed(root: HTMLElement, name: string, reduced: boolean): Promise<void> {
  const part = partNamed(name);
  const control = find(root, part.control);
  const page = root.ownerDocument.documentElement;
  if (reduced) page.setAttribute("data-reduced-motion", "");
  try {
    control.setAttribute("data-key-press", "true");
    const fill = part.pressed;
    if (fill !== undefined) {
      const want = tokenColor(root, fill);
      await waitFor(
        () => getComputedStyle(control).backgroundColor === want,
        `${name} takes ${fill} while pressed`,
      );
    }
    // A button, a tool or a swatch scales while pressed, unless motion is reduced.
    const scale = reduced || part.scales !== true ? "none" : "0.97";
    await waitFor(() => getComputedStyle(control).scale === scale, `${name} scales to ${scale}`);
  } finally {
    control.removeAttribute("data-key-press");
    page.removeAttribute("data-reduced-motion");
  }
}

/**
 * The layers of a computed `box-shadow`, split at the commas between them.
 */
const layers = (shadow: string): string[] =>
  shadow.split(/,(?![^(]*\))/).map((part) => part.trim());

/**
 * Every control shows the one focus ring: focuses the part's control from the keyboard and checks its
 * ring is the one outer ring, 2 pixels wide after a gap of 2 (#4181).
 */
async function checkFocus(
  root: HTMLElement,
  name: string,
  more?: (root: HTMLElement, control: HTMLElement) => void,
  keepFocus = false,
): Promise<void> {
  const part = partNamed(name);
  const control = find(root, part.control);
  control.focus({ focusVisible: true });
  expectTrue(control.matches(":focus"), `${name} takes focus`);
  const holder = part.ring === undefined ? control : find(root, part.ring);
  const ring = tokenColor(root, "ring");
  // Only a part named in INSIDE_RING_PARTS draws its ring inside; every other part draws the one
  // outer ring and never an inset one.
  const inside = hasInsideRing(name);
  const drawn = () => ringDrawn(layers(getComputedStyle(holder).boxShadow), ring, inside);
  await waitFor(drawn, `${name} draws the ${inside ? "inside" : "outer"} ring in ${ring}`);
  expectTrue(
    !ringDrawn(layers(getComputedStyle(holder).boxShadow), ring, !inside),
    `${name} draws no ${inside ? "outer" : "inset"} ring`,
  );
  more?.(root, control);
  // A story that keeps the focus is pictured with its ring drawn.
  if (!keepFocus) control.blur();
}

/**
 * A focused pressed toggle keeps its fill and its strong edge, and its ring is drawn outside that
 * edge, after a gap, in a color that is not the edge's, so the ring and the border read apart.
 */
function checkToggleFocus(root: HTMLElement, control: HTMLElement): void {
  const style = getComputedStyle(control);
  expectTrue(
    style.backgroundColor === tokenColor(root, "selection-soft"),
    "a focused toggle keeps the selection's soft fill",
  );
  const edge = tokenColor(root, "selection");
  expectTrue(style.borderTopColor === edge, "a focused toggle keeps its selection edge");
  // The ring shares the selection's hue, so a 2 pixel gap of the surface sets it off the edge.
  expectTrue(
    style.boxShadow.includes("0px 0px 0px 2px") && style.boxShadow.includes("0px 0px 0px 4px"),
    "a gap of 2 pixels separates the ring from the edge",
  );
  expectTrue(
    style.boxShadow !== "none" && !style.boxShadow.includes("inset"),
    "the ring is drawn outside the edge",
  );
}

/**
 * A pressed toggle at rest, and under the pointer (`data-hovered`, which the kit reads beside
 * `:hover`): the selection's soft fill with a `selection` edge and an inset ring of it, then a
 * deeper tint of the fill.
 */
async function checkToggle(root: HTMLElement, hovered: boolean): Promise<void> {
  const on = find(root, ".nui-button[aria-pressed='true']");
  const off = find(root, ".nui-button[aria-pressed='false']");
  const edge = tokenColor(root, "selection");
  const soft = tokenColor(root, "selection-soft");
  if (hovered) on.setAttribute("data-hovered", "true");
  try {
    await waitFor(
      () => (getComputedStyle(on).backgroundColor === soft) !== hovered,
      hovered
        ? "a pressed toggle under the pointer deepens its fill"
        : "a pressed toggle takes the soft fill",
    );
    expectTrue(getComputedStyle(on).borderTopColor === edge, "its edge is the selection color");
    expectTrue(
      getComputedStyle(on).boxShadow.includes("inset"),
      "an inset ring doubles its edge to 2 pixels",
    );
  } finally {
    on.removeAttribute("data-hovered");
  }
  // The toggle that is off keeps the outline Button's own fill and edge.
  expectTrue(
    getComputedStyle(off).backgroundColor !== getComputedStyle(on).backgroundColor || hovered,
    "the toggle that is off is not drawn as the one that is on",
  );
}

/**
 * Checks both buttons in the footer of the part `name` are set in one size, line height and weight
 * (#4181).
 */
function checkFooterType(root: HTMLElement, name: string): void {
  const set = [...root.ownerDocument.querySelectorAll(partNamed(name).control)]
    .map((button) => getComputedStyle(button))
    .map((style) => `${style.fontSize}/${style.lineHeight} ${style.fontWeight}`);
  expectTrue(set.length === 2, `the footer has two buttons, and ${set.length} were found`);
  expectTrue(
    set.every((one) => one === "14px/20px 600"),
    `both labels are 14px/20px 600, and they are ${set.join(" and ")}`,
  );
}

/**
 * Turns the part's control off, checks it is dimmed to `opacity-disabled`, and checks a press held on
 * it changes neither its fill nor its scale (design specification 2.1.7, #4181).
 */
async function checkDisabled(root: HTMLElement, name: string): Promise<void> {
  const part = partNamed(name);
  const control = find(root, part.control);
  // A form control is off by its own attribute; a row and a field's box say so in `data-disabled`.
  const dimmed = part.ring === undefined ? control : find(root, part.ring);
  const mark = dimmed.matches("button, textarea") && name !== "SidebarRow"
    ? "disabled"
    : "data-disabled";
  const look = () => {
    const style = getComputedStyle(dimmed);
    return `${style.backgroundColor} ${style.scale}`;
  };
  const token = getComputedStyle(root).getPropertyValue("--opacity-disabled").trim();
  dimmed.setAttribute(mark, "true");
  try {
    await waitFor(
      () => Number(getComputedStyle(dimmed).opacity) === Number(token),
      `${name} is dimmed to ${token} while it is off`,
    );
    const rest = look();
    control.setAttribute("data-key-press", "true");
    // Longer than the fade of a fill, so a press that did answer is seen.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expectEqual(look(), rest, `${name} does not answer a press while it is off`);
  } finally {
    control.removeAttribute("data-key-press");
    dimmed.removeAttribute(mark);
  }
}

/**
 * The pressed story of the part named `name`.
 */
function pressed(name: string, reduced = false): Story<StateArgs> {
  return {
    name: reduced ? `${name}, pressed, reduced motion` : `${name}, pressed`,
    args: { part: name },
    play: (context: PlayContext<StateArgs>) => checkPressed(context.canvasElement, name, reduced),
  };
}

/**
 * The disabled story of the part named `name`.
 */
function disabled(name: string): Story<StateArgs> {
  return {
    name: `${name}, disabled`,
    args: { part: name },
    play: (context: PlayContext<StateArgs>) => checkDisabled(context.canvasElement, name),
  };
}

/**
 * The focus story of the part named `name`.
 */
function focused(
  name: string,
  more?: (root: HTMLElement, control: HTMLElement) => void,
  keepFocus = false,
): Story<StateArgs> {
  return {
    name: `${name}, focus`,
    args: { part: name },
    play: (context: PlayContext<StateArgs>) =>
      checkFocus(context.canvasElement, name, more, keepFocus),
  };
}

/**
 * Checks the rail's island rests in the floating material and the menu and the toast are raised
 * in it: one fill, one backdrop, one radius, two shadows.
 */
async function checkMaterial(root: HTMLElement): Promise<void> {
  const fill = tokenColor(root, "material-float-fill");
  // A menu is its own shell at radius-menu 20 (ADR-0429); the island and the toast are at radius-island 16.
  const parts: readonly [string, string, string][] = [
    [".nui-toolbar", "--shadow-float", "16px"],
    [".nui-menu", "--shadow-float-raised", "20px"],
    [".nui-toast", "--shadow-float-raised", "16px"],
  ];
  for (const [selector, shadow, radius] of parts) {
    const surface = getComputedStyle(find(root, selector));
    await waitFor(() => surface.backgroundColor === fill, `${selector} takes the material's fill`);
    expectTrue(
      surface.backdropFilter.includes("saturate(4)"),
      `${selector} saturates its backdrop`,
    );
    expectTrue(surface.borderTopLeftRadius === radius, `${selector} takes its radius, ${radius}`);
    const probe = root.ownerDocument.createElement("span");
    probe.style.boxShadow = `var(${shadow})`;
    root.append(probe);
    const want = getComputedStyle(probe).boxShadow;
    probe.remove();
    expectTrue(surface.boxShadow === want, `${selector} takes ${shadow}`);
  }
}

/**
 * The floating material on the rail's island, a menu and a toast.
 */
export const FloatingMaterial: Story<StateArgs> = {
  name: "Floating material",
  args: { part: "FloatingMaterial" },
  play: (context: PlayContext<StateArgs>) => checkMaterial(context.canvasElement),
};

export const GhostButtonPressed = pressed("GhostButton");
export const GhostButtonPressedReducedMotion = pressed("GhostButton", true);
export const GhostButtonFocus = focused("GhostButton");
export const OutlineButtonPressed = pressed("OutlineButton");
export const OutlineButtonPressedReducedMotion = pressed("OutlineButton", true);
export const OutlineButtonFocus = focused("OutlineButton");
export const ToggleButtonOn: Story<StateArgs> = {
  name: "ToggleButton, on",
  args: { part: "ToggleButton" },
  play: (context: PlayContext<StateArgs>) => checkToggle(context.canvasElement, false),
};
export const ToggleButtonOnHover: Story<StateArgs> = {
  name: "ToggleButton, on, hover",
  args: { part: "ToggleButton" },
  play: (context: PlayContext<StateArgs>) => checkToggle(context.canvasElement, true),
};
export const ToggleButtonFocus = focused("ToggleButton", checkToggleFocus, true);
export const PrimaryButtonPressed = pressed("PrimaryButton");
export const PrimaryButtonPressedReducedMotion = pressed("PrimaryButton", true);
export const PrimaryButtonFocus = focused("PrimaryButton");
export const GroundButtonPressed = pressed("GroundButton");
export const GroundButtonPressedReducedMotion = pressed("GroundButton", true);
export const GroundButtonFocus = focused("GroundButton");
export const ToolPressed = pressed("Tool");
export const ToolPressedReducedMotion = pressed("Tool", true);
export const ToolFocus = focused("Tool");
export const ArmedToolPressed = pressed("ArmedTool");
export const ArmedToolPressedReducedMotion = pressed("ArmedTool", true);
export const ArmedToolFocus = focused("ArmedTool");
export const MenuRowPressed = pressed("MenuRow");
export const SidebarRowPressed = pressed("SidebarRow");
export const SidebarRowFocus = focused("SidebarRow");
export const CurrentSidebarRowPressed = pressed("CurrentSidebarRow");
export const CurrentSidebarRowFocus = focused("CurrentSidebarRow");
export const FlyoutRowPressed = pressed("FlyoutRow");
export const FlyoutRowFocus = focused("FlyoutRow");
export const CurrentFlyoutRowPressed = pressed("CurrentFlyoutRow");
export const CurrentFlyoutRowFocus = focused("CurrentFlyoutRow");
export const FlyoutTilePressed = pressed("FlyoutTile");
export const FlyoutTileFocus = focused("FlyoutTile");
export const StickyFlyoutRowPressed = pressed("StickyFlyoutRow");
export const StickyFlyoutRowFocus = focused("StickyFlyoutRow");
export const SelectTriggerPressed = pressed("SelectTrigger");
export const SelectTriggerFocus = focused("SelectTrigger");
export const DialogFooterPressed = pressed("DialogFooter");
export const DialogFooterPressedReducedMotion = pressed("DialogFooter", true);
export const DialogFooterFocus = focused("DialogFooter");
export const DialogFooterType: Story<StateArgs> = {
  name: "A dialog footer is set in one style",
  args: { part: "DialogFooter" },
  play: (context: PlayContext<StateArgs>) => {
    checkFooterType(context.canvasElement, "DialogFooter");
    return Promise.resolve();
  },
};
export const SheetFooterPressed = pressed("SheetFooter");
export const SheetFooterPressedReducedMotion = pressed("SheetFooter", true);
export const SheetFooterFocus = focused("SheetFooter");
export const SheetFooterType: Story<StateArgs> = {
  name: "A side sheet footer is set in one style",
  args: { part: "SheetFooter" },
  play: (context: PlayContext<StateArgs>) => {
    checkFooterType(context.canvasElement, "SheetFooter");
    return Promise.resolve();
  },
};
export const SidePanelButtonPressed = pressed("SidePanelButton");
export const SidePanelButtonPressedReducedMotion = pressed("SidePanelButton", true);
export const SidePanelButtonFocus = focused("SidePanelButton");
export const SegmentPressed = pressed("Segment");
export const SegmentFocus = focused("Segment");
export const TabPressed = pressed("Tab");
export const TabFocus = focused("Tab");
export const IconCellPressed = pressed("IconCell");
export const IconCellPressedReducedMotion = pressed("IconCell", true);
export const IconCellFocus = focused("IconCell");
export const ToneSwatchPressed = pressed("ToneSwatch");
export const ToneSwatchPressedReducedMotion = pressed("ToneSwatch", true);
export const ToneSwatchFocus = focused("ToneSwatch");
export const CheckboxFocus = focused("Checkbox");
export const SwitchFocus = focused("Switch");
export const InputFocus = focused("Input");
export const TextareaFocus = focused("Textarea");
export const CopyFieldFocus = focused("CopyField");
export const CaptionButtonFocus = focused("CaptionButton");
export const InputDisabled = disabled("Input");
export const TextareaDisabled = disabled("Textarea");
export const SelectTriggerDisabled = disabled("SelectTrigger");
export const SwitchDisabled = disabled("Switch");
export const CheckboxDisabled = disabled("Checkbox");
export const SegmentDisabled = disabled("Segment");
export const TabDisabled = disabled("Tab");
export const SidebarRowDisabled = disabled("SidebarRow");
