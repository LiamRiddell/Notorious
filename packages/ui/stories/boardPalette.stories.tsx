/**
 * @module
 * The board palette (ADR-0055): every one of the 23 named colors as the board draws it, its
 * fill with a sample of its ink, its name and its value, in the theme the toolbar picks. The
 * swatches read the `board-color-<name>` tokens, as the canvas and the cards do, so switching the
 * theme switches every swatch; the play function checks each is drawn in the theme's value.
 * Story files import only their own package and the harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectEqual } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  BOARD_PALETTE,
  BOARD_PALETTE_NAMES,
  boardColorToken,
  boardInkToken,
  type BoardPaletteName,
} from "../module.ts";

/**
 * The story takes no arguments.
 */
type PaletteArgs = Record<string, never>;

/**
 * A color's name as a person reads it: "light_yellow" is "Light yellow".
 */
function label(name: BoardPaletteName): string {
  const words = name.replaceAll("_", " ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/**
 * One color: its swatch with a sample of its ink, its name and its token.
 */
function Swatch(props: { readonly name: BoardPaletteName }): ReactNode {
  const { name } = props;
  return (
    <li className="flex items-center gap-3" data-color={name}>
      <span
        data-swatch={name}
        className="flex size-12 items-center justify-center rounded-md text-body font-semibold"
        style={{
          background: `var(--${boardColorToken(name)})`,
          color: `var(--${boardInkToken(name)})`,
          boxShadow: "inset 0 0 0 1px var(--border)",
        }}
      >
        Aa
      </span>
      <span className="flex flex-col">
        <span className="text-label">{label(name)}</span>
        <span className="text-caption text-muted-foreground">--{boardColorToken(name)}</span>
      </span>
    </li>
  );
}

/**
 * Every color, eight to a row as the palette's grid shows them.
 */
function BoardPalette(): ReactNode {
  return (
    <section className="p-6" aria-label="Board palette">
      <ul className="m-0 grid list-none grid-cols-4 gap-4 p-0">
        {BOARD_PALETTE_NAMES.map((name) => <Swatch key={name} name={name} />)}
      </ul>
    </section>
  );
}

/**
 * A `#rrggbb` as the computed style writes a color: `rgb(r, g, b)`.
 */
function computedColor(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

const meta: StoryMeta<PaletteArgs> = {
  title: "Tokens/Board palette",
  render: () => <BoardPalette />,
  parameters: { layout: "fullscreen" },
};
export default meta;

/**
 * Every swatch and its ink, checked against the theme's values.
 */
export const Palette: Story<PaletteArgs> = {
  name: "Board palette",
  play: (context: PlayContext<PaletteArgs>) => {
    const theme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    for (const name of BOARD_PALETTE_NAMES) {
      const swatch = context.canvasElement.querySelector(`[data-swatch="${name}"]`);
      expectEqual(swatch instanceof HTMLElement, true, `the ${name} swatch`);
      if (!(swatch instanceof HTMLElement)) continue;
      const style = getComputedStyle(swatch);
      expectEqual(
        style.backgroundColor,
        computedColor(BOARD_PALETTE[theme][name].fill),
        `${name}'s fill in ${theme}`,
      );
      expectEqual(
        style.color,
        computedColor(BOARD_PALETTE[theme][name].ink),
        `${name}'s ink in ${theme}`,
      );
    }
    return Promise.resolve();
  },
};
