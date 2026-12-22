/**
 * @module
 * The style popover every color control on the board opens (#202, ADR-0076), in the reference
 * whiteboard's shape and drawn with the kit StylePopover's classes, so it is the kit's card at
 * `radius-island`: first "Brand colors" (the vault's, named in their tooltips, #221, ADR-0182, the
 * top row whenever the vault has any, #1708) with "+ Add colors" (styleBrand.tsx), then "All
 * colors", large round swatches opening with No color where the field takes none, the person's My
 * colors after the palette (#219, Remove on a right-click), and a + that opens the custom color
 * picker (colorPicker.tsx); then Opacity, the line styles and Thickness (a slider, a field and
 * presets 1, 2, 4 and 8) and Corners, as design specification 4.4.2 orders them. There is no hex
 * field until a + is pressed.
 *
 * It stands in for the kit's StylePopover until the kit draws the board's own palette (its
 * colors are the board's names, `var(--board-color-pink)`, which follow the theme), a field that
 * takes no None or custom color, a mixed selection, and a preview before a commit; the design
 * thread is adding those to the kit (piece 4b-12), and the swap is this one component. It holds
 * no placement: the app hangs it under its button in the kit ContextToolbar's popup, which also
 * takes Escape.
 *
 * ```mermaid
 * flowchart TB
 *   PARTS["parts"] --> LINE["Line styles"] & THICK["Thickness"] & OPACITY["Opacity"]
 *   PARTS --> BRAND["Brand colors, + Add colors"] & ALL["All colors, then +"]
 *   ALL -->|"+ or Add colors"| CUSTOM["Custom color picker"]
 *   LINE & THICK & OPACITY & ALL & CUSTOM -->|"onPreview, onCommit"| HOST["The app: board.block.style"]
 * ```
 */
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Nui } from "../../kit.ts";
import {
  BOARD_PALETTE_NAMES,
  HIGHLIGHT_PALETTE_NAMES,
  STICKY_PALETTE_NAMES,
} from "../boardPalette.ts";
import { isCustomColor, MAX_MY_COLORS } from "../colorChoice.ts";
import { ColorPicker } from "./colorPicker.tsx";
import {
  LineJumpsSwitch,
  type LineShapeChoice,
  LineShapes,
  LineStyles,
  opacityPercent,
  type StrokeStyle,
  StyleSlider,
  THICKNESS_RANGE,
  ThicknessPresets,
  wholeThickness,
} from "./styleLines.tsx";
import { BrandPart, type BrandSwatch } from "./styleBrand.tsx";
import { AddColorButton, SwatchGrid, SwatchScroll } from "./styleSwatches.tsx";

/**
 * The parts the popover can draw, always in this order, as the kit's StylePopover names them.
 */
export const STYLE_PARTS = Object.freeze(
  ["brand", "colors", "opacity", "line", "thickness", "corners", "shape", "jumps"] as const,
);

/**
 * One part of the popover.
 */
export type StylePart = (typeof STYLE_PARTS)[number];

/**
 * One choice the popover reports: a color (a palette name, `#rrggbb` or `none`), a line style, a
 * thickness or a corner radius in board units, or an opacity from 0 to 1.
 */
export type StyleChoice =
  | { readonly part: "color"; readonly value: string }
  | { readonly part: "line"; readonly value: StrokeStyle }
  | { readonly part: "thickness"; readonly value: number }
  | { readonly part: "corners"; readonly value: number }
  | { readonly part: "opacity"; readonly value: number }
  | { readonly part: "shape"; readonly value: LineShapeChoice }
  | { readonly part: "jumps"; readonly value: boolean };

/**
 * What the popover is given.
 */
