/**
 * @module
 * The sticky tool's choices (#150, #1800): the Sticky note flyout on the tool rail, as the
 * reference whiteboard's pack, with the sixteen sticky colors as swatches drawn in the
 * `board-sticky-*` paper tokens (ADR-0442), so each swatch is the paper the sticky is drawn on,
 * then the shapes Square and Rectangle, then the sizes S, M and L. One choice holds all three, a
 * color, a shape and a size, so the rail remembers them as the slot's last choice and the sticky
 * the tool places by a click is that color, shape and size (ADR-0116), and a drag draws it in the
 * shape's proportions. A swatch keeps the shape and size chosen, a shape keeps the color and size,
 * and a size keeps the color and shape: each item's id names its choice, written the swatch's way
 * (`pink-l`, `pink-l-rectangle`), the shape's (`shape-rectangle-l-pink`) or the size's
 * (`size-l-pink`, `size-l-pink-rectangle`), so no two share an id in one flyout, and all are ids
 * `app.tool.set` takes as a choice. A square is written with no shape, so the ids remembered
 * before shapes keep their meaning. A choice the rail reads back that names none (an old one, a
 * prototype word) is the default, light yellow square at S.
 *
 * The vault's brand colors come first (#1708, ADR-0182), when it has any, as their own swatches:
 * a brand color is written in an id as `brand_` and its six hex digits (`brand_1a2b3c-m`), which
 * the tool takes though no fixed list holds it (`stickyTakes`), and a sticky made with it stores
 * the color as `#1a2b3c`. The swatches are three to a row, as the sheet draws them (ADR-0425),
 * and the arrow keys step down by three.
 *
 * ```mermaid
 * flowchart LR
 *   SWATCH["Swatch: pink-m-rectangle"] --> CHOICE["Choice: pink, rectangle, M"]
 *   SHAPE["Shape: shape-rectangle-m-pink"] --> CHOICE
 *   SIZE["Size: size-m-pink-rectangle"] --> CHOICE
 *   CHOICE --> ADD["board.block.add: fill pink, rectangle, 450 by 300"]
 *   CHOICE --> GHOST["The pointer's see-through sticky, and a drag's proportions"]
 * ```
 */
import {
  type BlockStyle,
  colorLabel,
  DEFAULT_STICKY_COLOR,
  type Size,
  STICKY_COLORS,
  STICKY_SHAPES,
  STICKY_SIZE_NAMES,
  type StickyColor,
  type StickyShape,
  stickySize,
  type StickySizeName,
} from "@notorious/model/blocks";
import { stickyPaperToken } from "@notorious/ui";
import type { NuiFlyoutSection } from "@notorious/ui/kit";
import { type FlyoutBrandColor, type ToolVariant } from "@notorious/app/plugin";
import { type StickyWordId, translate } from "./stickyWords.ts";

/**
 * A sticky tool's color: one of the sixteen by name, or a brand color as `#rrggbb` (#1708).
 */
export type StickyChoiceColor = StickyColor | `#${string}`;

/**
 * A choice of the sticky tool: its color, its shape and its size.
 */
export interface StickyChoice {
  readonly color: StickyChoiceColor;
  readonly shape: StickyShape;
  readonly size: StickySizeName;
}

/**
 * The choice with nothing chosen: the sticky's own color, square, at S.
 */
export const DEFAULT_STICKY_CHOICE: StickyChoice = Object.freeze({
  color: DEFAULT_STICKY_COLOR,
  shape: "square",
  size: "S",
});

/**
 * Each shape's words and glyph in the flyout, the bar's own for the same shapes.
 */
const SHAPE_LOOKS: Readonly<Record<StickyShape, { name: StickyWordId; icon: string }>> = Object
  .freeze({
    square: Object.freeze({ name: "bar.sticky.square", icon: "square" }),
    rectangle: Object.freeze({ name: "bar.sticky.rectangle", icon: "ms:shape_rectangle" }),
  });

/**
 * A size's name in the flyout, for a screen reader and the slot's tooltip, in the language
 * shown: the letter itself for a size with no name.
 */
function sizeName(size: StickySizeName): string {
  return translate("tool.sticky.sizeName", { size });
}

/**
 * Each color by its name, for names from outside: a choice the rail reads back is looked up
 * here, never as a property.
 */
const COLORS: ReadonlyMap<string, StickyColor> = new Map(
  STICKY_COLORS.map((color): [string, StickyColor] => [color, color]),
);

/**
 * A brand color as an id writes it: `brand_` and six lowercase hex digits.
 */
const BRAND_PART = /^brand_([0-9a-f]{6})$/;

/**
 * The color an id's color part names: one of the sixteen, a brand color, or undefined for none.
 */
