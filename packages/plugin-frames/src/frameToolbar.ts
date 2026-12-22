/**
 * @module
 * The frame's own toolbar sections, as the reference whiteboard's frame bar holds them (#179): its
 * format, a menu naming the preset it has (Custom, A4, 16:9…) whose choices run
 * `board.frame.preset` on every selected frame; Hide contents, a toggle that runs
 * `board.frame.hide`, or `board.frame.show` once every selected frame is hidden; Clip content, a
 * toggle that runs `board.frame.clip` on, or off once every selected frame clips (#134); and Fit to
 * contents, which runs `board.frame.fit` on them all; and Present from here (#1893), which runs
 * `app.view.present` at the selected frame. Each press is one change and one undo step (presenting
 * changes nothing on the board), and each is an agent's tool too.
 */
import type { SceneBlock } from "@notorious/canvas/plugin";
import {
  type ControlChoice,
  type ControlState,
  SECTION_GROUP,
  SECTION_ORDER,
  type SelectionView,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import { worded } from "./framesWords.ts";
import { FORMAT_PRESET_CHOICES } from "./frameToolChoices.ts";

/**
 * The preset a frame has: the one it stores, or custom when it stores none.
 */
function presetOf(block: SceneBlock): string {
  return block.preset ?? "custom";
}

/**
 * The preset every selected frame has, or `mixed` when they differ.
 */
export function presetState(selection: SelectionView): ControlState {
  const [first, ...rest] = selection.blocks;
  if (first === undefined) return undefined;
  const preset = presetOf(first);
  return rest.every((block) => presetOf(block) === preset) ? preset : "mixed";
}

/**
 * On when every selected frame hides its contents, off when none does, and mixed in between.
 */
export function hiddenState(selection: SelectionView): ControlState {
  const blocks = selection.blocks;
  if (blocks.length === 0) return undefined;
  let hidden = 0;
  for (const block of blocks) if (block.contentHidden === true) hidden++;
  if (hidden === 0) return false;
  return hidden === blocks.length ? true : "mixed";
}

/**
 * On when every selected frame clips its contents, off when none does, and mixed in between.
 */
export function clippedState(selection: SelectionView): ControlState {
  const blocks = selection.blocks;
  if (blocks.length === 0) return undefined;
  let clipped = 0;
  for (const block of blocks) if (block.clip === true) clipped++;
  if (clipped === 0) return false;
  return clipped === blocks.length ? true : "mixed";
}

/**
 * The input that clips every selected frame, or that stops them all clipping.
 */
function clipInput(
  clip: boolean,
): (selection: SelectionView) => readonly { readonly ids: readonly string[]; clip: boolean }[] {
  return (selection) => framesInput(selection).map((input) => ({ ...input, clip }));
}

/**
 * The one input naming every selected frame, or none for no frame.
 */
function framesInput(
  selection: SelectionView,
): readonly { readonly ids: readonly string[] }[] {
  const ids = selection.blocks.map((block) => block.id);
  return ids.length === 0 ? [] : [{ ids }];
}

/**
 * Each preset as a choice of the format menu, setting it on every selected frame.
 */
const FORMAT_CHOICES: readonly ControlChoice[] = Object.freeze(
  FORMAT_PRESET_CHOICES.map((choice): ControlChoice =>
    Object.freeze({
      id: choice.id,
      // The name is read when the menu is drawn, in the language shown then.
      get label(): string {
        return choice.label;
      },
      icon: choice.icon,
      command: "board.frame.preset",
      inputs: (selection: SelectionView) =>
        selection.blocks.map((block) => ({ id: block.id, preset: choice.id })),
    })
  ),
);

/**
 * The frame's format: a menu naming its preset, Mixed over frames of several.
 */
export const FORMAT_SECTION: ToolbarSection = Object.freeze({
  id: "frame.format",
  order: SECTION_ORDER.format,
  priority: 35,
  group: SECTION_GROUP.shape,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.frame.format", {
      id: "format",
      kind: "menu",
      icon: "frame",
      action: Object.freeze({ choices: FORMAT_CHOICES }),
      state: presetState,
      enabled: () => true,
    }),
  ]),
});

/**
 * Hiding what the frames hold behind a cover, or showing it again.
 */
export const CONTENT_SECTION: ToolbarSection = Object.freeze({
  id: "frame.content",
  order: SECTION_ORDER.content,
  priority: 22,
  group: SECTION_GROUP.contents,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.frame.hideContents", {
      id: "hide",
      kind: "toggle",
      icon: "eye-off",
      action: Object.freeze({
        command: "board.frame.hide",
        inputs: framesInput,
        whenOn: Object.freeze({ command: "board.frame.show", inputs: framesInput }),
      }),
      state: hiddenState,
      enabled: () => true,
    }),
  ]),
});

/**
 * Selecting what the frames hold directly (#54), through `app.selection.contents`.
 */
export const SELECT_CONTENTS_SECTION: ToolbarSection = Object.freeze({
  id: "frame.select",
  order: SECTION_ORDER.selectContents,
  priority: 16,
  group: SECTION_GROUP.contents,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.frame.selectContents", {
      id: "select",
      kind: "button",
      icon: "square-dashed-mouse-pointer",
      action: Object.freeze({ command: "app.selection.contents", inputs: () => [{}] }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * Clipping what the frames hold at their edges, or letting it overflow again (#134).
 */
export const CLIP_SECTION: ToolbarSection = Object.freeze({
  id: "frame.clip",
  order: SECTION_ORDER.clip,
  priority: 20,
  group: SECTION_GROUP.contents,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.frame.clipContent", {
      id: "clip",
      kind: "toggle",
      icon: "minimize-2",
      action: Object.freeze({
        command: "board.frame.clip",
        inputs: clipInput(true),
        whenOn: Object.freeze({ command: "board.frame.clip", inputs: clipInput(false) }),
      }),
      state: clippedState,
      enabled: () => true,
    }),
  ]),
});

/**
 * Fitting the frames to what they hold.
 */
export const FIT_SECTION: ToolbarSection = Object.freeze({
  id: "frame.fit",
  order: SECTION_ORDER.fit,
  priority: 18,
  group: SECTION_GROUP.contents,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.frame.fitToContents", {
      id: "fit",
      kind: "button",
      icon: "fit",
      action: Object.freeze({ command: "board.frame.fit", inputs: framesInput }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * The input that presents from the one selected frame: `app.view.present` names the frame to
 * start at, so two or more frames name none and the control is dimmed.
 */
function presentInput(selection: SelectionView): readonly { readonly frame: string }[] {
  const [only, ...rest] = selection.blocks;
  return only === undefined || rest.length > 0 ? [] : [{ frame: only.id }];
}

/**
 * Presenting from the selected frame (#1893), in the slot Align takes for two or more blocks: it
 * runs `app.view.present` with the frame, the presentations plugin's command, so it is not drawn
 * while that plugin is off.
 */
export const PRESENT_SECTION: ToolbarSection = Object.freeze({
  id: "frame.present",
  order: SECTION_ORDER.layout,
  priority: 17,
  mode: "block",
  shows: (selection: SelectionView) => selection.blocks.length === 1,
  controls: Object.freeze([
    worded<ToolbarControl>("bar.frame.presentFromHere", {
      id: "present",
      kind: "button",
      icon: "play",
      action: Object.freeze({ command: "app.view.present", inputs: presentInput }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});