export interface BoardStylePopoverProps {
  /**
   * Its name for assistive technology: "Color", "Fill", "Border".
   */
  readonly label: string;
  /**
   * The parts it draws, in STYLE_PARTS's order whatever order they are given in.
   */
  readonly parts: readonly StylePart[];
  /**
   * The colors offered: the board's 23, a sticky's 16, or a text highlight's pale colors and
   * yellow (#211).
   */
  readonly palette: "board" | "sticky" | "highlight";
  /**
   * The color now: a palette name, `#rrggbb`, `none`, or `mixed`.
   */
  readonly color: string;
  readonly allowNone?: boolean | undefined;
  readonly allowCustom?: boolean | undefined;
  readonly line?: StrokeStyle | "mixed" | undefined;
  readonly thickness?: number | "mixed" | undefined;
  /**
   * The thicknesses the slider stops at, thinnest first (the model's border widths, #216); left
   * out, it steps through every whole thickness from 1 to 24.
   */
  readonly thicknesses?: readonly number[] | undefined;
  /**
   * The corners' radius now in board units, or `mixed` (#180).
   */
  readonly corners?: number | "mixed" | undefined;
  /**
   * The opacity now, from 0 to 1, or `mixed`.
   */
  readonly opacity?: number | "mixed" | undefined;
  /**
   * A line's type now, or `mixed` (#1901).
   */
  readonly shape?: LineShapeChoice | "mixed" | undefined;
  /**
   * Whether a line's Line jumps are on now, or `mixed` (#1901).
   */
  readonly jumps?: boolean | "mixed" | undefined;
  /**
   * Why the Line jumps switch is dimmed, when it is: curved lines have none.
   */
  readonly jumpsDisabled?: string | undefined;
  /**
   * A warning shown at the popover's top, never blocking a choice: the color now reads poorly
   * (#130), with its ratios in both themes. None when left out or empty.
   */
  readonly warning?: string | null | undefined;
  /**
   * The vault's brand colors in their order (#221), each with its id, name and `#rrggbb`.
   */
  readonly brand?: readonly BrandSwatch[] | undefined;
  /**
   * Keeps a new brand color last in the vault's list; "+ Add colors" opens the picker for All
   * colors instead when left out.
   */
  readonly onAddBrand?: ((name: string, hex: string) => void) | undefined;
  /**
   * Renames a brand color, offered as Rename when one is right-clicked.
   */
  readonly onRenameBrand?: ((id: string, name: string) => void) | undefined;
  /**
   * Takes a brand color out of the vault's list, offered as Remove when one is right-clicked.
   */
  readonly onRemoveBrand?: ((id: string) => void) | undefined;
  /**
   * The person's My colors, newest first (#219), drawn after the palette.
   */
  readonly recent?: readonly string[] | undefined;
  /**
   * Takes a color out of My colors, offered as Remove when one is right-clicked (#219); none
   * offered when left out.
   */
  readonly onRemoveColor?: ((color: string) => void) | undefined;
  /**
   * A swatch hovered or focused, or a slider moving: show it on this screen; null takes the
   * preview back.
   */
  onPreview(choice: StyleChoice | null): void;
  /**
   * Whether the keyboard moves into the popover when it opens: true for one opened from the
   * keyboard; one opened with the pointer leaves it where it was (#70). Default
   * true.
   */
  readonly autoFocus?: boolean | undefined;
  /**
   * A choice made: set it, once.
   */
  onCommit(choice: StyleChoice): void;
  /**
   * Starts picking a color from the board (#220); the custom color picker has no dropper button
   * when left out.
   */
  readonly onDropper?: (() => void) | undefined;
}

/**
 * The names each palette offers, in its grid's order.
 */
const PALETTES = Object.freeze({
  board: BOARD_PALETTE_NAMES,
  sticky: STICKY_PALETTE_NAMES,
  highlight: HIGHLIGHT_PALETTE_NAMES,
});

/**
 * Puts the keyboard on the color now (or the first) of All colors once the popover has opened,
 * or on its first control when it has no colors.
 */
