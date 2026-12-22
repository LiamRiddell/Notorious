/**
 * @module
 * The board's side panel (#453), in both themes: Activity with an agent's thread waiting for
 * Accept or Discard, a thread decided on another device, an empty board and a writer with a
 * hostile name; History's lane graph, an empty board, hundreds of points and a hostile name; and
 * the banner over a moment viewed read only. The long panels (#1446): a log of 10,000 entries
 * drawing a screenful, entries arriving while scrolled, the keyboard kept across scrolling,
 * earlier pages read on scrolling up, and the log open over the 10,000 block board as the
 * performance probe measures it. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import {
  bannerBackToNow,
  emptyBoard,
  hostileNameIsText,
  manyPoints,
  pointOpens,
  threadDecidedElsewhere,
  threadDecisions,
} from "../../../storybook/harness/recordPanelPlays.ts";
import {
  type RecordPanelArgs,
  RecordPanelStory,
} from "../../../storybook/harness/recordPanelStory.tsx";
import {
  arrivalsKeepThePlace,
  earlierPagesRead,
  keyboardKeptAcrossScroll,
  longLogDrawsAScreenful,
  manyPointsWindowed,
} from "../../../storybook/harness/longListPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The panel over an empty board area.
 */
const meta: StoryMeta<RecordPanelArgs> = {
  title: "Board/Record panel",
  render: (args) => <RecordPanelStory {...args} />,
  args: { state: "activity" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Activity: an agent's open thread offers Accept and Discard.
 */
export const ActivityThread: Story<RecordPanelArgs> = {
  name: "Activity, a thread waiting",
  play: threadDecisions,
};

/**
 * Activity: a thread decided on another device offers neither.
 */
export const ActivityDecidedElsewhere: Story<RecordPanelArgs> = {
  name: "Activity, decided on another device",
  args: { state: "activity-decided" },
  play: threadDecidedElsewhere,
};

/**
 * Activity: nothing has happened yet.
 */
export const ActivityEmpty: Story<RecordPanelArgs> = {
  name: "Activity, an empty board",
  args: { state: "activity-empty" },
  play: emptyBoard,
};

/**
 * Activity: a writer whose name is markup is drawn as text.
 */
export const ActivityHostile: Story<RecordPanelArgs> = {
  name: "Activity, a hostile name",
  args: { state: "activity-hostile" },
  play: hostileNameIsText,
};

/**
 * History: the lane graph, one lane per writer, a point opening that moment.
 */
export const HistoryGraph: Story<RecordPanelArgs> = {
  name: "History, the lane graph",
  args: { state: "history" },
  play: pointOpens,
};

/**
 * History: a moment is on screen.
 */
export const HistoryViewing: Story<RecordPanelArgs> = {
  name: "History, viewing a moment",
  args: { state: "history-viewing" },
  play: bannerBackToNow,
};

/**
 * History: no change yet.
 */
export const HistoryEmpty: Story<RecordPanelArgs> = {
  name: "History, an empty board",
  args: { state: "history-empty" },
  play: emptyBoard,
};

/**
 * History: hundreds of points, a screenful drawn, Home and End reaching either end.
 */
export const HistoryMany: Story<RecordPanelArgs> = {
  name: "History, hundreds of points",
  args: { state: "history-many" },
  play: async () => {
    await manyPoints();
    await manyPointsWindowed();
  },
};

/**
 * Activity: 10,000 entries, a screenful drawn, open at the newest.
 */
export const ActivityLong: Story<RecordPanelArgs> = {
  name: "Activity, 10,000 entries",
  args: { state: "activity-long" },
  play: longLogDrawsAScreenful,
};

/**
 * Activity: entries arriving while scrolled up keep the reader's place; at the end the newest is
 * followed.
 */
export const ActivityArriving: Story<RecordPanelArgs> = {
  name: "Activity, entries arriving while scrolled",
  // Which entries have arrived and where the log is scrolled when the picture is taken depend on how fast the machine draws (#1322, ADR-0020).
  tags: ["unsteady-picture"],
  args: { state: "activity-long" },
  play: arrivalsKeepThePlace,
};

/**
 * Activity: the row with the keyboard stays focused when scrolled away, and the keys reach any
 * row.
 */
export const ActivityKeyboard: Story<RecordPanelArgs> = {
  name: "Activity, the keyboard across 10,000 entries",
  args: { state: "activity-long" },
  play: keyboardKeptAcrossScroll,
};

/**
 * Activity: scrolled to the top, earlier pages are read and the reader's place kept.
 */
export const ActivityEarlier: Story<RecordPanelArgs> = {
  name: "Activity, earlier pages read",
  // Where the log ends up after each earlier page is read depends on how fast the machine draws (#1322, ADR-0020).
  tags: ["unsteady-picture"],
  args: { state: "activity-paged" },
  play: earlierPagesRead,
};

/**
 * Activity: the 10,000 entry log open over the 10,000 block board, as `deno task
 * storybook:perf --activity` scrolls it while writers add entries and types into a note.
 */
export const ActivityOverBoard: Story<RecordPanelArgs> = {
  name: "Activity over the 10,000 block board",
  args: { state: "activity-over-board" },
  play: longLogDrawsAScreenful,
};

/**
 * History: a writer whose name is markup is drawn as text.
 */
export const HistoryHostile: Story<RecordPanelArgs> = {
  name: "History, a hostile name",
  args: { state: "history-hostile" },
  play: hostileNameIsText,
};
