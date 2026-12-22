/**
 * @module
 * The style popover's line parts (#202, ADR-0076), as the reference whiteboard's popover shows them
 * and drawn with the kit StylePopover's classes: a row of three line styles (solid, dashed,
 * dotted), then a slider with its name under the track, the Thickness of a border from 1 to 24 and
 * the Opacity from 0 to 100% in steps of 10, its percent at the row's end. A line style commits at
 * once; a slider previews as it moves and commits once, when it is let go (the pointer up, or the
 * key that moved it coming up). A mixed selection shows no style pressed and a slider with no
 * thumb, reading Mixed, until it is moved.
 *
 * ```mermaid
 * flowchart LR
 *   LINE["Solid, Dashed, Dotted"] -->|"onCommit"| ONE["One change"]
 *   SLIDER["Thickness, Opacity"] -->|"moving: onPreview"| SCREEN["This screen"]
 *   SLIDER -->|"let go: onCommit"| ONE
 * ```
 */
import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { Nui } from "../../kit.ts";

/**
 * The border styles, in the order the row shows them.
 */
export const STROKE_STYLES = Object.freeze(["solid", "dashed", "dotted"] as const);

/**
 * One border style.
 */
export type StrokeStyle = (typeof STROKE_STYLES)[number];

/**
 * The words for each border style.
 */
const STROKE_WORDS: Readonly<Record<StrokeStyle, string>> = Object.freeze({
  solid: "Solid",
  dashed: "Dashed",
  dotted: "Dotted",
});

/**
 * The dashes each style's glyph is drawn with.
 */
const STROKE_DASHES: Readonly<Record<StrokeStyle, string | undefined>> = Object.freeze({
  solid: undefined,
  dashed: "4 3",
  dotted: "0 4",
});

/**
 * The thinnest and thickest border the slider sets, in board units.
 */
export const THICKNESS_RANGE = Object.freeze({ min: 1, max: 24 });

/**
 * A thickness as a whole number from 1 to 24, or 1 for anything else.
 */
export function wholeThickness(value: number): number {
  if (!Number.isFinite(value)) return THICKNESS_RANGE.min;
  return Math.round(Math.min(THICKNESS_RANGE.max, Math.max(THICKNESS_RANGE.min, value)));
}

/**
 * An opacity from 0 to 1 as the slider's percent, a whole ten from 0 to 100, as the kit's
 * StylePopover steps it; anything that is no number reads 100.
 */
export function opacityPercent(opacity: number): number {
  if (!Number.isFinite(opacity)) return 100;
  return Math.round(Math.min(1, Math.max(0, opacity)) * 10) * 10;
}

/**
 * The row of line styles: three toggles, the style now pressed.
 */
