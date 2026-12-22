/**
 * @module
 * The built-in templates (#1008, ADR-0242): starters shipped inside the app, listed under Built in
 * above a vault's own templates. Each is a board fragment made here from blocks every build
 * already has (frames, stickies, notes, shapes and lines), so placing one is a paste like any
 * other, and nothing about them is stored in a vault. They cannot be renamed or deleted; Copy to
 * My templates saves one into the vault as an ordinary template. Their ids start `builtin-`,
 * which no vault template takes.
 */
import { FormatError } from "@notorious/validation/errors";
import type {
  BlockKind,
  BlockStyle,
  ConnectorStyle,
  ShapeType,
  Template,
} from "@notorious/protocol";
import type { Block } from "./blocks/block.ts";
import { type BoardFragment, fragmentOf, plainFragmentSource } from "./fragment.ts";

/**
 * The prefix every built-in template's id starts with.
 */
export const BUILT_IN_PREFIX = "builtin-";

/**
 * A built-in template: what the Templates list shows, and its blocks as a fragment.
 */
export interface BuiltInTemplate extends Template {
  readonly fragment: BoardFragment;
}

/**
 * A block of a built-in template, with what it leaves out filled in.
 */
interface Part {
  readonly id: string;
  readonly kind: BlockKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title?: string;
  readonly text?: string;
  readonly parent?: string;
  readonly style?: BlockStyle;
}

/**
 * A line of a built-in template, from one part to another.
 */
interface Line {
  readonly from: string;
  readonly to: string;
  readonly style?: ConnectorStyle;
}

/**
 * The block a part stands for: unlocked, unstacked, its style the kind's defaults but what it sets.
 */
