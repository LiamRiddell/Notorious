/**
 * @module
 * The rich demo board the README's hero picture shows, as data: a frame holding stickies, a note
 * with formatted text, a link card to a public page, a photo (a landscape made here as an SVG, so no
 * stock or copyrighted picture is used), loose stickies, shapes joined by connectors, and the one
 * turn the scripted model answers on it (moving the loose stickies into the frame, which the
 * approval card holds until the person answers).
 *
 * ```mermaid
 * flowchart LR
 *   Svg["landscapeSvg"] --> Store["vault.image.store"]
 *   Store --> Commands["launchBoardCommands"]
 *   Commands --> Board["board.run"]
 *   Turn["TIDY_QUESTION"] --> Batch["tidyToolCall: move and reparent two stickies"]
 * ```
 */
import type { BoardCall } from "./demoBoard.ts";
import type { ScriptedToolCall, ScriptedTurn } from "./scriptedModel.ts";

/**
 * The picture's size in pixels.
 */
export const PICTURE = { width: 1600, height: 1000 } as const;

/**
 * A landscape as SVG text: a morning sky, a sun, three ranges of hills and a lake. It is drawn from
 * shapes and gradients alone, with no text, no script and no outside reference.
 */
export function landscapeSvg(): string {
  const { width, height } = PICTURE;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fb4e6"/><stop offset="0.55" stop-color="#cfe3f3"/><stop offset="1" stop-color="#fbe3c8"/></linearGradient>
<linearGradient id="lake" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fb9d4"/><stop offset="1" stop-color="#4f86a8"/></linearGradient>
<radialGradient id="sun" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff6d6"/><stop offset="1" stop-color="#ffd58a" stop-opacity="0"/></radialGradient>
</defs>
<rect width="${width}" height="${height}" fill="url(#sky)"/>
<circle cx="1150" cy="330" r="260" fill="url(#sun)"/>
<circle cx="1150" cy="330" r="70" fill="#fff3cf"/>
<path d="M0 620 L180 470 L330 560 L520 380 L720 580 L900 470 L1100 600 L1300 440 L1600 620 L1600 720 L0 720 Z" fill="#9db7cf"/>
<path d="M0 700 L220 540 L400 650 L620 500 L860 690 L1060 560 L1280 700 L1450 590 L1600 680 L1600 780 L0 780 Z" fill="#6f9a8f"/>
<path d="M0 780 L260 650 L480 760 L720 640 L980 780 L1240 670 L1600 790 L1600 830 L0 830 Z" fill="#3f6f5f"/>
<rect y="780" width="${width}" height="220" fill="url(#lake)"/>
<path d="M0 830 L260 700 L480 810 L720 690 L980 830 L1240 720 L1600 840 L1600 860 L0 860 Z" fill="#2f5a4d" opacity="0.35"/>
<ellipse cx="1150" cy="880" rx="140" ry="12" fill="#fff3cf" opacity="0.55"/>
<ellipse cx="1150" cy="915" rx="90" ry="8" fill="#fff3cf" opacity="0.4"/>
</svg>`;
}

/**
 * What the vault answers when it stores the picture: the asset and the picture's size.
 */
export interface StoredPicture {
  readonly asset: string;
  readonly width: number;
  readonly height: number;
}

/**
 * The public page the link card stands for, and the words on the card.
 */
export const LINK = {
  href: "https://en.wikipedia.org/wiki/Kanban_board",
  title: "Kanban board - Wikipedia",
} as const;

/**
 * The formatted text of the note: a heading, a line in bold and italic, and a list.
 */
export const BRIEF_TEXT = [
  "## This week",
  "",
  "**Goal:** a calm, *confident* first week.",
  "",
  "- Press kit and demo video ready by Tuesday",
  "- Release notes written in plain words",
  "- Every export tested before we ship",
].join("\n");

const FRAME = "launch-frame";

/**
 * The stickies in the frame, with their words and colors, and the two left loose beside it.
 */
const FRAMED: readonly { readonly id: string; readonly words: string; readonly fill: string }[] = [
  { id: "launch-press", words: "Press kit", fill: "light_yellow" },
  { id: "launch-video", words: "Demo video", fill: "light_pink" },
  { id: "launch-notes", words: "Release notes", fill: "light_green" },
  { id: "launch-site", words: "Site copy", fill: "light_blue" },
];

/**
 * The two stickies left loose beside the frame, with their words, colors and places.
 */
export const LOOSE_STICKIES: readonly {
  readonly id: string;
  readonly words: string;
  readonly fill: string;
  readonly x: number;
  readonly y: number;
}[] = [
  { id: "launch-icons", words: "Ask design for icons", fill: "light_pink", x: 780, y: 550 },
  { id: "launch-faq", words: "Draft the FAQ", fill: "light_yellow", x: 990, y: 575 },
];

/**
 * Where sticky `slot` of the frame lies: three across and two down, `SLOT_SIDE` wide.
 */
export function frameSlot(slot: number): { readonly x: number; readonly y: number } {
  return { x: 70 + (slot % 3) * 220, y: 120 + Math.floor(slot / 3) * 200 };
}
const SLOT_SIDE = 180;

/**
 * The shapes of the flow along the bottom: an id, its words, its outline and its place.
 */
const FLOW: readonly {
  readonly id: string;
  readonly words: string;
  readonly shape: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}[] = [
  { id: "launch-idea", words: "Idea", shape: "round_rectangle", x: 600, y: 790, w: 140, h: 100 },
  {
    id: "launch-build",
    words: "Prototype",
    shape: "round_rectangle",
    x: 810,
    y: 790,
    w: 160,
    h: 100,
  },
  { id: "launch-check", words: "Ready?", shape: "rhombus", x: 1040, y: 780, w: 180, h: 120 },
];

/**
 * The command that adds one block.
 */
function addBlock(block: Record<string, unknown>): BoardCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * The commands for the cards of the upper half: the frame and its stickies, the note and the link
 * card.
 */
function cardCommands(): BoardCall[] {
  // The frame comes first, so its stickies can name it as their parent.
  const frame = addBlock({
    id: FRAME,
    kind: "frame",
    x: 40,
    y: 40,
    w: 700,
    h: 520,
    title: "Launch week",
  });
  const framed = FRAMED.map((sticky, index) =>
    addBlock({
      id: sticky.id,
      kind: "sticky",
      ...frameSlot(index),
      w: SLOT_SIDE,
      h: SLOT_SIDE,
      text: sticky.words,
      parent: FRAME,
      style: { fill: sticky.fill },
    })
  );
  const note = addBlock({
    id: "launch-brief",
    kind: "note",
    x: 780,
    y: 40,
    w: 440,
    h: 240,
    title: "Launch brief",
    text: BRIEF_TEXT,
  });
  const link = addBlock({
    id: "launch-link",
    kind: "linkCard",
    x: 780,
    y: 350,
    w: 440,
    h: 150,
    href: LINK.href,
    title: LINK.title,
  });
  return [frame, ...framed, note, link];
}

/**
 * The commands for the photo and the two stickies left loose beside the frame.
 */
function photoCommands(picture: StoredPicture): BoardCall[] {
  const photo = addBlock({
    id: "launch-photo",
    kind: "image",
    x: 40,
    y: 620,
    w: 520,
    h: 325,
    image: picture,
    text: "A landscape of hills and a lake at sunrise",
  });
  const loose = LOOSE_STICKIES.map((sticky) =>
    addBlock({
      id: sticky.id,
      kind: "sticky",
      x: sticky.x,
      y: sticky.y,
      w: 170,
      h: 170,
      text: sticky.words,
      style: { fill: sticky.fill },
    })
  );
  return [photo, ...loose];
}

/**
 * The commands for the flow along the bottom: its shapes, then a connector joining each to the next.
 */
function flowCommands(): BoardCall[] {
  const shapes = FLOW.map((shape) =>
    addBlock({
      id: shape.id,
      kind: "shape",
      x: shape.x,
      y: shape.y,
      w: shape.w,
      h: shape.h,
      text: shape.words,
      style: { shape: shape.shape, fill: "light_blue" },
    })
  );
  // A connector needs both of its shapes to exist, so the connectors come last.
  const connectors = FLOW.slice(1).map((shape, index): BoardCall => ({
    command: "board.connector.add",
    input: {
      id: `launch-link-${index + 1}`,
      from: FLOW[index]?.id ?? "",
      to: shape.id,
      style: { shape: "straight", endCap: "arrow" },
    },
  }));
  return [...shapes, ...connectors];
}

/**
 * The commands that make the launch board around the stored `picture`.
 */
export function launchBoardCommands(picture: StoredPicture): BoardCall[] {
  return [...cardCommands(), ...photoCommands(picture), ...flowCommands()];
}

/**
 * The words the person types on the launch board.
 */
export const TIDY_QUESTION = "Move the loose stickies into Launch week";

/**
 * The tool call that moves the two loose stickies into the frame's free places and puts them in
 * it, as one `board_batch` on `board`.
 */
export function tidyToolCall(board: string): ScriptedToolCall {
  const commands = LOOSE_STICKIES.flatMap((sticky, index): BoardCall[] => [
    { command: "board.block.move", input: { id: sticky.id, ...frameSlot(FRAMED.length + index) } },
    { command: "board.block.reparent", input: { id: sticky.id, parent: FRAME } },
  ]);
  return {
    name: "call_tool",
    arguments: {
      name: "board_batch",
      arguments: { board, commands, note: "Put the loose stickies in Launch week" },
    },
  };
}

/**
 * The turn for the launch board: one reply with the batch, then a closing sentence.
 */
export function launchTurn(board: string): ScriptedTurn {
  return {
    whenAskedAbout: "loose stickies",
    rounds: [
      {
        words: "I will move the two loose stickies into the Launch week frame.",
        toolCalls: [tidyToolCall(board)],
      },
      { words: "\n\nDone. Both stickies are in Launch week now.", toolCalls: [] },
    ],
  };
}
