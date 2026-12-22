/**
 * @module
 * The demo vault's boards as data: the commands that make them, so the same board is made every
 * run and nothing on it is personal. Three boards are made.
 *
 * Roadmap ideas is the hero board: twelve product ideas for an imaginary team-planning app lie
 * about as loose stickies. The scripted model sorts the stickies into three framed themes, so this
 * module also says where each theme's frame goes and where each sticky goes inside it.
 *
 * Research wall is the large board: many stickies in framed clusters, for the zoom and pan clip.
 * Launch plan, the rich board of the README picture, is in launchBoard.ts.
 *
 * ```mermaid
 * flowchart LR
 *   Ideas["IDEAS: twelve, three themes"] --> Loose["heroCommands: scattered"]
 *   Ideas --> Grouped["frameCorner, slotFor: where grouping puts them"]
 *   Wall["wallCommands: clusters of stickies"] --> Board["board.run"]
 *   Loose --> Board
 * ```
 */

/**
 * One command a board run takes: the command's name and its input.
 */
export interface BoardCall {
  readonly command: string;
  readonly input: Readonly<Record<string, unknown>>;
}

/**
 * One product idea: its words, its theme (an index into `THEMES`) and its sticky color.
 */
export interface Idea {
  readonly id: string;
  readonly words: string;
  readonly theme: number;
  readonly color: string;
}

/**
 * The themes the ideas sort into, in frame order from the left.
 */
export const THEMES: readonly string[] = ["Get started", "Work together", "Ship faster"];

/**
 * The twelve ideas, in the order they lie scattered on the board: the themes are mixed on purpose.
 */
export const IDEAS: readonly Idea[] = [
  { id: "idea-1", words: "Live cursors", theme: 1, color: "light_yellow" },
  { id: "idea-2", words: "Guided first board", theme: 0, color: "light_pink" },
  { id: "idea-3", words: "Export to PDF", theme: 2, color: "light_blue" },
  { id: "idea-4", words: "Comment threads", theme: 1, color: "light_green" },
  { id: "idea-5", words: "Template gallery", theme: 0, color: "light_blue" },
  { id: "idea-6", words: "Command palette", theme: 2, color: "light_yellow" },
  { id: "idea-7", words: "Import from Markdown", theme: 0, color: "light_green" },
  { id: "idea-8", words: "Read only share link", theme: 1, color: "light_pink" },
  { id: "idea-9", words: "Offline mode", theme: 2, color: "light_green" },
  { id: "idea-10", words: "Sample vault", theme: 0, color: "light_yellow" },
  { id: "idea-11", words: "Version history", theme: 1, color: "light_blue" },
  { id: "idea-12", words: "Keyboard shortcuts", theme: 2, color: "light_pink" },
];

/**
 * The side of a demo sticky, in board units.
 */
export const STICKY_SIDE = 160;

/**
 * The room around the stickies inside a frame, and the room the frame's title takes above them.
 */
export const FRAME_PADDING = 24;
const FRAME_TITLE_ROOM = 56;

/**
 * The frame's size: two stickies across and two down, with their padding.
 */
export const FRAME_WIDTH = FRAME_PADDING * 3 + STICKY_SIDE * 2;

/**
 * The frame's height: the title's room, the padding and two rows of stickies.
 */
export const FRAME_HEIGHT = FRAME_TITLE_ROOM + FRAME_PADDING * 2 + STICKY_SIDE * 2;

/**
 * The space between two frames, and the board point of the first frame's top left corner.
 */
const FRAME_GAP = 40;
const FRAME_ORIGIN = { x: 40, y: 138 };

/**
 * A point on the board.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * The id of the frame for theme `theme`.
 */
export function frameId(theme: number): string {
  return `theme-frame-${theme + 1}`;
}

/**
 * Where the frame of theme `theme` has its top left corner.
 */
export function frameCorner(theme: number): Point {
  return { x: FRAME_ORIGIN.x + theme * (FRAME_WIDTH + FRAME_GAP), y: FRAME_ORIGIN.y };
}

/**
 * The index of `idea` among the ideas of its theme, in the order `IDEAS` lists them.
 */
