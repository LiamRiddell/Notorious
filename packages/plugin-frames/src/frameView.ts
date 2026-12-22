/**
 * @module
 * The frame's view: its card is the kit's Frame, whose name sits in a band 24 units above the
 * frame, so the card starts there and its height is the frame's own. Its name is edited in that
 * band at every zoom: a double click on the band, Enter, Rename in its menu and adding one open
 * it with all of it selected, so typing replaces it. The name is the same size on screen at every
 * zoom, so opening it never moves the view. A single click selects and never edits, and typing
 * with it selected opens nothing. The frames plugin hands it to the page as the frame kind's
 * view (#1544, ADR-0387); while the plugin is off a frame is the read-only placeholder.
 */
import { FRAME } from "@notorious/model/blocks";
import {
  type AddTool,
  ALIGN_SECTION,
  type BlockContext,
  type BlockKindView,
  type EditRequest,
  editRow,
  keptRows,
  type KindInstance,
  lazyEditing,
  LOCK_SECTION,
  type MenuRow,
  plainInstance,
  type Point,
  SECTION_GROUP,
  SECTION_ORDER,
  styleSections,
  type ToolbarControl,
  type ToolbarSection,
  UNLOCK_SECTION,
} from "@notorious/app/plugin";
import { translate, worded } from "./framesWords.ts";
import { FrameCard, KIT_FRAME_BAND } from "./frameCard.tsx";
import { FRAME_CHOICES, framePresetFor } from "./frameToolChoices.ts";
import {
  CLIP_SECTION,
  CONTENT_SECTION,
  FIT_SECTION,
  FORMAT_SECTION,
  PRESENT_SECTION,
  SELECT_CONTENTS_SECTION,
} from "./frameToolbar.ts";

/**
 * The frame's editor, loaded on the first edit or when the board is idle (#95, ADR-0122), its
 * read-only card shown until then.
 */
const EDITOR = lazyEditing(
  "frame",
  () => import("./frameNameEditor.tsx").then((module) => module.FrameNameEditor),
  FrameCard,
);

/**
 * The frame's name, all of it selected.
 */
const NAME_SELECTED: EditRequest = Object.freeze({ field: "title", entry: "select-all" });

/**
 * The frame's toolbar, in the reference whiteboard's order: Rename, which opens its name in the
 * band with all of it selected, as Enter does, and its format (#179); its fill, made from its style
 * declaration (#199); Hide contents, Clip content (#134), Fit to contents (#179) and Select
 * contents (#54); Present from here, in Align's slot (#1893); and Lock, or Unlock alone on a frame
 * locked in place (#136).
 */
const FRAME_TOOLBAR: readonly ToolbarSection[] = Object.freeze([
  ...styleSections(FRAME.style),
  FORMAT_SECTION,
  CONTENT_SECTION,
  CLIP_SECTION,
  FIT_SECTION,
  SELECT_CONTENTS_SECTION,
  Object.freeze({
    id: "name",
    order: SECTION_ORDER.name,
    priority: 40,
    group: SECTION_GROUP.shape,
    mode: "block",
    controls: Object.freeze([
      worded<ToolbarControl>("frame.rename", {
        id: "rename",
        kind: "button",
        icon: "pencil",
        shortcut: "Enter",
        action: Object.freeze({ edit: NAME_SELECTED }),
        state: () => undefined,
        enabled: () => true,
      }),
    ]),
  }),
  ALIGN_SECTION,
  PRESENT_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The frame's menu rows for the frames selected now (#31, #1893), the four kind rows of the reference whiteboard's frame
 * menu at the head of the one menu (K10): Rename (F2), Zoom to frame (Shift+2), Export frame as
 * image and Copy link to frame, the last two the Frames panel's own rows (#236, #1309) in the
 * frame's menu too. Fit to contents and Select contents stay on the bar, and Remove frame, keep
 * contents (`app.selection.unwrap`) is the palette's and an agent's: Ctrl+Backspace is Clear
 * content, as in the reference whiteboard (ADR-0417).
 */
export function frameMenuRows(ids: readonly string[]): readonly MenuRow[] {
  return Object.freeze([
    { ...editRow({ edit: NAME_SELECTED }), label: translate("frame.rename"), kbd: "F2" },
    {
      id: "zoom-to-frame",
      label: translate("frame.zoom"),
      icon: "scan",
      kbd: "Shift 2",
      does: { command: "app.view.fit_selection", input: {} },
    },
    {
      id: "export-frame",
      label: translate("frame.exportImage"),
      icon: "download",
      does: { command: "app.export.open", input: { format: "png", blocks: [...ids] } },
    },
    {
      id: "copy-frame-link",
      label: translate("frame.copyLink"),
      icon: "link",
      does: { command: "app.selection.copy_link", input: { ids: [...ids] } },
    },
  ]);
}

/**
 * The frame's instance: its rows made again each time the selected frames change, since Fit to
 * contents names them, and its toolbar fixed.
 */
function frameInstance(context: BlockContext<"frame">): KindInstance {
  const read = () => frameMenuRows(context.blocks().map((block) => block.id));
  const kept = keptRows(read);
  return {
    ...plainInstance([], FRAME_TOOLBAR),
    changed: kept.renew,
    menuRows: kept.rows,
  };
}

/**
 * The frame's view.
 */
export const FRAME_VIEW: BlockKindView<"frame"> = Object.freeze({
  kind: "frame",
  definition: FRAME,
  tool: worded<AddTool>("frame.name", {
    get description() {
      return translate("frame.toolDescription");
    },
    key: "F",
    keyWhen: "canvas",
    railPlace: 6,
    icon: "frame",
    // The kit's rail draws its Frame flyout beside the slot, filled with the presets as tiles
    // (#86); the choice in use sets what a click places.
    kitFlyout: "frame",
    variants: FRAME_CHOICES,
    addPreset: framePresetFor,
  }),
  card: Object.freeze({ Body: FrameCard, offsetTop: -KIT_FRAME_BAND, measuresHeight: false }),
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["title"] as const),
    onEnter: NAME_SELECTED,
    // A double click on the name puts the caret where it was pressed (ADR-0417 T2).
    onPointer: (at: Point): EditRequest => ({ field: "title", entry: "pointer", caret: at }),
    textSize: () => null,
  }),
  opens: null,
  makes: Object.freeze([]),
  toolbar: FRAME_TOOLBAR,
  // The most its bar is wide (#1794): the reference whiteboard's frame bar holds 8 controls (Custom ratio, Fill, Convert to,
  // Frame style, Lock, Hide, Translate, More; fiveStars parity kinds/frame.md), about 400 wide as the
  // kit draws them; 10% more is 440 until the measurement harness reads the reference whiteboard's.
  toolbarWidth: 440,
  mount: (context: BlockContext<"frame">) => frameInstance(context),
});