export function LineStyles(
  props: { readonly line: StrokeStyle | "mixed"; onCommit(line: StrokeStyle): void },
): ReactNode {
  return (
    <div className="nui-style-popover__lines" role="group" aria-label="Line style">
      {STROKE_STYLES.map((line) => {
        const on = line === props.line;
        return (
          <button
            key={line}
            type="button"
            className="nui-style-popover__line nui-focus nui-hit"
            aria-pressed={on}
            aria-label={STROKE_WORDS[line]}
            data-tip={STROKE_WORDS[line]}
            data-line={line}
            data-state={on ? "on" : "off"}
            onClick={() => props.onCommit(line)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="nui-style-popover__line-glyph">
              <path
                d="M4 12h16"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeDasharray={STROKE_DASHES[line]}
              />
            </svg>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The line types of a connector, in the order the row shows them.
 */
export const LINE_SHAPE_CHOICES = Object.freeze(["straight", "elbowed", "curved"] as const);

/**
 * One line type.
 */
export type LineShapeChoice = (typeof LINE_SHAPE_CHOICES)[number];

/**
 * The words for each line type.
 */
const SHAPE_WORDS: Readonly<Record<LineShapeChoice, string>> = Object.freeze({
  straight: "Straight",
  elbowed: "Elbow",
  curved: "Curved",
});

/**
 * The path each line type's glyph is drawn with, in the 24 unit box of the line style glyphs.
 */
const SHAPE_PATHS: Readonly<Record<LineShapeChoice, string>> = Object.freeze({
  straight: "M4 18L20 6",
  elbowed: "M4 18h8V6h8",
  curved: "M4 18C14 18 10 6 20 6",
});

/**
 * The row of line types: three toggles, the type now pressed, none for a mixed selection.
 */
export function LineShapes(
  props: { readonly shape: LineShapeChoice | "mixed"; onCommit(shape: LineShapeChoice): void },
): ReactNode {
  return (
    <div className="nui-style-popover__lines" role="group" aria-label="Line type">
      {LINE_SHAPE_CHOICES.map((shape) => {
        const on = shape === props.shape;
        return (
          <button
            key={shape}
            type="button"
            className="nui-style-popover__line nui-focus nui-hit"
            aria-pressed={on}
            aria-label={SHAPE_WORDS[shape]}
            data-tip={SHAPE_WORDS[shape]}
            data-shape={shape}
            data-state={on ? "on" : "off"}
            onClick={() => props.onCommit(shape)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="nui-style-popover__line-glyph">
              <path
                d={SHAPE_PATHS[shape]}
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The Line jumps switch (#165): on when the lines hop over the lines they cross; a mixed
 * selection reads off until it is pressed. A reason dims it, as a curved line has no jumps.
 */
export function LineJumpsSwitch(
  props: {
    readonly jumps: boolean | "mixed";
    readonly disabled?: string | undefined;
    onCommit(on: boolean): void;
  },
): ReactNode {
  const on = props.jumps === true;
  return (
    <div
      className="flex items-center justify-between gap-2"
      data-part="line-jumps"
      data-tip={props.disabled}
    >
      <span className="text-label text-muted-foreground" aria-hidden="true">Line jumps</span>
      <Nui.Switch
        size="sm"
        label="Line jumps"
        checked={on}
        disabled={props.disabled !== undefined}
        onCheckedChange={(next) => props.onCommit(next)}
      />
    </div>
  );
}

/**
 * What one slider row is given.
 */
export interface StyleSliderProps {
  /**
   * Its name, under the track: "Thickness" or "Opacity".
   */
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /**
   * The value now, or `mixed`, which hides the thumb until the slider is moved.
   */
  readonly value: number | "mixed";
  /**
   * The value in words at the row's end ("100%"), or nothing.
   */
  readout(value: number): string;
  onPreview(value: number): void;
  onCommit(value: number): void;
  /**
   * The slider was let go of with Escape: what it showed is taken back and nothing is set.
   */
  onCancel?(): void;
}

/**
 * Whether a value a slider reports is one it can set: a number from `min` to `max`. `NaN`, an
 * infinity or a value past either end is never shown or sent.
 */
export function sliderAccepts(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/**
 * Hides the slider's thumb while a mixed selection's value has not been moved.
 */
const MIXED_THUMB = "[&[data-mixed]_input::-webkit-slider-thumb]:opacity-0";

/**
 * One slider row: the kit's Slider over its name, and its readout at the row's end.
 */
export function StyleSlider(props: StyleSliderProps): ReactNode {
  const [moved, setMoved] = useState<number | null>(null);
  // Escape mid-drag: the rest of that drag is ignored until the pointer comes up (#70).
  const cancelled = useRef(false);
  const shown = moved ?? (props.value === "mixed" ? null : props.value);
  const commit = () => {
    // A drag Escape took back sets nothing when it is let go.
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    if (moved !== null) props.onCommit(moved);
  };
  return (
    <div
      className={`flex flex-col gap-1 ${MIXED_THUMB}`}
      data-part={props.name.toLowerCase()}
      data-mixed={shown === null ? "true" : undefined}
      onPointerDown={() => {
        cancelled.current = false;
      }}
      onPointerUp={commit}
      onKeyDown={(event) => {
        // Escape while the slider shows a value not set yet takes it back and keeps the popover.
        if (event.key !== "Escape") cancelled.current = false;
        if (event.key !== "Escape" || moved === null) return;
        event.stopPropagation();
        event.preventDefault();
        cancelled.current = true;
        setMoved(null);
        props.onCancel?.();
      }}
      onKeyUp={(event) => {
        if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") commit();
      }}
    >
      <Nui.Slider
        label={props.name}
        min={props.min}
        max={props.max}
        step={props.step}
        value={shown ?? props.min}
        onValueChange={(value) => {
          if (cancelled.current || !sliderAccepts(value, props.min, props.max)) return;
          setMoved(value);
          props.onPreview(value);
        }}
      />
      <div className="flex items-center justify-between text-caption text-muted-foreground">
        <span aria-hidden="true">{props.name}</span>
        <span className="nui-tabular" data-readout="">
          {shown === null ? "Mixed" : props.readout(shown)}
        </span>
      </div>
    </div>
  );
}

/**
 * The thicknesses the presets under the Thickness slider set at a press (#202).
 */
export const THICKNESS_PRESETS = Object.freeze([1, 2, 4, 8]);

/**
 * A thickness typed in the field: a whole number of board units from 1 to 24, spaces around it
 * allowed; null for anything else (`0`, `25`, `4.5`, `4px`, `-1`, a script, nothing).
 */
export function readThickness(text: string): number | null {
  const typed = text.trim();
  if (!/^[0-9]{1,2}$/.test(typed)) return null;
  const value = Number(typed);
  return value >= THICKNESS_RANGE.min && value <= THICKNESS_RANGE.max ? value : null;
}

/**
 * What the thickness's field and presets are given.
 */
export interface ThicknessPresetsProps {
  /**
   * The thickness now, or `mixed`, which leaves the field empty and no preset pressed.
   */
  readonly value: number | "mixed";
  onPreview(value: number | null): void;
  onCommit(value: number): void;
}

/**
 * The size of one thickness preset (#1317). The kit's line style class gives its cells no width
 * of their own (`flex: 1 1 0`, `min-width: 0`), which is right for the three line styles sharing a
 * whole row and wrong beside the field, where the four squeezed to a sliver each. Here the group
 * takes the rest of the row and each preset at least the hit target, as tall as the field. The
 * kit's rules sit outside Tailwind's layers, so this is written on the element.
 */
const PRESET_STYLE: CSSProperties = Object.freeze({
  minWidth: "var(--hit-target-min)",
  height: "var(--control-sm)",
});

/**
 * The Thickness slider's field and presets (#202), as the spec sets them beside the reference
 * whiteboard's slider: the thickness typed and set with Enter (outlined in red, and not set, when
 * it is not a whole 1 to 24), and presets 1, 2, 4 and 8, each previewed under the pointer and set
 * at a press. The presets share the row's width past the field, each at least the 24 pixel hit
 * target (#1317).
 */
export function ThicknessPresets(props: ThicknessPresetsProps): ReactNode {
  const shown = props.value === "mixed" ? "" : String(wholeThickness(props.value));
  const [typed, setTyped] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  return (
    <div className="flex items-center gap-1" data-part="thickness-presets">
      <Nui.Input
        size="sm"
        mono
        aria-label="Thickness in board units"
        {...(props.value === "mixed" ? { placeholder: "Mixed" } : {})}
        maxLength={4}
        value={typed ?? shown}
        invalid={invalid}
        style={{ width: 52 }}
        onChange={(event) => {
          setTyped(event.currentTarget.value);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          const value = readThickness(typed ?? shown);
          if (value === null) {
            setInvalid(true);
            return;
          }
          setTyped(null);
          props.onCommit(value);
        }}
      />
      <div className="flex min-w-0 flex-1 gap-1" role="group" aria-label="Thickness presets">
        {THICKNESS_PRESETS.map((preset) => {
          const on = props.value === preset;
          return (
            <button
              key={preset}
              type="button"
              className="nui-style-popover__line nui-focus nui-tabular text-caption"
              style={PRESET_STYLE}
              aria-pressed={on}
              aria-label={`Thickness ${preset}`}
              data-tip={`Thickness ${preset}`}
              data-thickness={preset}
              data-state={on ? "on" : "off"}
              onPointerEnter={() => props.onPreview(preset)}
              onPointerLeave={() => props.onPreview(null)}
              onClick={() => props.onCommit(preset)}
            >
              {preset}
            </button>
          );
        })}
      </div>
    </div>
  );
}