function blockOf(part: Part): Block {
  return {
    id: part.id,
    kind: part.kind,
    x: part.x,
    y: part.y,
    w: part.w,
    h: part.h,
    title: part.title ?? "",
    text: part.text ?? "",
    parent: part.parent ?? null,
    collapsed: false,
    style: part.style ?? {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * The fragment of a built-in's parts and lines: every part at the top level copied, with what its
 * frames hold, named by no board. Throws for parts that make no fragment, which a test catches.
 */
function fragmentFrom(parts: readonly Part[], lines: readonly Line[]): BoardFragment {
  const blocks = parts.map(blockOf);
  const connectors = lines.map((line, at) => ({
    id: `c${at + 1}`,
    from: line.from,
    to: line.to,
    label: "",
    ...(line.style === undefined ? {} : { style: line.style }),
  }));
  const top = parts.filter((part) => part.parent === undefined).map((part) => part.id);
  const made = fragmentOf(plainFragmentSource(blocks, connectors), top, null);
  if (!made.ok) {
    throw new FormatError({
      message: `a built-in template does not make a fragment: ${made.message}`,
    });
  }
  return made.fragment;
}

/**
 * A built-in template made from its parts and lines.
 */
function builtIn(
  id: string,
  name: string,
  description: string,
  parts: readonly Part[],
  lines: readonly Line[] = [],
): BuiltInTemplate {
  const fragment = fragmentFrom(parts, lines);
  return {
    id: `${BUILT_IN_PREFIX}${id}`,
    name,
    description,
    blocks: fragment.blocks.length,
    fragment,
  };
}

/**
 * A frame titled `title` holding `count` empty stickies in rows of three.
 */
function stickyFrame(
  id: string,
  title: string,
  x: number,
  count: number,
  color?: string,
): Part[] {
  const frame: Part = {
    id,
    kind: "frame",
    x,
    y: 0,
    w: 720,
    h: 80 + 220 * Math.ceil(count / 3),
    title,
  };
  const stickies = Array.from({ length: count }, (_, at): Part => ({
    id: `${id}-${at + 1}`,
    kind: "sticky",
    x: x + 30 + (at % 3) * 230,
    y: 60 + Math.floor(at / 3) * 220,
    w: 200,
    h: 200,
    parent: id,
    ...(color === undefined ? {} : { style: { fill: color } }),
  }));
  return [frame, ...stickies];
}

/**
 * Brainstorm: a frame of stickies to fill with ideas, then group.
 */
const BRAINSTORM = builtIn(
  "brainstorm",
  "Brainstorm",
  "A frame of stickies to fill with ideas, then group",
  [
    { id: "topic", kind: "note", x: 0, y: -180, w: 720, h: 120, title: "Topic", text: "" },
    ...stickyFrame("ideas", "Ideas", 0, 6),
  ],
);

/**
 * Retrospective: what went well, what to improve, and the actions agreed.
 */
const RETROSPECTIVE = builtIn(
  "retrospective",
  "Retrospective",
  "Went well, to improve and actions, a frame for each",
  [
    ...stickyFrame("well", "Went well", 0, 3, "light_green"),
    ...stickyFrame("improve", "To improve", 780, 3, "orange"),
    ...stickyFrame("actions", "Actions", 1560, 3, "light_blue"),
  ],
);

/**
 * Kanban: a frame for each column, with a card waiting in To do.
 */
const KANBAN = builtIn(
  "kanban",
  "Kanban",
  "To do, doing and done frames, a card in each to move along",
  [
    ...stickyFrame("todo", "To do", 0, 3),
    ...stickyFrame("doing", "Doing", 780, 1),
    ...stickyFrame("done", "Done", 1560, 1),
  ],
);

/**
 * A flowchart's step: a shape of the outline named, holding its words.
 */
function step(id: string, shape: ShapeType, x: number, y: number, text: string): Part {
  return { id, kind: "shape", x, y, w: 200, h: 100, text, style: { shape } };
}

/**
 * Flowchart starter: start, a step, a decision with two ways out, and the end.
 */
const FLOWCHART = builtIn(
  "flowchart",
  "Flowchart starter",
  "Start, a step, a decision and the end, joined by elbowed lines",
  [
    step("start", "round_rectangle", 0, 0, "Start"),
    step("step", "rectangle", 0, 180, "Do something"),
    step("decide", "rhombus", 0, 360, "Did it work?"),
    step("again", "rectangle", 320, 360, "Try again"),
    step("end", "round_rectangle", 0, 540, "End"),
  ],
  [
    { from: "start", to: "step", style: { shape: "elbowed" } },
    { from: "step", to: "decide", style: { shape: "elbowed" } },
    { from: "decide", to: "end", style: { shape: "elbowed" } },
    { from: "decide", to: "again", style: { shape: "elbowed" } },
    { from: "again", to: "step", style: { shape: "elbowed" } },
  ],
);

/**
 * A mind map's branch: a rounded shape to the side of the central idea.
 */
function branch(id: string, x: number, y: number): Part {
  return {
    id,
    kind: "shape",
    x,
    y,
    w: 180,
    h: 72,
    text: "Branch",
    style: { shape: "round_rectangle" },
  };
}

/**
 * Mind map starter: a central idea and four branches, joined by elbowed lines, as a mind map
 * grows with Tab and Enter (#166).
 */
const MIND_MAP = builtIn(
  "mind-map",
  "Mind map starter",
  "A central idea with four branches to grow with Tab and Enter",
  [
    {
      id: "idea",
      kind: "shape",
      x: 0,
      y: 0,
      w: 220,
      h: 96,
      text: "Central idea",
      // Marked as the map's root (#1902, ADR-0423), laid out on both sides.
      style: { shape: "round_rectangle", mapRoot: true, mapLayout: "two_sided" },
    },
    branch("b1", 360, -140),
    branch("b2", 360, 140),
    branch("b3", -320, -140),
    branch("b4", -320, 140),
  ],
  ["b1", "b2", "b3", "b4"].map((to) => ({ from: "idea", to, style: { shape: "elbowed" } })),
);

/**
 * The built-in templates, in the order the Templates list shows them.
 */
export const BUILT_IN_TEMPLATES: readonly BuiltInTemplate[] = Object.freeze([
  BRAINSTORM,
  RETROSPECTIVE,
  KANBAN,
  FLOWCHART,
  MIND_MAP,
]);

/**
 * The built-in template with id `id`, or undefined for any other id.
 */
export function builtInTemplate(id: string): BuiltInTemplate | undefined {
  return BUILT_IN_TEMPLATES.find((template) => template.id === id);
}

/**
 * Whether an id names a built-in template's place: one starting `builtin-`, which no vault
 * template may take.
 */
export function isBuiltInId(id: string): boolean {
  return id.startsWith(BUILT_IN_PREFIX);
}