export function slotIndex(idea: Idea): number {
  return IDEAS.filter((each) => each.theme === idea.theme).findIndex((each) => each.id === idea.id);
}

/**
 * Where `idea` lies once its theme's frame holds it: two across, then the next row.
 */
export function slotFor(idea: Idea): Point {
  const corner = frameCorner(idea.theme);
  const slot = slotIndex(idea);
  return {
    x: corner.x + FRAME_PADDING + (slot % 2) * (STICKY_SIDE + FRAME_PADDING),
    y: corner.y + FRAME_TITLE_ROOM + FRAME_PADDING +
      Math.floor(slot / 2) * (STICKY_SIDE + FRAME_PADDING),
  };
}

/**
 * Where each idea lies loose: a grid of four columns and three rows, nudged by fixed amounts so it
 * reads as scattered by hand, and the same on every run.
 */
const NUDGES: readonly Point[] = [
  { x: 12, y: -8 },
  { x: -22, y: 16 },
  { x: 30, y: 6 },
  { x: -10, y: -14 },
  { x: 18, y: 22 },
  { x: -28, y: -6 },
  { x: 6, y: 12 },
  { x: -16, y: 20 },
  { x: 24, y: -18 },
  { x: -4, y: 4 },
  { x: 20, y: -10 },
  { x: -24, y: 14 },
];

/**
 * Where `idea` lies loose on the board.
 */
export function loosePlace(index: number): Point {
  const nudge = NUDGES[index % NUDGES.length] ?? { x: 0, y: 0 };
  return { x: 60 + (index % 4) * 360 + nudge.x, y: 50 + Math.floor(index / 4) * 210 + nudge.y };
}

/**
 * The command that adds `idea` as a loose sticky.
 */
export function stickyCall(idea: Idea, index: number): BoardCall {
  const place = loosePlace(index);
  return {
    command: "board.block.add",
    input: {
      block: {
        id: idea.id,
        kind: "sticky",
        x: place.x,
        y: place.y,
        w: STICKY_SIDE,
        h: STICKY_SIDE,
        text: idea.words,
        style: { fill: idea.color },
      },
    },
  };
}

/**
 * The commands that make the hero board: the loose stickies.
 */
export function heroCommands(): BoardCall[] {
  return IDEAS.map(stickyCall);
}

/**
 * The clusters of the large board: a title and the words its stickies draw from.
 */
const WALL_CLUSTERS: readonly { readonly title: string; readonly words: readonly string[] }[] = [
  {
    title: "Interviews",
    words: ["Needs a faster start", "Loses track of notes", "Shares by screenshot"],
  },
  { title: "Onboarding", words: ["Show a sample board", "Skip the tour", "Name the first board"] },
  { title: "Planning", words: ["Roadmap by quarter", "Owners on every card", "Dates that slip"] },
  { title: "Meetings", words: ["Agenda template", "Capture decisions", "Follow up list"] },
  { title: "Reviews", words: ["Comment on a card", "Resolve a thread", "Ask for a look"] },
  { title: "Sharing", words: ["Link for guests", "Export a copy", "Read only view"] },
  { title: "Search", words: ["Find by words", "Jump to a board", "Recent places"] },
  { title: "Speed", words: ["Opens at once", "Never blocks typing", "Works offline"] },
  { title: "Teams", words: ["Roles for guests", "Shared vaults", "Who changed this"] },
  { title: "Agents", words: ["Group the ideas", "Draft the summary", "Tidy the layout"] },
];

/**
 * How many clusters a row of the large board holds, and how many stickies a cluster holds.
 */
const WALL_COLUMNS = 5;

/**
 * How many stickies one cluster of the large board holds.
 */
export const WALL_CLUSTER_SIZE = 36;
const WALL_STICKY_SIDE = 120;
const WALL_STICKY_GAP = 16;
const WALL_ACROSS = 6;
const WALL_FRAME_GAP = 160;

/**
 * The size of one cluster's frame on the large board.
 */
export function wallFrameSize(): { readonly w: number; readonly h: number } {
  const rows = Math.ceil(WALL_CLUSTER_SIZE / WALL_ACROSS);
  return {
    w: WALL_STICKY_GAP + WALL_ACROSS * (WALL_STICKY_SIDE + WALL_STICKY_GAP),
    h: 80 + WALL_STICKY_GAP + rows * (WALL_STICKY_SIDE + WALL_STICKY_GAP),
  };
}

