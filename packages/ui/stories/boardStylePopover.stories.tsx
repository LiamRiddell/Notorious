/**
 * @module
 * The style popover (#202, ADR-0076) in the reference whiteboard's shape, in every state, in both
 * themes: a border's (line styles, Thickness, Opacity reading 100%, Brand colors with + Add colors,
 * All colors), a fill's, a sticky's sixteen colors alone, a text highlight's colors (#211), a mixed
 * selection, and a custom color added with the +. The play functions use it as a person would: the
 * arrows to the swatch two along and Enter commit it once; a line style commits at once; a slider
 * moved with the keyboard previews and commits once when its key comes up; the + opens the custom
 * color field, where a hex code and Enter commit it. Story files import only their own package and
 * the harness (ADR-0020).
 */
import { NotFoundError } from "@notorious/validation/errors";
import type { ReactNode } from "react";
import { expectEqual, expectSameList, expectTrue } from "../../../storybook/harness/assertions.ts";
import { animationFrames } from "../../../storybook/harness/gestures.ts";
import {
  expectCheckedSwatchInView,
  expectPresetsUsable,
} from "../../../storybook/harness/stylePopoverChecks.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { BoardStylePopover, type BoardStylePopoverProps, type StyleChoice } from "../colors.ts";

/**
 * The story's arguments: the popover's props that change between stories, and the height the
 * story holds it to, as the context toolbar holds a popover to its room (#1320).
 */
type PopoverArgs =
  & { readonly heldTo?: number }
  & Pick<
    BoardStylePopoverProps,
    | "label"
    | "parts"
    | "palette"
    | "color"
    | "allowNone"
    | "allowCustom"
    | "line"
    | "thickness"
    | "opacity"
    | "brand"
    | "recent"
    | "autoFocus"
  >;

/**
 * What the popover reported, newest last, for the play functions.
 */
const REPORTED: string[] = [];

/**
 * A choice as one line of the report.
 */
function said(choice: StyleChoice): string {
  return `${choice.part} ${choice.value}`;
}

/**
 * The popover as the board's toolbar hangs it, on the board's ground.
 */
function PopoverStory(args: PopoverArgs): ReactNode {
  const { heldTo, ...props } = args;
  const popover = (
    <BoardStylePopover
      {...props}
      onPreview={(choice) =>
        REPORTED.push(choice === null ? "preview back" : `preview ${said(choice)}`)}
      onCommit={(choice) => REPORTED.push(`commit ${said(choice)}`)}
    />
  );
  return (
    <div className="p-6" style={{ background: "var(--canvas)", minHeight: "100vh" }}>
      {heldTo === undefined ? popover : (
        // The toolbar's popup scope: a column no taller than its room, which scrolls past it.
        <div
          data-held-to={heldTo}
          className="flex min-h-0 flex-col overflow-auto"
          style={{ maxHeight: heldTo, width: "fit-content" }}
        >
          {popover}
        </div>
      )}
    </div>
  );
}

const meta: StoryMeta<PopoverArgs> = {
  title: "Board/Style popover",
  render: (args) => <PopoverStory {...args} />,
  args: {
    label: "Border",
    parts: ["line", "thickness", "opacity", "brand", "colors"],
    palette: "board",
    color: "dark_gray",
    allowNone: true,
    allowCustom: true,
    line: "solid",
    thickness: 2,
    opacity: 1,
  },
  parameters: { layout: "fullscreen" },
};
export default meta;

/**
 * Presses a key on the element that has the keyboard, as a person's key would arrive.
 */
