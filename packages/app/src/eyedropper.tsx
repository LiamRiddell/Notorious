/**
 * @module
 * The eyedropper over the board (#220, ADR-0181): while it picks, a layer over the cards takes
 * the pointer, so the board neither selects nor moves; a loupe beside the pointer shows the color
 * under it, read from what the block there stores (`colorSample.ts`), its name and its value, Tab
 * cycling Hex, RGB and HSL. A press shows the color on the selected blocks ahead of the core, a
 * drag keeps showing what is under the pointer, and letting go sets it as one
 * `board.block.style` on the selected blocks that take it, then stops. Escape (through
 * `app.board.escape`) or a right-click stops with nothing set. A block locked or held by someone
 * else is left as it is, and a press on the chrome instead of the board is refused, each with a
 * short message.
 *
 * ```mermaid
 * flowchart LR
 *   MOVE["Pointer over the board"] --> SAMPLE["sampleAt: block, part, color"] --> LOUPE["Loupe"]
 *   PRESS["Press, drag"] -->|"previewStyle"| SCREEN["This screen only"]
 *   RELEASE["Let go"] -->|"board.block.style"| SET["One change"] --> STOP["Picking stops"]
 *   ESCAPE["Escape, right-click"] --> STOP
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { colorToHex } from "@notorious/common";
import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { Camera, Point, SceneBlock, SceneTheme } from "@notorious/canvas";
import { blockDefinition, readStyle, resolveStyle } from "@notorious/model/blocks";
import { isCustomColor, isPaletteName, swatchLabel } from "@notorious/ui";
import { hexToRgb, rgbToHsl, swatchFill } from "@notorious/ui/colors";
import {
  type DrawnColors,
  type DropperField,
  sampledColor,
  type SamplePart,
  samplePart,
  takers,
  textUnder,
} from "./colorSample.ts";
import { translate } from "./language.ts";
import { foreignEvent } from "./keyboard/eventOrigin.ts";
import { lockedSkipped } from "./lockSelection.ts";

/**
 * What the eyedropper reads of the scene.
 */
export interface DropperScene {
  readonly camera: Camera;
  readonly theme: SceneTheme;
  blockAt(screen: Point): string | undefined;
  edgeDistance(id: string, screen: Point): number | undefined;
  block(id: string): SceneBlock | undefined;
  locked(id: string): boolean;
  lockedBy(id: string): string | undefined;
  previewStyle(ids: readonly string[], patch: Readonly<Record<string, unknown>> | null): void;
}

/**
 * What the eyedropper reaches: the scene (null while none is drawn), the canvas it reads screen
 * points against, setting a style as one change, and telling the person.
 */
export interface DropperHost {
  scene(): DropperScene | null;
  canvas(): HTMLElement | null;
  restyle(ids: readonly string[], patch: Readonly<Record<string, unknown>>): void;
  say(message: BoardMessage): void;
}

/**
 * What the eyedropper picks for: the blocks and the field.
 */
export interface Picking {
  readonly ids: readonly string[];
  readonly field: DropperField;
}

/**
 * A color sampled: the block it came from (none on the empty board), the part and the color, a
 * palette name or `#rrggbb`.
 */
export interface Sample {
  readonly id: string | null;
  readonly part: SamplePart;
  readonly color: string;
}

/**
 * The ways the loupe writes a color, which Tab cycles through.
 */
export const LOUPE_FORMATS = Object.freeze(["hex", "rgb", "hsl"] as const);

/**
 * One way the loupe writes a color.
 */
export type LoupeFormat = (typeof LOUPE_FORMATS)[number];

/**
 * What the eyedropper says when a press lands on the chrome instead of the board.
 */
export const ON_THE_BOARD = "Pick a color on the board";

/**
 * The colors the theme draws for Auto.
 */
function drawnColors(theme: SceneTheme): DrawnColors {
  return {
    inkOf: (name) => {
      const ink = theme.palette.get(name)?.ink;
      return ink === undefined ? undefined : colorToHex(ink);
    },
    text: colorToHex(theme.cardForeground),
  };
}

/**
 * Whether a block draws its border: a kind that declares one, set to a color, wider than nothing.
 */
function drawsBorder(block: SceneBlock): { readonly draws: boolean; readonly width: number } {
  const definition = blockDefinition(block.kind);
  if (definition === undefined) return { draws: false, width: 0 };
  const style = resolveStyle(definition, readStyle(definition, block.style));
  const width = typeof style.borderWidth === "number" ? style.borderWidth : 0;
  return { draws: style.border !== undefined && style.border !== "none" && width > 0, width };
}

