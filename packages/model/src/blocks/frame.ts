/**
 * @module
 * The frame: a named region that holds other blocks. It sits under every card, its inside is
 * board (a press there draws a marquee), a marquee selects it only when it holds all of it, and
 * any handle resizes it. A new frame is named "Frame N", one more than the highest such name on
 * the board, as in the reference whiteboard. It is written to JSON Canvas as a group labeled with its name ("Untitled frame"
 * when it has none, the word the board, the card and the name field show); in Markdown its blocks are written as their own files and it writes
 * nothing itself.
 */
import { BORDER_STYLES, type FramePreset, isFramePreset } from "@notorious/protocol";
import type { Block } from "./block.ts";
import { type CanvasFrame, defineBlock, type Size } from "./definition.ts";
import type { StyleDeclarations } from "./style.ts";
import { canvasKind, canvasNodeStyle, canvasStyle } from "./exportParts.ts";
import { OPACITY_SHAPE } from "./styleParts.ts";

/**
 * The label a frame with no name is written with: the one untitled word the canvas, the card and
 * the name field show too (#1791). Read back from a file it is no name.
 */
export const UNNAMED_FRAME = "Untitled frame";

/**
 * The most holders one block is read under, so a chain of parents that loops ends.
 */
const MAX_HOLDERS = 32;

/**
 * The names of the frames `block` sits in, the outermost first, read up the chain of its holders
 * (a group between two frames is passed through). A frame with no name of its own is left out, as
 * an unnamed frame says nothing about what it holds, and a holder missing from `byId` ends the
 * chain.
 */
export function framesAround(block: Block, byId: ReadonlyMap<string, Block>): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  let at = block.parent;
  while (at !== null && seen.size < MAX_HOLDERS) {
    if (seen.has(at)) break;
    seen.add(at);
    const holder = byId.get(at);
    if (holder === undefined) break;
    if (holder.kind === "frame" && holder.title.trim() !== "") names.unshift(holder.title.trim());
    at = holder.parent;
  }
  return names;
}

/**
 * The name a new frame takes: "Frame N", one more than the highest "Frame N" already on the
 * board, so names never repeat while frames are added. Names that only look alike (another
 * script's digits, a space too many) do not count.
 */
export function nextFrameName(existing: readonly string[]): string {
  let highest = 0;
  for (const title of existing) {
    const match = /^Frame ([0-9]{1,9})$/.exec(title);
    if (match !== null) highest = Math.max(highest, Number(match[1]));
  }
  return `Frame ${highest + 1}`;
}

/**
 * The size each preset makes a frame, in board units (ADR-0090): paper at 96 units to the inch,
 * portrait; ratios at common screen sizes; devices at a design tool's sizes. `custom` is the size a
 * click with the frame tool makes, the frame's default size.
 */
export const FRAME_PRESET_SIZES: Readonly<Record<FramePreset, Size>> = Object.freeze({
  custom: Object.freeze({ w: 720, h: 460 }),
  a4: Object.freeze({ w: 794, h: 1123 }),
  letter: Object.freeze({ w: 816, h: 1056 }),
  ratio_16_9: Object.freeze({ w: 1280, h: 720 }),
  ratio_4_3: Object.freeze({ w: 1024, h: 768 }),
  ratio_1_1: Object.freeze({ w: 1080, h: 1080 }),
  mobile: Object.freeze({ w: 390, h: 844 }),
  tablet: Object.freeze({ w: 834, h: 1194 }),
  desktop: Object.freeze({ w: 1440, h: 1024 }),
});

/**
 * How far a frame's proportions may drift from its preset's before a resize makes it `custom`:
 * a two hundredth of the preset's ratio, which a handle dragged with Shift held stays inside
 * after its sides are rounded to whole units.
 */
const RATIO_TOLERANCE = 0.005;

/**
 * Whether a frame `w` by `h` keeps the proportions of `preset`, so a resize leaves its preset as
 * it is (ADR-0090). Always true for `custom`, which has no proportions to keep.
 */
export function keepsPreset(preset: FramePreset, w: number, h: number): boolean {
  if (preset === "custom") return true;
  const size = FRAME_PRESET_SIZES[preset];
  const ratio = size.w / size.h;
  return Math.abs(w / h - ratio) <= ratio * RATIO_TOLERANCE;
}

/**
 * What a frame's group node carries of its format: nothing for a `custom` frame that shows and
 * does not clip its content, so files written before frame formats are unchanged.
 */
export function canvasFrame(block: Block): CanvasFrame {
  const preset = block.preset === undefined || block.preset === "custom" ? {} : {
    preset: block.preset,
  };
  const frame = {
    ...preset,
    ...(block.contentHidden === true ? { contentHidden: true as const } : {}),
    ...(block.clip === true ? { clip: true as const } : {}),
  };
  return Object.keys(frame).length === 0 ? {} : { notoriousFrame: frame };
}