function useKeyboardOnOpen(root: RefObject<HTMLDivElement | null>, take: boolean): void {
  useEffect(() => {
    if (!take) return;
    const frame = requestAnimationFrame(() => {
      const element = root.current;
      const target = element?.querySelector('[aria-label="All colors"] [tabindex="0"]') ??
        element?.querySelector("button");
      if (target instanceof HTMLElement) target.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [root, take]);
}

/**
 * A number shown by a slider, or `mixed`, from a value given or not.
 */
function sliderValue(value: number | "mixed" | undefined, fallback: number): number | "mixed" {
  if (value === "mixed") return "mixed";
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * The style popover.
 */
export function BoardStylePopover(props: BoardStylePopoverProps): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  useKeyboardOnOpen(root, props.autoFocus !== false);
  const has = (part: StylePart) => props.parts.includes(part);
  return (
    <div
      ref={root}
      role="dialog"
      aria-label={props.label}
      className="nui-style-popover"
      data-slot="style-popover"
      style={{ minHeight: 0 }}
      data-color-popover={props.palette}
      onPointerLeave={() => props.onPreview(null)}
    >
      {props.warning ? <ContrastWarning text={props.warning} /> : null}
      {has("brand")
        ? (
          <BrandPart
            {...props}
            onPreview={(value) => props.onPreview(colorChoice(value))}
            onCommit={(value) => props.onCommit({ part: "color", value })}
            onAddCustom={() => setAdding(true)}
          />
        )
        : null}
      {has("colors")
        ? <ColorsPart {...props} adding={adding} onAdding={() => setAdding(!adding)} />
        : null}
      {has("opacity") ? <OpacityPart {...props} /> : null}
      {has("line") ? <LinePart {...props} /> : null}
      {has("thickness") ? <ThicknessPart {...props} /> : null}
      {has("corners") ? <CornersPart {...props} /> : null}
      {has("shape")
        ? (
          <LineShapes
            shape={props.shape ?? "mixed"}
            onCommit={(value) => props.onCommit({ part: "shape", value })}
          />
        )
        : null}
      {has("jumps")
        ? (
          <LineJumpsSwitch
            jumps={props.jumps ?? false}
            disabled={props.jumpsDisabled}
            onCommit={(value) => props.onCommit({ part: "jumps", value })}
          />
        )
        : null}
    </div>
  );
}

/**
 * The popover's warning: a triangle and the words, in the amber tone, read out when it appears.
 */
function ContrastWarning(props: { readonly text: string }): ReactNode {
  return (
    <p
      role="status"
      data-part="contrast-warning"
      className="m-0 flex items-start gap-1 text-caption"
      style={{ color: "var(--tone-amber-fg)" }}
    >
      <Nui.Icon name="triangle-alert" size="sm" />
      <span>{props.text}</span>
    </p>
  );
}

/**
 * The row of line styles.
 */
function LinePart(props: BoardStylePopoverProps): ReactNode {
  return (
    <LineStyles
      line={props.line ?? "solid"}
      onCommit={(value) => props.onCommit({ part: "line", value })}
    />
  );
}

/**
 * The Thickness slider, 1 to 24 in whole steps, with its field and presets 1, 2, 4 and 8 (#202).
 */
function ThicknessPart(props: BoardStylePopoverProps): ReactNode {
  const value = sliderValue(props.thickness, THICKNESS_RANGE.min);
  const now = value === "mixed" ? value : wholeThickness(value);
  return (
    <div className="flex flex-col gap-1">
      <ThicknessSlider {...props} value={now} />
      <ThicknessPresets
        value={now}
        onPreview={(shown) =>
          props.onPreview(shown === null ? null : { part: "thickness", value: shown })}
        onCommit={(shown) => props.onCommit({ part: "thickness", value: shown })}
      />
    </div>
  );
}

/**
 * The Thickness slider itself: through the stops it is given, each a step, its readout the
 * thickness, or through every whole thickness when it is given none.
 */
function ThicknessSlider(
  props: BoardStylePopoverProps & { readonly value: number | "mixed" },
): ReactNode {
  const stops = thicknessStops(props.thicknesses);
  const at = (index: number) => stops[index] ?? THICKNESS_RANGE.min;
  return (
    <StyleSlider
      name="Thickness"
      min={0}
      max={stops.length - 1}
      step={1}
      value={props.value === "mixed" ? "mixed" : nearestStop(stops, props.value)}
      readout={(index) => `${at(index)}`}
      onPreview={(index) => props.onPreview({ part: "thickness", value: at(index) })}
      onCommit={(index) => props.onCommit({ part: "thickness", value: at(index) })}
      onCancel={() => props.onPreview(null)}
    />
  );
}

/**
 * Every whole thickness from 1 to 24, the slider's stops when it is given none.
 */
const WHOLE_THICKNESSES: readonly number[] = Object.freeze(
  Array.from(
    { length: THICKNESS_RANGE.max - THICKNESS_RANGE.min + 1 },
    (_, index) => THICKNESS_RANGE.min + index,
  ),
);

/**
 * The stops a slider takes: the ones given, each a thickness from 1 to 24, rising and none twice;
 * every whole thickness when none of them is.
 */
export function thicknessStops(given: readonly number[] | undefined): readonly number[] {
  const stops = [...new Set(given ?? [])]
    .filter((stop) =>
      Number.isFinite(stop) && stop >= THICKNESS_RANGE.min && stop <= THICKNESS_RANGE.max
    )
    .sort((one, other) => one - other);
  return stops.length === 0 ? WHOLE_THICKNESSES : stops;
}

/**
 * The index of the stop nearest `thickness`, the thinner of two as near.
 */
export function nearestStop(stops: readonly number[], thickness: number): number {
  let nearest = 0;
  stops.forEach((stop, index) => {
    const best = stops[nearest] ?? stop;
    if (Math.abs(stop - thickness) < Math.abs(best - thickness)) nearest = index;
  });
  return nearest;
}

/**
 * The largest corner radius the Corners slider reaches, in board units, as a shape's and an
 * image's declarations take.
 */
export const MAX_CORNER_RADIUS = 100;

/**
 * The Corners slider, 0 to MAX_CORNER_RADIUS board units in whole steps (#180): square at 0.
 */
function CornersPart(props: BoardStylePopoverProps): ReactNode {
  const value = sliderValue(props.corners, 0);
  const shown = value === "mixed"
    ? value
    : Math.round(Math.min(MAX_CORNER_RADIUS, Math.max(0, value)));
  return (
    <StyleSlider
      name="Corners"
      min={0}
      max={MAX_CORNER_RADIUS}
      step={1}
      value={shown}
      readout={(radius) => `${radius}`}
      onPreview={(radius) => props.onPreview({ part: "corners", value: radius })}
      onCommit={(radius) => props.onCommit({ part: "corners", value: radius })}
      onCancel={() => props.onPreview(null)}
    />
  );
}

/**
 * The Opacity slider, 0 to 100% in steps of 10, reading its percent.
 */
function OpacityPart(props: BoardStylePopoverProps): ReactNode {
  const value = sliderValue(props.opacity, 1);
  return (
    <StyleSlider
      name="Opacity"
      min={0}
      max={100}
      step={10}
      value={value === "mixed" ? value : opacityPercent(value)}
      readout={(shown) => `${shown}%`}
      onPreview={(shown) => props.onPreview({ part: "opacity", value: shown / 100 })}
      onCommit={(shown) => props.onCommit({ part: "opacity", value: shown / 100 })}
      onCancel={() => props.onPreview(null)}
    />
  );
}

/**
 * A color previewed, or the preview taken back.
 */
function colorChoice(value: string | null): StyleChoice | null {
  return value === null ? null : { part: "color", value };
}

/**
 * "All colors": No color where the field takes it, the palette, the board's recent custom
 * colors, the +, and the custom color field once a + is pressed.
 */
function ColorsPart(
  props: BoardStylePopoverProps & { readonly adding: boolean; onAdding(): void },
): ReactNode {
  const names: readonly string[] = PALETTES[props.palette];
  const custom = props.allowCustom === true;
  const recent = custom ? (props.recent ?? []).filter(isCustomColor).slice(0, MAX_MY_COLORS) : [];
  const [removing, setRemoving] = useState<RemoveMenu | null>(null);
  const values = [...(props.allowNone === true ? ["none"] : []), ...names, ...recent];
  const commit = (value: string) => props.onCommit({ part: "color", value });
  return (
    <div className="flex min-h-0 flex-col gap-2" data-part="all-colors">
      <span className="text-label text-muted-foreground">
        All colors
      </span>
      <SwatchScroll
        count={values.length + (custom ? 1 : 0)}
        current={props.color}
        onContextMenu={(event) => {
          const color = myColorAt(event.target, recent);
          if (color === null || props.onRemoveColor === undefined) return;
          event.preventDefault();
          setRemoving({ color, at: { x: event.clientX, y: event.clientY } });
        }}
        onKeyDown={(event) => {
          // The menu key or Shift F10 on a My color offers Remove, as a right-click does.
          if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
          const color = myColorAt(event.target, recent);
          if (color === null || props.onRemoveColor === undefined) return;
          event.preventDefault();
          const box = event.target instanceof Element
            ? event.target.getBoundingClientRect()
            : { left: 0, bottom: 0 };
          setRemoving({ color, at: { x: box.left, y: box.bottom } });
        }}
      >
        <SwatchGrid
          label="All colors"
          values={values}
          palette={props.palette}
          current={props.color}
          extra={custom ? <AddColorButton open={props.adding} onPress={props.onAdding} /> : null}
          onPreview={(value) => props.onPreview(colorChoice(value))}
          onCommit={commit}
        />
      </SwatchScroll>
      {removing === null ? null : (
        <Nui.Menu
          label="My color"
          at={removing.at}
          items={[{ label: "Remove", value: "remove", icon: "trash-2" }]}
          onSelect={() => props.onRemoveColor?.(removing.color)}
          onClose={() => setRemoving(null)}
        />
      )}
      {custom && props.adding
        ? (
          <ColorPicker
            initial={isCustomColor(props.color) ? props.color : undefined}
            onPreview={(value) => props.onPreview(colorChoice(value))}
            onCommit={commit}
            onDropper={props.onDropper}
          />
        )
        : null}
    </div>
  );
}

/**
 * A My color right-clicked: which, and where its menu opens.
 */
interface RemoveMenu {
  readonly color: string;
  readonly at: { readonly x: number; readonly y: number };
}

/**
 * The My color a pointer or the keyboard is on, or null for a palette color, the + or anything
 * else.
 */
function myColorAt(target: EventTarget | null, mine: readonly string[]): string | null {
  const swatch = target instanceof Element ? target.closest("[data-swatch]") : null;
  const value = swatch?.getAttribute("data-swatch") ?? null;
  return value !== null && mine.includes(value) ? value : null;
}
