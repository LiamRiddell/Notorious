/**
 * @module
 * The custom color picker the style popover's + opens (#219), as the reference whiteboard's and a
 * design tool's: a spectrum of saturation across and brightness down for the hue chosen, a hue
 * slider under it, then the color in one of three models, Hex, RGB or HSL, each field checked as it
 * is typed and outlined in red when it reads as no color. Dragging the spectrum or the hue shows
 * the color on the board ahead of the core; letting go, a click on the spectrum, or Enter in a
 * field applies it as `#rrggbb`. The arrow keys move the spectrum's handle a step (ten with Shift)
 * and Enter applies. It holds the color as hue, saturation and brightness, so a gray keeps the hue
 * it was given.
 *
 * ```mermaid
 * flowchart LR
 *   SPECTRUM["Spectrum, hue"] -->|"drag"| PREVIEW["onPreview: this screen"]
 *   SPECTRUM -->|"let go, click"| COMMIT["onCommit: #rrggbb"]
 *   FIELDS["Hex, RGB, HSL fields"] -->|"valid as typed"| PREVIEW
 *   FIELDS -->|"Enter"| COMMIT
 * ```
 */
import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { Nui } from "../../kit.ts";
import { parseHexInput } from "../colorChoice.ts";
import { clamp } from "@notorious/common";
import {
  hexToRgb,
  type Hsb,
  hsbToRgb,
  hslToRgb,
  parseChannel,
  type Rgb,
  rgbToHex,
  rgbToHsb,
  rgbToHsl,
} from "../colorSpace.ts";

/**
 * The dropper's glyph (#220): the kit's `eyedropper`, drawn from the app's icon set like
 * every other icon (ADR-0420).
 */
export const DROPPER_ICON = "eyedropper";

/**
 * The models the fields show a color in.
 */
export const COLOR_MODELS = Object.freeze(["hex", "rgb", "hsl"] as const);

/**
 * One model.
 */
export type ColorModel = (typeof COLOR_MODELS)[number];

/**
 * The color the picker opens on when it is given none: a mid blue.
 */
const START: Hsb = Object.freeze({ hue: 210, saturation: 0.7, brightness: 0.85 });

/**
 * What the picker is given.
 */
export interface ColorPickerProps {
  /**
   * The color it opens on, `#rrggbb`; a mid blue for anything else.
   */
  readonly initial?: string | undefined;
  /**
   * The model the fields open in; Hex by default.
   */
  readonly model?: ColorModel | undefined;
  /**
   * A color being chosen: show it on this screen; null takes it back.
   */
  onPreview(color: string | null): void;
  /**
   * A color chosen, `#rrggbb`: apply it, once.
   */
  onCommit(color: string): void;
  /**
   * Starts picking a color from the board (#220); no dropper button when left out.
   */
  readonly onDropper?: (() => void) | undefined;
}

/**
 * The fields of a model: each one's label, the largest whole number it takes (none for Hex) and
 * how it reads from a color.
 */
interface FieldSpec {
  readonly label: string;
  readonly max: number | null;
  read(rgb: Rgb): string;
}

/**
 * The fields of each model, in the order they are drawn.
 */
const FIELDS: Readonly<Record<ColorModel, readonly FieldSpec[]>> = Object.freeze({
  hex: [{ label: "Custom color", max: null, read: (rgb: Rgb) => rgbToHex(rgb).toUpperCase() }],
  rgb: [
    { label: "Red", max: 255, read: (rgb: Rgb) => `${rgb.red}` },
    { label: "Green", max: 255, read: (rgb: Rgb) => `${rgb.green}` },
    { label: "Blue", max: 255, read: (rgb: Rgb) => `${rgb.blue}` },
  ],
  hsl: [
    { label: "Hue", max: 359, read: (rgb: Rgb) => `${rgbToHsl(rgb).hue}` },
    { label: "Saturation", max: 100, read: (rgb: Rgb) => `${rgbToHsl(rgb).saturation}` },
    { label: "Lightness", max: 100, read: (rgb: Rgb) => `${rgbToHsl(rgb).lightness}` },
  ],
});

/**
 * The color a model's fields read as typed, or null when any field reads as no color.
 */