function colorOfPart(part: string): StickyChoiceColor | undefined {
  const named = COLORS.get(part);
  if (named !== undefined) return named;
  const brand = BRAND_PART.exec(part);
  return brand === null ? undefined : `#${brand[1] ?? ""}`;
}

/**
 * A color as an id writes it: its name, or `brand_` and its hex digits.
 */
function colorPart(color: StickyChoiceColor): string {
  return color.startsWith("#") ? `brand_${color.slice(1)}` : color;
}

/**
 * Each shape by its name, the same way.
 */
const SHAPES: ReadonlyMap<string, StickyShape> = new Map(
  STICKY_SHAPES.map((shape): [string, StickyShape] => [shape, shape]),
);

/**
 * Each size by its name, the same way.
 */
const SIZES: ReadonlyMap<string, StickySizeName> = new Map(
  STICKY_SIZE_NAMES.map((size): [string, StickySizeName] => [size, size]),
);

/**
 * The end of an id that names the shape: nothing for a square, `-rectangle` for a rectangle.
 */
function shapeEnd(shape: StickyShape): string {
  return shape === "square" ? "" : `-${shape}`;
}

/**
 * A swatch's id: the color, then its size, then its shape when it is not a square.
 */
function swatchId(choice: StickyChoice): string {
  return `${colorPart(choice.color)}-${choice.size.toLowerCase()}${shapeEnd(choice.shape)}`;
}

/**
 * A shape row's id: the shape, then its size, then its color.
 */
function shapeId(choice: StickyChoice): string {
  return `shape-${choice.shape}-${choice.size.toLowerCase()}-${colorPart(choice.color)}`;
}

/**
 * A size row's id: the size, then its color, then its shape when it is not a square.
 */
function sizeId(choice: StickyChoice): string {
  return `size-${choice.size.toLowerCase()}-${colorPart(choice.color)}${shapeEnd(choice.shape)}`;
}

/**
 * The three ids a choice is written as, each read back by `stickyChoiceOf`: the size row's, the
 * shape row's and the swatch's.
 */
const ID_FORMS: readonly {
  readonly form: RegExp;
  readonly parts: readonly [number, number, number];
}[] = Object.freeze([
  // Color, shape, size: the group each is read from.
  { form: /^size-([a-z])-([a-z0-9_]{1,24}?)(?:-(rectangle))?$/, parts: [2, 3, 1] },
  { form: /^shape-([a-z]{1,16})-([a-z])-([a-z0-9_]{1,24})$/, parts: [3, 1, 2] },
  { form: /^([a-z0-9_]{1,24})-([a-z])(?:-(rectangle))?$/, parts: [1, 3, 2] },
]);

/**
 * The choice an id names, written any of its ways, or the default for one that names none.
 */
export function stickyChoiceOf(variant: string | undefined): StickyChoice {
  if (variant === undefined || variant.length > 64) return DEFAULT_STICKY_CHOICE;
  for (const { form, parts } of ID_FORMS) {
    const found = form.exec(variant);
    if (found === null) continue;
    const color = colorOfPart(found[parts[0]] ?? "");
    const shape = SHAPES.get(found[parts[1]] ?? "square");
    const size = SIZES.get((found[parts[2]] ?? "").toUpperCase());
    return color === undefined || shape === undefined || size === undefined
      ? DEFAULT_STICKY_CHOICE
      : Object.freeze({ color, shape, size });
  }
  return DEFAULT_STICKY_CHOICE;
}

/**
 * Whether the tool takes `variant` though STICKY_CHOICES does not list it: an id in a brand color
 * (#1708), written any of its ways.
 */
export function stickyTakes(variant: string): boolean {
  return stickyChoiceOf(variant).color.startsWith("#");
}

/**
 * The color and size a paste's stickies and Bulk mode's take from the choice (#655), as the paste
 * command reads them: the shape stays the tool's own, and a brand color, which a paste takes no
 * name for, the sticky's own.
 */
export function stickyPastedOf(
  variant: string | undefined,
): { readonly color: StickyColor; readonly size: StickySizeName } {
  const { color, size } = stickyChoiceOf(variant);
  return Object.freeze({ color: COLORS.get(color) ?? DEFAULT_STICKY_COLOR, size });
}

/**
 * A choice's words: its color and size, and its shape when it is not a square.
 */
function choiceLabel(choice: StickyChoice): string {
  const named = COLORS.get(choice.color);
  const words = {
    color: named === undefined ? choice.color : colorLabel(named),
    size: sizeName(choice.size),
  };
  return choice.shape === "square"
    ? translate("tool.sticky.colorAndSize", words)
    : translate("tool.sticky.colorSizeAndShape", {
      ...words,
      shape: translate(SHAPE_LOOKS[choice.shape].name),
    });
}

/**
 * Every choice, written each way: the choices the rail may remember for the slot, none of them
 * listed in a flyout of the rail's own making, since the sticky draws its own.
 */
