/**
 * @module
 *
 * The twelve questions of the relationship format measurement (#1262) and their answers, worked
 * out by code from a board's relationships. Each question needs the relationships to answer (what
 * feeds a block, where it leads, cycles, dead ends, paths, connections, frames) and names blocks
 * by their label, as a person asking about the board would. The subjects are picked by a seeded
 * random number, among the blocks that make the answer exact and unambiguous.
 *
 * ```mermaid
 * flowchart LR
 *   GRAPH["relationship graph"] --> ANALYSIS["analyze"]
 *   ANALYSIS --> PICK["pick subjects with a seed"]
 *   PICK --> QUESTIONS["questions.json: id, question"]
 *   PICK --> ANSWERS["answers.json: id, answer"]
 * ```
 */
import { seededRandom } from "@notorious/model";
import {
  type Analysis,
  analyze,
  cycleThrough,
  inside,
  pathsFrom,
  pathTo,
  withinTwoSteps,
} from "./relationshipAnalysis.ts";
import type { RelationshipGraph } from "./relationshipGraph.ts";
import { NotFoundError } from "@notorious/validation/errors";

/**
 * One question with its answer.
 */
export interface AnsweredQuestion {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
}

/**
 * What a question builder works with: the analysis and a seeded choice among candidates.
 */
interface Asking {
  readonly analysis: Analysis;
  readonly choose: <Item>(candidates: readonly Item[], what: string) => Item;
}

/**
 * A label in quotes, as the questions name blocks.
 */
function quoted(asking: Asking, id: string): string {
  return `"${asking.analysis.labels.get(id) ?? id}"`;
}

/**
 * The labels of `ids` in quotes, sorted, joined with semicolons, or `none`.
 */
function labelList(asking: Asking, ids: Iterable<string>): string {
  const labels = [...ids].map((id) => quoted(asking, id)).sort();
  return labels.length === 0 ? "none" : labels.join("; ");
}

/**
 * The blocks that are not containers, in the read's order.
 */
function contentBlocks(asking: Asking): string[] {
  return asking.analysis.graph.blocks.map((block) => block.id).filter((id) =>
    !asking.analysis.containers.has(id)
  );
}

/**
 * The containers that are frames, in the read's order.
 */
function frames(asking: Asking): string[] {
  return asking.analysis.graph.blocks.filter((block) => block.kind === "frame").map((block) =>
    block.id
  );
}

/**
 * What feeds a block: the blocks with an arrow into it.
 */
function feeds(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const { previous } = asking.analysis;
  const subject = asking.choose(
    contentBlocks(asking).filter((id) => (previous.get(id)?.size ?? 0) >= 3),
    "a block fed by three or more",
  );
  return {
    question: `Which blocks feed ${quoted(asking, subject)}, that is, have a connector arrow ` +
      "pointing into it (a two-way connector counts, a plain line does not)?",
    answer: labelList(asking, previous.get(subject) ?? []),
  };
}

/**
 * Where a block leads within two steps.
 */
function leadsTo(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const subject = asking.choose(
    contentBlocks(asking).filter((id) => {
      const size = withinTwoSteps(asking.analysis, id).size;
      return size >= 4 && size <= 9;
    }),
    "a block leading to four to nine blocks",
  );
  return {
    question: `Following connector arrows, which blocks does ${quoted(asking, subject)} lead to ` +
      "within one or two steps?",
    answer: labelList(asking, withinTwoSteps(asking.analysis, subject)),
  };
}

/**
 * Whether a block in a cycle is in one, with the blocks of that cycle.
 */
function inCycle(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const subject = asking.choose(
    contentBlocks(asking).filter((id) => cycleThrough(asking.analysis, id).size >= 3),
    "a block in a cycle",
  );
  const part = cycleThrough(asking.analysis, subject);
  return {
    question: `Is ${quoted(asking, subject)} part of a cycle of connector arrows? If so, which ` +
      "blocks can it reach that also lead back to it?",
    answer: `Yes. ${labelList(asking, [...part].filter((id) => id !== subject))}`,
  };
}

/**
 * Whether a block with arrows in and out, but in no cycle, is in one.
 */
function notInCycle(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const { next, previous } = asking.analysis;
  const subject = asking.choose(
    contentBlocks(asking).filter((id) =>
      (next.get(id)?.size ?? 0) >= 1 && (previous.get(id)?.size ?? 0) >= 1 &&
      cycleThrough(asking.analysis, id).size === 0
    ),
    "a block with arrows in and out in no cycle",
  );
  return {
    question: `Is ${quoted(asking, subject)} part of a cycle of connector arrows?`,
    answer: "No.",
  };
}

/**
 * Which frame holds the most blocks with no arrow leaving them.
 */
function deadEnds(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const { next, children, containers } = asking.analysis;
  const counts = frames(asking).map((frame) => ({
    frame,
    count:
      (children.get(frame) ?? []).filter((id) =>
        !containers.has(id) && (next.get(id)?.size ?? 0) === 0
      ).length,
  }));
  const most = Math.max(...counts.map((entry) => entry.count));
  const leaders = counts.filter((entry) => entry.count === most).map((entry) => entry.frame);
  return {
    question: "Which frame directly holds the most blocks (frames inside it not counted) that " +
      "have no connector arrow leaving them, and how many such blocks does it hold?",
    answer: `${labelList(asking, leaders)}, with ${most}`,
  };
}

/**
 * The shortest path following arrows between two blocks, one with a single shortest path.
 */