export function readFields(model: ColorModel, typed: readonly string[]): Rgb | null {
  if (model === "hex") return hexToRgb(parseHexInput(typed[0] ?? ""));
  const values = FIELDS[model].map((field, index) => parseChannel(typed[index], field.max ?? 0));
  const [first, second, third] = values;
  if (typeof first !== "number" || typeof second !== "number" || typeof third !== "number") {
    return null;
  }
  return model === "rgb"
    ? { red: first, green: second, blue: third }
    : hslToRgb({ hue: first, saturation: second, lightness: third });
}

/**
 * Each field's text for a color.
 */
function fieldTexts(model: ColorModel, hsb: Hsb): string[] {
  const rgb = hsbToRgb(hsb);
  return FIELDS[model].map((field) => field.read(rgb));
}

/**
 * The spectrum's handle moved by a key, or null for a key it does not take.
 */
export function spectrumKey(hsb: Hsb, key: string, large: boolean): Hsb | null {
  const step = large ? 0.1 : 0.01;
  const move = (saturation: number, brightness: number): Hsb => ({
    hue: hsb.hue,
    saturation: clamp(hsb.saturation + saturation, 0, 1),
    brightness: clamp(hsb.brightness + brightness, 0, 1),
  });
  switch (key) {
    case "ArrowLeft":
      return move(-step, 0);
    case "ArrowRight":
      return move(step, 0);
    case "ArrowUp":
      return move(0, step);
    case "ArrowDown":
      return move(0, -step);
    default:
      return null;
  }
}

/**
 * The saturation and brightness at a point of the spectrum's box, held inside it.
 */
export function spectrumAt(
  hue: number,
  box: { readonly left: number; readonly top: number; readonly width: number; height: number },
  at: { readonly x: number; readonly y: number },
): Hsb {
  const across = box.width > 0 ? (at.x - box.left) / box.width : 0;
  const down = box.height > 0 ? (at.y - box.top) / box.height : 0;
  return { hue, saturation: clamp(across, 0, 1), brightness: clamp(1 - down, 0, 1) };
}

/**
 * The custom color picker.
 */
export function ColorPicker(props: ColorPickerProps): ReactNode {
  const opened = hexToRgb(props.initial);
  const [hsb, setHsb] = useState<Hsb>(opened === null ? START : rgbToHsb(opened));
  const [model, setModel] = useState<ColorModel>(props.model ?? "hex");
  const [typed, setTyped] = useState<string[]>(() => fieldTexts(props.model ?? "hex", hsb));
  const [invalid, setInvalid] = useState(false);
  // A color from the spectrum or the hue: the fields follow it, and the board shows it.
  const show = (next: Hsb) => {
    setHsb(next);
    setTyped(fieldTexts(model, next));
    setInvalid(false);
    props.onPreview(rgbToHex(hsbToRgb(next)));
  };
  const commit = (next: Hsb) => props.onCommit(rgbToHex(hsbToRgb(next)));
  return (
    <div className="flex flex-col gap-2" data-color-picker="">
      <Spectrum hsb={hsb} show={show} commit={commit} />
      <HueSlider hsb={hsb} show={show} commit={commit} />
      <div className="flex items-center gap-2">
        <Nui.SegmentedControl
          size="sm"
          label="Color model"
          items={[
            { label: "Hex", value: "hex" },
            { label: "RGB", value: "rgb" },
            { label: "HSL", value: "hsl" },
          ]}
          value={model}
          onValueChange={(value) => {
            const next = COLOR_MODELS.find((each) => each === value) ?? "hex";
            setModel(next);
            setTyped(fieldTexts(next, hsb));
            setInvalid(false);
          }}
        />
        {props.onDropper === undefined ? null : (
          <Nui.Button
            variant="ghost"
            size="icon-sm"
            icon={DROPPER_ICON}
            aria-label="Pick a color from the board"
            data-tip="Pick a color from the board"
            data-dropper=""
            onClick={props.onDropper}
          />
        )}
      </div>
      <Fields
        model={model}
        typed={typed}
        invalid={invalid}
        onType={(next) => {
          setTyped(next);
          const rgb = readFields(model, next);
          setInvalid(false);
          if (rgb === null) return;
          setHsb(rgbToHsb(rgb));
          props.onPreview(rgbToHex(rgb));
        }}
        onEnter={() => {
          const rgb = readFields(model, typed);
          if (rgb === null) setInvalid(true);
          else props.onCommit(rgbToHex(rgb));
        }}
      />
    </div>
  );
}