/**
 * The id of cluster `cluster`'s frame on the large board.
 */
export function wallFrameId(cluster: number): string {
  return `wall-frame-${cluster + 1}`;
}

/**
 * The top left corner of cluster `cluster`'s frame on the large board.
 */
export function wallFrameCorner(cluster: number): Point {
  const size = wallFrameSize();
  return {
    x: (cluster % WALL_COLUMNS) * (size.w + WALL_FRAME_GAP),
    y: Math.floor(cluster / WALL_COLUMNS) * (size.h + WALL_FRAME_GAP),
  };
}

/**
 * The sticky colors the large board cycles through.
 */
const WALL_COLORS: readonly string[] = [
  "light_yellow",
  "light_blue",
  "light_green",
  "light_pink",
  "light_yellow",
  "cyan",
];

/**
 * The commands that make the large board: ten framed clusters of `WALL_CLUSTER_SIZE` stickies, 370
 * blocks in all, whose words repeat each cluster's three phrases.
 */
export function wallCommands(): BoardCall[] {
  const size = wallFrameSize();
  const calls: BoardCall[] = [];
  // Each cluster is a frame, then its stickies inside it, so the frame is added first.
  WALL_CLUSTERS.forEach((cluster, clusterIndex) => {
    const corner = wallFrameCorner(clusterIndex);
    calls.push({
      command: "board.block.add",
      input: {
        block: {
          id: wallFrameId(clusterIndex),
          kind: "frame",
          x: corner.x,
          y: corner.y,
          w: size.w,
          h: size.h,
          title: cluster.title,
        },
      },
    });
    for (let slot = 0; slot < WALL_CLUSTER_SIZE; slot++) {
      const phrase = cluster.words[slot % cluster.words.length] ?? cluster.title;
      calls.push(wallStickyCall(clusterIndex, slot, phrase));
    }
  });
  return calls;
}

/**
 * The command that adds sticky `slot` of cluster `clusterIndex` of the large board, in its frame.
 */
function wallStickyCall(clusterIndex: number, slot: number, phrase: string): BoardCall {
  const corner = wallFrameCorner(clusterIndex);
  const pitch = WALL_STICKY_SIDE + WALL_STICKY_GAP;
  return {
    command: "board.block.add",
    input: {
      block: {
        id: `wall-${clusterIndex + 1}-${slot + 1}`,
        kind: "sticky",
        x: corner.x + WALL_STICKY_GAP + (slot % WALL_ACROSS) * pitch,
        y: corner.y + 80 + WALL_STICKY_GAP + Math.floor(slot / WALL_ACROSS) * pitch,
        w: WALL_STICKY_SIDE,
        h: WALL_STICKY_SIDE,
        text: phrase,
        parent: wallFrameId(clusterIndex),
        style: {
          fill: WALL_COLORS[(slot + clusterIndex) % WALL_COLORS.length] ?? "light_yellow",
        },
      },
    },
  };
}

/**
 * The commands that group the ideas into their themes: a frame for each theme, then each sticky
 * moved to its slot and put in its frame. The scripted model asks for these as tool calls, and the
 * shots that need the grouped board make it with them directly.
 */
export function groupingCommands(): BoardCall[] {
  const frames = THEMES.map((title, theme): BoardCall => ({
    command: "board.block.add",
    input: {
      block: {
        id: frameId(theme),
        kind: "frame",
        x: frameCorner(theme).x,
        y: frameCorner(theme).y,
        w: FRAME_WIDTH,
        h: FRAME_HEIGHT,
        title,
      },
    },
  }));
  const moves = IDEAS.map((idea): BoardCall => ({
    command: "board.block.move",
    input: { id: idea.id, x: slotFor(idea).x, y: slotFor(idea).y },
  }));
  const reparents = IDEAS.map((idea): BoardCall => ({
    command: "board.block.reparent",
    input: { id: idea.id, parent: frameId(idea.theme) },
  }));
  return [...frames, ...moves, ...reparents];
}
