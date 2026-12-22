/**
 * @module
 * The Frames panel (#104), run in both themes: open with no frames, with three (one nested, one
 * hiding its content) going to a frame by its row and by Alt with Right and Left, and with 500
 * frames drawn only where they are in view; the third frame dragged to the top (#139); and the
 * frames as thumbnails; a frame exported, and a frame's link copied from its row and followed
 * back (#1309); rows fading in, leaving and gliding as frames come and go, and still under reduced
 * motion (#1711). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { speaksPluginWords } from "../../../storybook/harness/pluginLanguagePlays.ts";
import { framesDragDrops, framesDragHeld } from "../../../storybook/harness/rowDragPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  framesPanelCopiesAFrameLink,
  framesPanelDropMatchesKeyboard,
  framesPanelExportsAFrame,
  framesPanelGoesToFrames,
  framesPanelReorders,
  framesPanelShowsThumbnails,
  longFramesListScrolls,
} from "../../../storybook/harness/framesPanelPlays.ts";
import { settledHarness } from "../../../storybook/harness/boardPlays.ts";
import {
  framesRowsMove,
  framesRowsStillReduced,
} from "../../../storybook/harness/framesRowMotionPlays.ts";

/**
 * Opens the panel and leaves it open, as a person sees it.
 */
async function openFramesPanel(): Promise<void> {
  const state = await settledHarness();
  state.run("app.frames.toggle", { visible: true });
}

/**
 * The board with its Frames panel, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Frames panel",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames-panel", count: 0, zoom: 0, contextUi: true, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A board with no frames: the panel says how to make one.
 */
export const NoFrames: Story<BoardStoryArgs> = {
  name: "No frames",
  args: { fixture: "many-frames", count: 0 },
  play: openFramesPanel,
};

/**
 * Three frames, one nested and one hiding its content, left open.
 */
export const ThreeFrames: Story<BoardStoryArgs> = {
  name: "Three frames, nested and hidden",
  play: openFramesPanel,
};

/**
 * A click on a row, then Alt with Right and Left, go to frames; Close closes the panel.
 */
export const GoToFrames: Story<BoardStoryArgs> = {
  name: "Go to a frame",
  play: framesPanelGoesToFrames,
};

/**
 * 500 frames: only the rows in view are drawn, and the last goes to its frame.
 */
export const ManyFrames: Story<BoardStoryArgs> = {
  name: "500 frames",
  args: { fixture: "many-frames", count: 500 },
  play: longFramesListScrolls,
};

/**
 * The third row dragged to the top moves its frame for everyone; Escape cancels; undo puts it back.
 */
export const DragToReorder: Story<BoardStoryArgs> = {
  name: "Drag a frame to the top",
  play: framesPanelReorders,
};

/**
 * A frame someone adds fades its row in; one they remove fades out and the rows below close up.
 */
export const RowsMove: Story<BoardStoryArgs> = {
  name: "Rows fade in, leave and close up as frames come and go",
  tags: ["unsteady-picture"],
  play: framesRowsMove,
};

/**
 * Under reduced motion the same changes land at once.
 */
export const RowsReducedMotion: Story<BoardStoryArgs> = {
  name: "Reduced motion: rows land at once",
  play: framesRowsStillReduced,
};

/**
 * Thumbnails: a picture of each frame over its name; List takes them away.
 */
export const Thumbnails: Story<BoardStoryArgs> = {
  name: "Thumbnails",
  play: framesPanelShowsThumbnails,
};

/**
 * A row's Export as image: the export opens on that frame, its hidden content in the picture.
 */
export const ExportAFrame: Story<BoardStoryArgs> = {
  name: "Export a frame as an image",
  play: framesPanelExportsAFrame,
};

/**
 * A row's Copy link: a link to that frame, the selection and the view left as they were, followed
 * back with Go to block; the menu of a frame someone else removes closes.
 */
export const CopyAFrameLink: Story<BoardStoryArgs> = {
  name: "Copy a link to a frame",
  play: framesPanelCopiesAFrameLink,
};

/**
 * The open panel with no frames, accented and longer: its words are the frames plugin's own
 * (ADR-0401), and the Frames panel's language checks moved here from the app's.
 */
export const NoFramesAccentedAndLonger: Story<BoardStoryArgs> = {
  name: "No frames, accented and longer",
  args: { fixture: "many-frames", count: 0 },
  globals: { language: "en-XA" },
  play: async (context) => {
    await openFramesPanel();
    await speaksPluginWords("en-XA", ["frm.none", "frm.hint"])(context);
  },
};

/**
 * A row held over another: it shows pressed, and the insertion line with its dot shows above the
 * row it would land beside (design specification 4.22). The picture is taken mid-drag.
 */
export const DragHeld: Story<BoardStoryArgs> = {
  name: "A frame row dragged, the insertion line shown",
  args: { chrome: true },
  play: framesDragHeld,
};

/**
 * A row dropped above the first moves its frame to the top; Escape moves nothing.
 */
export const DragToTheTop: Story<BoardStoryArgs> = {
  name: "Drag the last frame to the top",
  args: { chrome: true },
  play: framesDragDrops,
};

/**
 * A drop and Alt with Up give the same order: one press moves a frame one place, which is the
 * dropped order, and Alt with Down steps back.
 */
export const DropMatchesKeyboard: Story<BoardStoryArgs> = {
  name: "A drop and Alt with Up or Down give the same order",
  args: { chrome: true },
  play: framesPanelDropMatchesKeyboard,
};