async function press(key: string): Promise<void> {
  const target = document.activeElement ?? document.body;
  const fields = { key, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", fields));
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(2);
}

/**
 * The popover's element.
 */
function popover(): HTMLElement {
  const found = document.querySelector("[data-color-popover]");
  expectTrue(found instanceof HTMLElement, "the style popover");
  if (!(found instanceof HTMLElement)) throw new NotFoundError({ message: "no popover" });
  return found;
}

/**
 * The keyboard opens on the color now; the arrows to the swatch two along and Enter commit it
 * once.
 */
async function arrowsAndEnter(): Promise<void> {
  await animationFrames(3);
  REPORTED.length = 0;
  const grid = popover().querySelector('[role="radiogroup"][aria-label="All colors"]');
  expectTrue(grid instanceof HTMLElement, "the All colors grid");
  const first = grid?.querySelector('[tabindex="0"]');
  expectTrue(first instanceof HTMLElement && document.activeElement === first, "focus on open");
  const swatches = [...(grid?.querySelectorAll("[data-swatch]") ?? [])];
  const start = first === null || first === undefined ? 0 : swatches.indexOf(first);
  await press("ArrowRight");
  await press("ArrowRight");
  const third = swatches[(start + 2) % swatches.length];
  expectTrue(document.activeElement === third, "the keyboard on the swatch two along");
  await press("Enter");
  const commits = REPORTED.filter((entry) => entry.startsWith("commit "));
  expectSameList(commits, [`commit color ${third?.getAttribute("data-swatch") ?? ""}`], "one");
}

/**
 * The parts drawn, top to bottom, by their headings and names.
 */
function partsInOrder(): string[] {
  const words = ["Line style", "Thickness", "Opacity", "Brand colors", "All colors"];
  const text = popover().innerHTML;
  return words.filter((word) => text.includes(word)).sort((one, other) =>
    text.indexOf(one) - text.indexOf(other)
  );
}

/**
 * A border's popover: Brand colors with + Add colors, All colors four to a row with No color
 * first, Opacity at 100%, line styles and Thickness; no hex field.
 */
export const Border: Story<PopoverArgs> = {
  name: "Border, as the reference whiteboard's",
  play: async () => {
    await animationFrames(3);
    // Brand colors lead (ADR-0182, #1708), then All colors, Opacity, Line style and Thickness, as
    // design specification 4.4.2 and `docs/product/ui/color-popover.md` draw the popover.
    expectSameList(partsInOrder(), [
      "Brand colors",
      "All colors",
      "Opacity",
      "Line style",
      "Thickness",
    ], "the parts in the specification's order");
    const readout = popover().querySelector('[data-part="opacity"] [data-readout]');
    expectEqual(readout?.textContent, "100%", "Opacity reads 100%");
    expectTrue(popover().querySelector("[data-add-colors]") !== null, "+ Add colors");
    expectTrue(popover().querySelector('[aria-label="Custom color"]') === null, "no hex field");
    const none = popover().querySelector('[data-swatch="none"]');
    expectTrue(none !== null && none.parentElement?.firstElementChild === none, "None first");
    const width = popover().getBoundingClientRect().width;
    // 216 wide, five 32 swatches to a row (K3, #1798).
    expectTrue(Math.abs(width - 216) <= 1, `the kit's card 216 wide, not ${width}`);
    REPORTED.length = 0;
    const dashed = popover().querySelector('[data-line="dashed"]');
    if (dashed instanceof HTMLElement) dashed.click();
    expectSameList(REPORTED, ["commit line dashed"], "a line style commits at once");
    await arrowsAndEnter();
  },
};

/**
 * The opacity slider from the keyboard: each key previews, its key coming up commits once.
 */
export const SliderByKeyboard: Story<PopoverArgs> = {
  name: "Opacity from the keyboard",
  args: { parts: ["opacity", "brand", "colors"], label: "Fill", color: "light_blue" },
  play: async () => {
    await animationFrames(3);
    const slider = popover().querySelector('[data-part="opacity"] input');
    expectTrue(slider instanceof HTMLInputElement, "the Opacity slider");
    if (!(slider instanceof HTMLInputElement)) return;
    slider.focus();
    REPORTED.length = 0;
    // The browser moves a range input on a key's default action; a play's key has none, so the
    // value moves as the key would move it, then the key comes up.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(slider, "90");
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    await animationFrames(2);
    slider.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowLeft", bubbles: true }));
    await animationFrames(2);
    expectSameList(REPORTED, ["preview opacity 0.9", "commit opacity 0.9"], "one commit");
    const readout = popover().querySelector('[data-part="opacity"] [data-readout]');
    expectEqual(readout?.textContent, "90%", "the readout follows");
  },
};

/**
 * A sticky's sixteen colors alone: no line, sliders, brand colors, No color or +.
 */
export const StickyColors: Story<PopoverArgs> = {
  name: "Sticky colors",
  args: {
    label: "Color",
    parts: ["colors"],
    palette: "sticky",
    color: "light_yellow",
    allowNone: false,
    allowCustom: false,
  },
  play: async () => {
    await animationFrames(3);
    expectEqual(popover().querySelectorAll("[data-swatch]").length, 16, "sixteen colors");
    expectSameList(partsInOrder(), ["All colors"], "the colors alone");
    expectTrue(popover().querySelector("[data-add-color]") === null, "no +");
    await arrowsAndEnter();
  },
};

/**
 * A shape's fill (#3455): No color and the 23 board colors, each swatch a radio button named
 * once, so a screen reader and axe tell them apart (the reference whiteboard names two swatches
 * "Green"). The runner runs axe on the story in both themes; this play holds the names it reads.
 */
export const FillSwatchNames: Story<PopoverArgs> = {
  name: "Fill colors, every swatch named once",
  args: {
    label: "Fill",
    parts: ["opacity", "colors"],
    color: "white",
    allowNone: true,
    allowCustom: false,
  },
  play: async () => {
    await animationFrames(3);
    const swatches = [...popover().querySelectorAll('[role="radio"][data-swatch]')];
    // No color, then the 23 board colors.
    expectEqual(swatches.length, 24, "No color and 23 board colors");
    const names = swatches.map((swatch) => swatch.getAttribute("aria-label") ?? "");
    expectTrue(names.every((name) => name.trim() !== ""), "every swatch has a name");
    expectEqual(
      new Set(names.map((name) => name.toLowerCase())).size,
      names.length,
      "no name twice",
    );
    expectEqual(
      swatches.filter((swatch) => swatch.getAttribute("aria-checked") === "true").length,
      1,
      "one swatch is the color now",
    );
  },
};

/**
 * A text highlight's colors (#211): No color, then the eight pale colors and yellow, no +.
 */
export const HighlightColors: Story<PopoverArgs> = {
  name: "Highlight colors",
  args: {
    label: "Highlight",
    parts: ["colors"],
    palette: "highlight",
    color: "yellow",
    allowNone: true,
    allowCustom: false,
  },
  play: async () => {
    await animationFrames(3);
    const swatches = [...popover().querySelectorAll("[data-swatch]")].map((swatch) =>
      swatch.getAttribute("data-swatch")
    );
    expectSameList(swatches, [
      "none",
      "light_yellow",
      "yellow",
      "light_orange",
      "light_pink",
      "light_violet",
      "light_blue",
      "light_cyan",
      "light_green",
    ], "No color, then the highlight colors");
    expectTrue(popover().querySelector("[data-add-color]") === null, "no +");
    await arrowsAndEnter();
  },
};

/**
 * A mixed selection: nothing checked, no style pressed, the sliders reading Mixed.
 */
export const Mixed: Story<PopoverArgs> = {
  name: "Mixed",
  args: { color: "mixed", line: "mixed", thickness: "mixed", opacity: "mixed" },
  play: async () => {
    await animationFrames(3);
    expectTrue(popover().querySelector('[aria-checked="true"]') === null, "nothing checked");
    expectTrue(popover().querySelector('[aria-pressed="true"]') === null, "no style pressed");
    const readouts = [...popover().querySelectorAll("[data-readout]")].map((element) =>
      element.textContent
    );
    expectSameList(readouts, ["Mixed", "Mixed"], "the sliders read Mixed");
    await arrowsAndEnter();
  },
};

/**
 * A custom color: the + opens the field, a hex code and Enter commit it; the board's recent
 * custom colors follow the palette.
 */
export const CustomColor: Story<PopoverArgs> = {
  name: "A custom color",
  args: { recent: ["#1a2b3c", "#f0e6d2"], color: "#1a2b3c", parts: ["brand", "colors"] },
  play: async () => {
    await animationFrames(3);
    const recent = popover().querySelector('[data-swatch="#1a2b3c"][aria-checked="true"]');
    expectTrue(recent !== null, "the custom color checked after the palette");
    const add = popover().querySelector("[data-add-color]");
    expectTrue(add instanceof HTMLElement, "the +");
    if (add instanceof HTMLElement) add.click();
    await animationFrames(3);
    const field = popover().querySelector('[aria-label="Custom color"]');
    expectTrue(field instanceof HTMLInputElement, "the custom color field");
    if (!(field instanceof HTMLInputElement)) return;
    expectTrue(document.activeElement === field, "the field takes the keyboard");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(field, "#ABC");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await animationFrames(2);
    REPORTED.length = 0;
    await press("Enter");
    expectSameList(REPORTED, ["commit color #aabbcc"], "the code read as stored");
  },
};

/**
 * The thickness's field and presets (#202): a preset previews under the pointer and sets at a
 * press; a whole 1 to 24 typed sets with Enter; anything else is outlined in red and sets nothing.
 */
export const ThicknessField: Story<PopoverArgs> = {
  name: "Thickness presets and field",
  play: async () => {
    await animationFrames(3);
    // Each preset a whole button beside the field, its pressed ground drawn (#1317).
    expectPresetsUsable(popover());
    const presets = [...popover().querySelectorAll<HTMLElement>("[data-thickness]")];
    expectSameList(presets.map((each) => each.textContent), ["1", "2", "4", "8"], "the presets");
    expectTrue(presets[1]?.getAttribute("aria-pressed") === "true", "2 pressed, the line's own");
    REPORTED.length = 0;
    const four = presets[2];
    four?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    four?.dispatchEvent(new PointerEvent("pointerenter"));
    four?.click();
    expectTrue(REPORTED.includes("commit thickness 4"), "a preset sets at a press");
    const field = popover().querySelector('[aria-label="Thickness in board units"]');
    expectTrue(field instanceof HTMLInputElement, "the thickness field");
    if (!(field instanceof HTMLInputElement)) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    // Too thick: outlined in red, nothing set.
    field.focus();
    setter?.call(field, "30");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await animationFrames(2);
    REPORTED.length = 0;
    await press("Enter");
    expectSameList(REPORTED, [], "30 sets nothing");
    expectTrue(field.getAttribute("aria-invalid") === "true", "outlined in red");
    setter?.call(field, "12");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await animationFrames(2);
    await press("Enter");
    expectSameList(REPORTED, ["commit thickness 12"], "12 sets with Enter");
  },
};

/**
 * A border's popover held to 420 pixels, as the toolbar holds one near the bottom of the view
 * (#1320) and opened with the pointer, its line colored dark green, the last row of All colors:
 * the colors keep two full rows and are scrolled to dark green, its ring inside the scroller, and
 * the presets above them keep their size.
 */
export const HeldShort: Story<PopoverArgs> = {
  name: "Held short of its room",
  // Opened with the pointer, so no focus scrolls it: the scroller shows the color itself.
  args: { color: "dark_green", heldTo: 420, autoFocus: false },
  play: async () => {
    await animationFrames(4);
    const scroller = popover().querySelector<HTMLElement>("[data-popup-scroll]");
    expectTrue(scroller instanceof HTMLElement, "the colors scroller");
    if (!(scroller instanceof HTMLElement)) return;
    expectTrue(scroller.scrollHeight > scroller.clientHeight, "the colors scroll in their place");
    expectTrue(scroller.scrollTop > 0, "scrolled to the checked color");
    expectCheckedSwatchInView(popover());
    expectPresetsUsable(popover());
  },
};

/**
 * Brand colors named as a vault keeps them (#221), from a hue wheel: `count` of them.
 */
function brandOf(count: number): NonNullable<PopoverArgs["brand"]> {
  const names = ["Signal", "Ink", "Paper", "Moss", "Sky"];
  return Array.from({ length: count }, (_, index) => {
    const hue = Math.round((index * 360) / Math.max(count, 1));
    const channel = (shift: number) =>
      Math.round(127 + 100 * Math.cos(((hue + shift) * Math.PI) / 180))
        .toString(16)
        .padStart(2, "0");
    return {
      id: `brand-${index}`,
      name: names[index] ?? `Brand ${index + 1}`,
      hex: `#${channel(0)}${channel(120)}${channel(240)}`,
    };
  });
}

/**
 * A fill's popover in a vault with no brand colors (#221): the heading and "+ Add colors" alone.
 */
export const NoBrandColors: Story<PopoverArgs> = {
  name: "Brand colors: none",
  args: { label: "Fill", parts: ["opacity", "brand", "colors"], color: "white", brand: [] },
  play: async () => {
    await animationFrames(2);
    expectTrue(document.querySelector('[aria-label="Brand colors"]') === null, "no swatches");
    expectTrue(document.querySelector("[data-add-colors]") !== null, "+ Add colors");
  },
};

/**
 * Five brand colors first, each named in its tooltip (#221).
 */
export const FiveBrandColors: Story<PopoverArgs> = {
  name: "Brand colors: five",
  args: { label: "Fill", parts: ["opacity", "brand", "colors"], color: "white", brand: brandOf(5) },
  play: async () => {
    await animationFrames(2);
    const swatches = document.querySelectorAll('[aria-label="Brand colors"] [data-swatch]');
    expectEqual(swatches.length, 5, "five brand colors");
    // Named in the one tooltip, `data-tip`, never a native title (#1698).
    expectTrue(swatches[0]?.getAttribute("data-tip")?.startsWith("Signal, #") === true, "named");
  },
};

/**
 * Fifty brand colors, the most a vault keeps (#221): "+ Add colors" dimmed, saying why.
 */
export const FiftyBrandColors: Story<PopoverArgs> = {
  name: "Brand colors: fifty",
  args: {
    label: "Fill",
    parts: ["opacity", "brand", "colors"],
    color: "white",
    brand: brandOf(50),
  },
  play: async () => {
    await animationFrames(2);
    const swatches = document.querySelectorAll('[aria-label="Brand colors"] [data-swatch]');
    expectEqual(swatches.length, 50, "fifty brand colors");
    const add = document.querySelector("[data-add-colors]");
    expectEqual(add?.getAttribute("aria-disabled"), "true", "+ Add colors dimmed");
  },
};