/**
 * The color at `screen` (canvas pixels; `client` the same point in the page's pixels): the block
 * drawn there, the part of it, and the color it stores for that part, or the board's own color.
 * `cardOf` finds the card the page draws for a block, whose text lines say whether the point is
 * over text.
 */
export function sampleAt(
  scene: DropperScene,
  screen: Point,
  client: Point,
  cardOf: (id: string) => Element | null,
): Sample {
  const drawn = drawnColors(scene.theme);
  const board: Sample = { id: null, part: "board", color: colorToHex(scene.theme.canvas) };
  const id = scene.blockAt(screen);
  const block = id === undefined ? undefined : scene.block(id);
  if (id === undefined || block === undefined) return board;
  const border = drawsBorder(block);
  const card = cardOf(id);
  const part = samplePart({
    edge: scene.edgeDistance(id, screen),
    borderWidth: border.width,
    zoom: scene.camera.zoom,
    drawsBorder: border.draws,
    overText: textUnder(card, client.x, client.y),
  });
  const color = sampledColor(block, part, drawn);
  // A fill of none shows what is behind it: the board's own color.
  if (color === undefined || color === "none") return board;
  return { id, part, color };
}

/**
 * The card the page draws for block `id`, or null.
 */
function cardElement(id: string): Element | null {
  return document.querySelector(`[data-block="${CSS.escape(id)}"]`);
}

/**
 * The outcome of setting a sampled color: the blocks it went to, and what to say, if anything.
 */
export interface PickOutcome {
  readonly ids: readonly string[];
  readonly message: string | null;
}

/**
 * The blocks a picked color goes to: those still on the board, not locked or held by someone
 * else, whose kind takes the color in the field; and what to say about the rest.
 */
export function pickTargets(scene: DropperScene, picking: Picking, color: string): PickOutcome {
  const live = picking.ids.flatMap((id) => {
    const block = scene.block(id);
    return block === undefined ? [] : [block];
  });
  const free = live.filter((block) => !scene.locked(block.id) && !scene.lockedBy(block.id));
  const ids = takers(free, picking.field, color);
  if (live.length === 0) return { ids, message: translate("eyd.gone") };
  if (free.length === 0) {
    const holder = live.map((block) => scene.lockedBy(block.id)).find((name) => name !== undefined);
    return {
      ids,
      message: holder === undefined ? lockedSkipped() : translate("eyd.heldBy", { name: holder }),
    };
  }
  if (ids.length === 0) {
    return { ids, message: translate("eyd.noTake", { color: colorName(color) }) };
  }
  if (free.length < live.length) return { ids, message: lockedSkipped() };
  return {
    ids,
    message: ids.length < free.length ? translate("eyd.skipped") : null,
  };
}

/**
 * A color's name as a person reads it: a palette color's name, or its hex in capitals.
 */
export function colorName(color: string): string {
  return isPaletteName(color) ? swatchLabel(color) : color.toUpperCase();
}

/**
 * A color written as `format`: a palette color by the value the theme draws it in.
 */
export function colorValue(color: string, format: LoupeFormat, theme: SceneTheme): string {
  const fill = isCustomColor(color)
    ? color
    : colorToHex(theme.palette.get(color)?.fill ?? Number.NaN);
  const rgb = hexToRgb(fill);
  if (rgb === null) return "";
  if (format === "rgb") return `${rgb.red}, ${rgb.green}, ${rgb.blue}`;
  if (format === "hsl") {
    const hsl = rgbToHsl(rgb);
    return `${hsl.hue}°, ${hsl.saturation}%, ${hsl.lightness}%`;
  }
  return fill.toUpperCase();
}

/**
 * The eyedropper's layer over the board, with its loupe.
 */
