/**
 * @module
 * The custom color picker (#219) the style popover's + opens, in both themes: its spectrum, hue
 * slider and fields in each model, Hex, RGB and HSL, and a field that reads as no color outlined
 * in red. The play functions use it as a person would: `1a2b3c` typed in Hex and Enter apply it
 * once; red, green and blue typed in RGB preview and Enter applies; an arrow on the spectrum
 * previews and Enter applies; `zz` and Enter apply nothing and outline the field. Story files
 * import only their own package and the harness (ADR-0020).
 */
import { NotFoundError } from "@notorious/validation/errors";
import type { ReactNode } from "react";
import { expectEqual, expectSameList, expectTrue } from "../../../storybook/harness/assertions.ts";
import { animationFrames } from "../../../storybook/harness/gestures.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { type ColorModel, ColorPicker } from "../colors.ts";

/**
 * The story's arguments: the color it opens on and the model its fields open in.
 */
interface PickerArgs {
  readonly initial: string;
  readonly model: ColorModel;
}

/**
 * What the picker reported, newest last, for the play functions.
 */
const REPORTED: string[] = [];

/**
 * The picker on a card as wide as the style popover's.
 */
function PickerStory(args: PickerArgs): ReactNode {
  return (
    <div className="p-6" style={{ background: "var(--canvas)", minHeight: "100vh" }}>
      <div
        className="nui-style-popover"
        style={{ width: 196 }}
        role="dialog"
        aria-label="Custom color"
      >
        <ColorPicker
          initial={args.initial}
          model={args.model}
          onPreview={(color) => REPORTED.push(`preview ${color ?? "back"}`)}
          onCommit={(color) => REPORTED.push(`commit ${color}`)}
        />
      </div>
    </div>
  );
}

const meta: StoryMeta<PickerArgs> = {
  title: "Board/Style popover/Custom color picker",
  render: (args) => <PickerStory {...args} />,
  args: { initial: "#ff5a36", model: "hex" },
};

export default meta;

/**
 * A field of the picker by its name.
 */
function field(name: string): HTMLInputElement {
  const found = document.querySelector(`[data-color-picker] input[aria-label="${name}"]`);
  expectTrue(found instanceof HTMLInputElement, `the ${name} field`);
  if (!(found instanceof HTMLInputElement)) {
    throw new NotFoundError({ message: `no ${name} field` });
  }
  return found;
}

/**
 * Types `text` into a field as a person does, so React hears it.
 */
function typeInto(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Presses a key on the element that has the keyboard.
 */
async function press(key: string, target: Element = document.activeElement ?? document.body) {
  const fields = { key, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", fields));
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(2);
}

/**
 * Hex: the field opens on the color, takes the keyboard, and `1a2b3c` with Enter applies it once.
 */
export const Hex: Story<PickerArgs> = {
  name: "Hex",
  play: async () => {
    await animationFrames(3);
    const hex = field("Custom color");
    expectEqual(hex.value, "#FF5A36", "the color it opened on");
    expectTrue(document.activeElement === hex, "the field takes the keyboard");
    REPORTED.length = 0;
    typeInto(hex, "1a2b3c");
    await animationFrames(2);
    await press("Enter", hex);
    expectSameList(REPORTED, ["preview #1a2b3c", "commit #1a2b3c"], "previewed, then applied");
  },
};

/**
 * RGB: three fields; typing previews, Enter applies.
 */
export const Rgb: Story<PickerArgs> = {
  name: "RGB",
  args: { model: "rgb" },
  play: async () => {
    await animationFrames(3);
    expectSameList(
      [field("Red").value, field("Green").value, field("Blue").value],
      ["255", "90", "54"],
      "the color in RGB",
    );
    REPORTED.length = 0;
    typeInto(field("Green"), "128");
    await animationFrames(2);
    await press("Enter", field("Green"));
    expectSameList(REPORTED, ["preview #ff8036", "commit #ff8036"], "the green changed");
  },
};

/**
 * HSL: hue, saturation and lightness; an arrow on the spectrum previews and Enter applies.
 */
export const Hsl: Story<PickerArgs> = {
  name: "HSL and the spectrum",
  args: { model: "hsl", initial: "#808080" },
  play: async () => {
    await animationFrames(3);
    expectSameList(
      [field("Hue").value, field("Saturation").value, field("Lightness").value],
      ["0", "0", "50"],
      "a gray in HSL",
    );
    const spectrum = document.querySelector("[data-spectrum]");
    expectTrue(spectrum instanceof HTMLElement, "the spectrum");
    if (!(spectrum instanceof HTMLElement)) return;
    spectrum.focus();
    REPORTED.length = 0;
    await press("ArrowUp", spectrum);
    await press("Enter", spectrum);
    expectEqual(REPORTED.length, 2, "one preview and one commit");
    expectEqual(REPORTED[1], "commit #838383", "a step brighter");
  },
};

/**
 * A field that reads as no color: Enter applies nothing and outlines it in red.
 */
export const Invalid: Story<PickerArgs> = {
  name: "No color typed",
  play: async () => {
    await animationFrames(3);
    const hex = field("Custom color");
    REPORTED.length = 0;
    typeInto(hex, "zz");
    await animationFrames(2);
    await press("Enter", hex);
    expectSameList(REPORTED, [], "nothing applied");
    expectEqual(hex.getAttribute("aria-invalid"), "true", "outlined in red");
  },
};