/**
 * What the spectrum and the hue slider are given: the color now, how to show one, how to apply.
 */
interface PartProps {
  readonly hsb: Hsb;
  show(next: Hsb): void;
  commit(next: Hsb): void;
}

/**
 * The spectrum: saturation across, brightness down, for the hue; a press or a drag shows the
 * color, letting go applies it.
 */
function Spectrum(props: PartProps): ReactNode {
  const { hsb } = props;
  const dragging = useRef(false);
  const at = (event: PointerEvent<HTMLDivElement>) =>
    spectrumAt(hsb.hue, event.currentTarget.getBoundingClientRect(), {
      x: event.clientX,
      y: event.clientY,
    });
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Saturation and brightness"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(hsb.saturation * 100)}
      aria-valuetext={`Saturation ${Math.round(hsb.saturation * 100)}%, brightness ${
        Math.round(hsb.brightness * 100)
      }%`}
      className="nui-focus relative h-28 w-full cursor-crosshair touch-none rounded-md"
      style={{
        background: `linear-gradient(to top, #000, transparent), ` +
          `linear-gradient(to right, #fff, hsl(${Math.round(hsb.hue)} 100% 50%))`,
      }}
      data-spectrum=""
      onPointerDown={(event) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        props.show(at(event));
      }}
      onPointerMove={(event) => {
        if (dragging.current) props.show(at(event));
      }}
      onPointerUp={(event) => {
        if (!dragging.current) return;
        dragging.current = false;
        props.commit(at(event));
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === "Enter") {
          event.preventDefault();
          props.commit(hsb);
          return;
        }
        const next = spectrumKey(hsb, event.key, event.shiftKey);
        if (next === null) return;
        event.preventDefault();
        props.show(next);
      }}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          left: `${hsb.saturation * 100}%`,
          top: `${(1 - hsb.brightness) * 100}%`,
          boxShadow: "0 0 0 2px #fff, 0 0 0 3px rgb(0 0 0 / 0.4)",
        }}
      />
    </div>
  );
}

/**
 * The hue slider, a rainbow: moving it shows the color, letting go or Enter applies it.
 */
function HueSlider(props: PartProps): ReactNode {
  const { hsb } = props;
  const hueOf = (value: string): Hsb => ({ ...hsb, hue: clamp(Number(value), 0, 359) });
  return (
    <input
      type="range"
      min={0}
      max={359}
      step={1}
      value={Math.round(hsb.hue)}
      aria-label="Hue"
      className="nui-focus h-3 w-full cursor-pointer appearance-none rounded-full"
      style={{
        background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
      }}
      data-hue=""
      onChange={(event) => props.show(hueOf(event.currentTarget.value))}
      onPointerUp={(event) => props.commit(hueOf(event.currentTarget.value))}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        props.commit(hsb);
      }}
    />
  );
}

/**
 * The model's fields, side by side, outlined in red when Enter found no color in them.
 */
function Fields(
  props: {
    readonly model: ColorModel;
    readonly typed: readonly string[];
    readonly invalid: boolean;
    onType(next: string[]): void;
    onEnter(): void;
  },
): ReactNode {
  const fields = FIELDS[props.model];
  return (
    <div className="flex gap-1" data-color-fields={props.model}>
      {fields.map((field, index) => (
        <Nui.Input
          key={`${props.model}-${field.label}`}
          size="sm"
          mono={field.max === null}
          aria-label={field.label}
          placeholder={field.max === null ? "#RRGGBB" : field.label}
          data-tip={field.label}
          maxLength={field.max === null ? 16 : 3}
          inputMode={field.max === null ? "text" : "numeric"}
          value={props.typed[index] ?? ""}
          invalid={props.invalid}
          autoFocus={index === 0}
          onChange={(event) => {
            const next = [...props.typed];
            next[index] = event.currentTarget.value;
            props.onType(next);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            props.onEnter();
          }}
        />
      ))}
    </div>
  );
}