export function Eyedropper(
  props: { readonly host: DropperHost; readonly picking: Picking; onDone(): void },
): ReactNode {
  const { host, picking, onDone } = props;
  const [at, setAt] = useState<{ readonly client: Point; readonly sample: Sample } | null>(null);
  const [format, setFormat] = useState<LoupeFormat>("hex");
  const pressed = useRef(false);
  const layer = useRef<HTMLDivElement>(null);
  const cycle = useCallback(() => setFormat((now) => nextFormat(now)), []);
  useDropperKeys(host, layer, cycle);
  // Whatever stops picking takes the preview back.
  useEffect(() => () => host.scene()?.previewStyle(picking.ids, null), [host, picking]);
  const read = (event: PointerEvent<HTMLDivElement>) => {
    const scene = host.scene();
    const box = host.canvas()?.getBoundingClientRect();
    if (scene === null || box === undefined) return null;
    const client = { x: event.clientX, y: event.clientY };
    const screen = { x: client.x - box.left, y: client.y - box.top };
    const sample = sampleAt(scene, screen, client, cardElement);
    setAt({ client, sample });
    if (pressed.current) scene.previewStyle(picking.ids, { [picking.field]: sample.color });
    return sample;
  };
  return (
    <div
      ref={layer}
      className="absolute inset-0 z-[calc(var(--z-canvas)+1)] cursor-crosshair"
      data-eyedropper={picking.field}
      onPointerMove={read}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        pressed.current = true;
        read(event);
      }}
      onPointerUp={(event) => {
        if (!pressed.current) return;
        pressed.current = false;
        const sample = read(event);
        if (sample !== null) finish(host, picking, sample.color, onDone);
      }}
      onPointerLeave={() => setAt(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        onDone();
      }}
    >
      {at === null ? null : <Loupe at={at} format={format} host={host} />}
    </div>
  );
}

/**
 * The next way the loupe writes a color.
 */
function nextFormat(now: LoupeFormat): LoupeFormat {
  return LOUPE_FORMATS[(LOUPE_FORMATS.indexOf(now) + 1) % LOUPE_FORMATS.length] ?? "hex";
}

/**
 * Sets a picked color on the blocks that take it, says why any were left, and stops picking.
 */
function finish(host: DropperHost, picking: Picking, color: string, done: () => void): void {
  const scene = host.scene();
  if (scene === null) return;
  const outcome = pickTargets(scene, picking, color);
  scene.previewStyle(picking.ids, null);
  if (outcome.ids.length > 0) host.restyle(outcome.ids, { [picking.field]: color });
  if (outcome.message !== null) host.say(failure(outcome.message));
  done();
}

/**
 * The window listener for the eyedropper's Tab, which cycles the pick targets. It ignores a press
 * that came out of a tool's shadow root (ADR-0566 addendum).
 */
export function dropperKeyListener(cycle: () => void): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent) => {
    if (foreignEvent(event) || event.key !== "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    cycle();
  };
}

/**
 * Tab cycles the loupe's format while picking, and a press outside the layer (the chrome) is
 * refused with a message, both before anything else on the page hears them.
 */
function useDropperKeys(
  host: DropperHost,
  layer: React.RefObject<HTMLDivElement | null>,
  cycle: () => void,
): void {
  useEffect(() => {
    const onKey = dropperKeyListener(cycle);
    const onPress = (event: globalThis.PointerEvent) => {
      const own = layer.current;
      if (own === null || !(event.target instanceof Node) || own.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      host.say(ON_THE_BOARD);
    };
    addEventListener("keydown", onKey, true);
    addEventListener("pointerdown", onPress, true);
    return () => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("pointerdown", onPress, true);
    };
  }, [host, layer, cycle]);
}

/**
 * The loupe beside the pointer: the color's swatch, its name and its value in the format chosen.
 */
function Loupe(
  props: {
    readonly at: { readonly client: Point; readonly sample: Sample };
    readonly format: LoupeFormat;
    readonly host: DropperHost;
  },
): ReactNode {
  const { at, format, host } = props;
  const theme = host.scene()?.theme;
  const box = host.canvas()?.getBoundingClientRect();
  if (theme === undefined || box === undefined) return null;
  const { color } = at.sample;
  return (
    <div
      role="status"
      aria-live="polite"
      data-loupe={at.sample.part}
      className="pointer-events-none absolute flex items-center gap-[var(--space-2)] rounded-md bg-card px-[var(--space-2)] py-[var(--space-1)] text-card-foreground shadow-[inset_0_0_0_1px_var(--border),var(--shadow-float)]"
      style={{ left: at.client.x - box.left + 16, top: at.client.y - box.top + 16 }}
    >
      <span
        aria-hidden="true"
        className="size-[calc(var(--space-unit)*6)] rounded-full"
        style={{ background: swatchFill(color), boxShadow: "inset 0 0 0 1px var(--border)" }}
      />
      <span className="flex flex-col">
        <span className="text-label font-medium" data-loupe-name="">{colorName(color)}</span>
        <span className="text-caption font-mono text-muted-foreground" data-loupe-value="">
          {colorValue(color, format, theme)}
        </span>
      </span>
    </div>
  );
}