function path(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const pairs: { from: string; to: string; path: readonly string[] }[] = [];
  const content = contentBlocks(asking);
  for (const from of content) {
    const paths = pathsFrom(asking.analysis, from);
    for (const to of content) {
      const found = pathTo(paths, to);
      if (found.count === 1 && found.path.length >= 5 && found.path.length <= 6) {
        pairs.push({ from, to, path: found.path });
      }
    }
  }
  const pair = asking.choose(pairs, "a pair with one shortest path of four or five steps");
  return {
    question: `What is the shortest path following connector arrows from ` +
      `${quoted(asking, pair.from)} to ${
        quoted(asking, pair.to)
      }? Name every block on it in order.`,
    answer: `${pair.path.map((id) => quoted(asking, id)).join(" > ")} (${
      pair.path.length - 1
    } connectors)`,
  };
}

/**
 * The block with the most connectors.
 */
function mostConnected(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const { touches } = asking.analysis;
  const most = Math.max(...touches.values());
  const leaders = [...touches].filter(([, count]) => count === most).map(([id]) => id);
  return {
    question: "Which block has the most connectors attached to it, of any look and direction, " +
      "and how many?",
    answer: `${labelList(asking, leaders)}, with ${most}`,
  };
}

/**
 * How many blocks are connected to nothing, and which of them a frame holds.
 */
function unconnected(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const { touches, children } = asking.analysis;
  const alone = contentBlocks(asking).filter((id) => !touches.has(id));
  const frame = asking.choose(
    frames(asking).filter((id) => {
      const count = (children.get(id) ?? []).filter((child) => alone.includes(child)).length;
      return count >= 2 && count <= 6;
    }),
    "a frame holding two to six unconnected blocks",
  );
  const held = (children.get(frame) ?? []).filter((child) => alone.includes(child));
  return {
    question: "How many blocks (frames not counted) have no connector attached at all, and " +
      `which of them does the frame ${quoted(asking, frame)} hold directly?`,
    answer: `${alone.length}; in that frame: ${labelList(asking, held)}`,
  };
}

/**
 * The label on the connector between two blocks.
 */
function linkLabel(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const link = asking.choose(
    asking.analysis.graph.links.filter((candidate) =>
      candidate.label !== "" && candidate.direction === "forward"
    ),
    "a labeled connector",
  );
  return {
    question: `What label is on the connector from ${quoted(asking, link.from)} to ` +
      `${quoted(asking, link.to)}?`,
    answer: `"${link.label}"`,
  };
}

/**
 * How many blocks a frame holds directly.
 */
function frameSize(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const { children, containers } = asking.analysis;
  const frame = asking.choose(
    frames(asking).filter((id) => (children.get(id) ?? []).some((child) => containers.has(child))),
    "a frame holding another frame",
  );
  return {
    question: `How many blocks does the frame ${quoted(asking, frame)} hold directly, counting ` +
      "a frame inside it as one block and not counting what that frame holds?",
    answer: String((children.get(frame) ?? []).length),
  };
}

/**
 * The blocks joined to a block by dashed connectors.
 */
function dashed(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const ends = new Map<string, Set<string>>();
  for (const link of asking.analysis.graph.links.filter((candidate) => candidate.dashed)) {
    ends.set(link.from, (ends.get(link.from) ?? new Set()).add(link.to));
    ends.set(link.to, (ends.get(link.to) ?? new Set()).add(link.from));
  }
  const subject = asking.choose(
    [...ends].filter(([, others]) => others.size >= 2).map(([id]) => id),
    "a block with two dashed connectors",
  );
  return {
    question: `Which blocks are joined to ${quoted(asking, subject)} by a dashed connector, in ` +
      "either direction?",
    answer: labelList(asking, ends.get(subject) ?? []),
  };
}

/**
 * How many connectors cross a frame's edge.
 */
function crossing(asking: Asking): Omit<AnsweredQuestion, "id"> {
  const count = (frame: string): number => {
    const held = inside(asking.analysis, frame);
    return asking.analysis.graph.links.filter((link) => held.has(link.from) !== held.has(link.to))
      .length;
  };
  const frame = asking.choose(
    frames(asking).filter((id) => count(id) >= 2),
    "a frame two or more connectors cross",
  );
  return {
    question: `How many connectors join a block inside the frame ${quoted(asking, frame)} ` +
      "(at any depth) to a block outside it?",
    answer: String(count(frame)),
  };
}

/**
 * The questions, in order.
 */
const BUILDERS: readonly ((asking: Asking) => Omit<AnsweredQuestion, "id">)[] = [
  feeds,
  leadsTo,
  inCycle,
  notInCycle,
  deadEnds,
  path,
  mostConnected,
  unconnected,
  linkLabel,
  frameSize,
  dashed,
  crossing,
];

/**
 * The twelve questions about `graph` with their answers. The same graph and seed always give
 * the same questions; a board with no block a question needs refuses with an error naming it.
 */
export function relationshipQuestions(graph: RelationshipGraph, seed = 1262): AnsweredQuestion[] {
  const random = seededRandom(seed);
  const asking: Asking = {
    analysis: analyze(graph),
    choose: (candidates, what) => {
      const item = candidates[Math.floor(random() * candidates.length)];
      if (item === undefined) throw new NotFoundError({ message: `the board has no ${what}` });
      return item;
    },
  };
  return BUILDERS.map((build, index) => ({ id: `q${index + 1}`, ...build(asking) }));
}