/**
 * A frame's format read back from what its group node carries: a preset this build lists, and
 * each flag only when it is exactly true.
 */
export function frameFromCanvas(node: { readonly notoriousFrame?: unknown }): {
  preset?: FramePreset;
  contentHidden?: boolean;
  clip?: boolean;
} {
  const frame: unknown = node.notoriousFrame;
  if (typeof frame !== "object" || frame === null) return {};
  const preset: unknown = Object.hasOwn(frame, "preset") ? Reflect.get(frame, "preset") : null;
  const flag = (name: string) => Object.hasOwn(frame, name) && Reflect.get(frame, name) === true;
  return {
    ...(isFramePreset(preset) && preset !== "custom" ? { preset } : {}),
    ...(flag("contentHidden") ? { contentHidden: true } : {}),
    ...(flag("clip") ? { clip: true } : {}),
  };
}

/**
 * The style a frame is added with: its declared default fill, `white` (the kit's `card`, the
 * reference whiteboard's white frame body, visual pass V8, #3492), stored on the new frame so that
 * it draws white, and so that a frame made before this stays as stored, drawn in the region color
 * it was made with.
 */
export const NEW_FRAME_STYLE: Readonly<{ readonly fill: "white" }> = Object.freeze({
  fill: "white",
});

/**
 * The frame's nouns.
 */
const FRAME_NOUN = Object.freeze({ bare: "frame", indefinite: "a frame", plural: "frames" });

/**
 * The frame's style: the fields it takes, their defaults and their toolbar groups (ADR-0056). Its
 * fill takes an opacity (#215), so a frame can tint the board under it without hiding the grid,
 * and it takes a border as a note does (#216), `auto` its own hairline.
 */
const FRAME_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  fill: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: false,
    // A frame's body is white, as the reference whiteboard's is, edged by its own hairline (visual
    // pass V8, #1872).
    default: "white",
  },
  fillOpacity: OPACITY_SHAPE,
  border: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: true,
    default: "auto",
  },
  borderOpacity: OPACITY_SHAPE,
  borderStyle: { type: "choice", group: "shape", choices: BORDER_STYLES, default: "solid" },
  borderWidth: {
    type: "number",
    group: "shape",
    minimum: 0,
    maximum: 24,
    step: 1,
    auto: false,
    default: 1,
  },
});

/**
 * The frame's definition.
 */
export const FRAME = defineBlock({
  kind: "frame",
  noun: FRAME_NOUN,
  defaultSize: { w: 720, h: 460 },
  minimumSize: { w: 80, h: 80 },
  resize: "free",
  layer: "container",
  marquee: "contain",
  fields: { title: "name", body: false, collapsible: true, target: false, framing: true },
  style: FRAME_STYLE,
  canContain: true,
  rotatable: false,
  flips: false,
  originalSize: () => null,
  solve: false,
  defaultTitle: nextFrameName,
  newStyle: NEW_FRAME_STYLE,
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "name",
    typing: "none",
    activation: "edit",
    onCreate: "edit",
    drawToAdd: "box",
    dots: "selected",
    handles: "corners",
    // Rename, Zoom to frame, Export frame as image and Copy link to frame (#1893).
    kindRows: Object.freeze(["edit", "zoom-to-frame", "export-frame", "copy-frame-link"]),
    // Its name is the one block header above it (design specification §3.6).
    header: Object.freeze({ icon: "frame" }),
  }),
  formats: {
    jsonCanvas: {
      write: (block) => ({
        type: "group",
        label: block.title === "" ? UNNAMED_FRAME : block.title,
        ...canvasStyle(block),
        ...canvasFrame(block),
      }),
      read: (node, place) =>
        node.type === "group" && canvasKind(node, "frame") === "frame"
          ? {
            ...place,
            kind: "frame",
            title: node.label === UNNAMED_FRAME ? "" : node.label,
            ...canvasNodeStyle(node, { style: FRAME_STYLE, noun: FRAME_NOUN }),
            ...frameFromCanvas(node),
          }
          : null,
    },
    markdown: { none: "a frame's blocks are written as their own files" },
    csv: { columns: ["name"], row: (block) => [block.title] },
  },
});

/**
 * Whether a block puts away what it holds: a container whose contents are hidden behind a cover
 * (#128) or that is collapsed to its header row (#3511). The view alone conceals the contents, so
 * they keep their stored places and come back when the frame opens. A block that holds nothing
 * (a collapsed note) hides nothing.
 */
export function hidesContents(
  block: { readonly contentHidden?: boolean; readonly collapsed?: boolean },
  canContain = true,
): boolean {
  return canContain && (block.contentHidden === true || block.collapsed === true);
}