export const STICKY_CHOICES: readonly ToolVariant[] = Object.freeze(
  STICKY_COLORS.flatMap((color) =>
    STICKY_SHAPES.flatMap((shape) =>
      STICKY_SIZE_NAMES.flatMap((size) => {
        const choice = Object.freeze({ color, shape, size });
        return [swatchId(choice), shapeId(choice), sizeId(choice)].map((id) =>
          Object.freeze({
            id,
            icon: "sticky-note",
            // The words are made when read, in the language shown then.
            get label(): string {
              return choiceLabel(choice);
            },
            flyout: false as const,
            // The slot keeps its own name and glyph whatever the choice, as the reference
            // whiteboard's rail button does: the choice is the flyout's, and the button carries no
            // color chip (ADR-0461).
            tile: true as const,
          })
        );
      })
    )
  ),
);

/**
 * The swatches in a row, as the sheet draws them (ADR-0425), which the arrow keys step down by.
 */
const SWATCH_COLUMNS = 2;

/**
 * The vault's brand colors as the flyout's first section (#1708), each named, keeping the shape
 * and size; none when the vault has none. A color that is not `#rrggbb` is passed over.
 */
function brandSection(
  now: StickyChoice,
  brand: readonly FlyoutBrandColor[],
): NuiFlyoutSection[] {
  const items = brand
    .filter((color) => /^#[0-9a-f]{6}$/.test(color.hex))
    .map((color) => ({
      id: swatchId({ ...now, color: `#${color.hex.slice(1)}` }),
      color: color.hex,
      label: color.name,
    }));
  if (items.length === 0) return [];
  return [{
    kind: "swatches",
    label: translate("tool.sticky.brandColors"),
    cols: SWATCH_COLUMNS,
    items,
  }];
}

/**
 * The sixteen colors in the order the reference whiteboard's flyout shows them, left to right and
 * then down (parity/rail/sticky.md, ADR-0461): the yellows, orange and red, the pinks, the blues,
 * the greens, then gray and black.
 */
export const STICKY_FLYOUT_ORDER: readonly StickyColor[] = Object.freeze([
  "light_yellow",
  "yellow",
  "orange",
  "red",
  "light_pink",
  "pink",
  "light_blue",
  "violet",
  "blue",
  "dark_blue",
  "cyan",
  "dark_green",
  "light_green",
  "green",
  "gray",
  "black",
]);

/**
 * The flyout for `variant`, the choice now, as the reference whiteboard draws it (ADR-0461): the
 * vault's brand colors first when it has any, then the sixteen papers as squares in
 * `board-sticky-*` tokens, two to a row, in the reference whiteboard's order, each keeping the
 * shape and size the tool has. Shape and Size are not here: Size is in the bar, the shape is the
 * menu's Shape row and `board.sticky.shape`, and a drag draws a rectangle. The tokens follow the
 * theme, so the flyout is the same in both; a brand color is the same in both too.
 */
export function stickyFlyout(
  variant: string | undefined,
  _theme?: unknown,
  brand: readonly FlyoutBrandColor[] = [],
): NuiFlyoutSection[] {
  const now = stickyChoiceOf(variant);
  return [
    ...brandSection(now, brand),
    // The colors, each a sticky paper token's name the kit draws in the theme shown. No heading:
    // the reference whiteboard's flyout has none, and each swatch names its color.
    {
      kind: "swatches",
      label: "",
      cols: SWATCH_COLUMNS,
      items: STICKY_FLYOUT_ORDER.map((color) => ({
        id: swatchId({ ...now, color }),
        color: stickyPaperToken(color),
        label: colorLabel(color),
      })),
    },
  ];
}

/**
 * The id the flyout shows as current: the swatch of the color now.
 */
export function stickyFlyoutValue(variant: string | undefined): string {
  return swatchId(stickyChoiceOf(variant));
}

/**
 * The style a sticky the tool adds starts with: the color chosen, none for the sticky's own, and
 * the rectangle when it is chosen, none for the sticky's own square.
 */
export function stickyStyleFor(variant: string | undefined): BlockStyle | undefined {
  const { color, shape } = stickyChoiceOf(variant);
  const style: BlockStyle = {
    ...(color === DEFAULT_STICKY_COLOR ? {} : { fill: color }),
    ...(shape === "square" ? {} : { stickyShape: shape }),
  };
  return Object.keys(style).length === 0 ? undefined : Object.freeze(style);
}

/**
 * The size a sticky the tool adds by a click is made at: the size and shape chosen, whose
 * proportions a drag with the tool keeps.
 */
export function stickySizeFor(variant: string | undefined): Size {
  const { shape, size } = stickyChoiceOf(variant);
  return stickySize(shape, size);
}
