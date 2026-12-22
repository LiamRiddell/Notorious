/**
 * @module
 * The thread model of the docked panel: what the home list of threads shows for each item (its
 * title, status, last line and time), which items count, how a long agent answer splits into
 * paragraphs and a file list, and what the panel says while it waits. These are pure functions over
 * the store's views, so they are tested without a page. Every word is data and is only ever put on
 * the page with `textContent`.
 */
import type { FeedbackHistoryEntry, FeedbackView } from "../schema.ts";
import { RUN_ANYWAY_REPLY, UNDO_MESSAGE } from "../schema.ts";
import { threadParts } from "../steps.ts";
import { ROUND_PROGRESS } from "../variations.ts";

/**
 * The longest title a thread row shows, in characters; longer words are cut with an ellipsis.
 */
export const TITLE_LENGTH = 60;

/**
 * The longest last line a thread row shows, in characters.
 */
export const LAST_LINE_LENGTH = 90;

/**
 * True for the message the Undo button sends. It is a command to the loop, not a conversation, so
 * it is not counted as a thread.
 */
export function isUndoRequest(view: FeedbackView): boolean {
  return view.kind === "message" && view.text.trim() === UNDO_MESSAGE;
}

/**
 * The items that count as threads: everything except the Undo requests.
 */
export function countedThreads(views: readonly FeedbackView[]): FeedbackView[] {
  return views.filter((view) => !isUndoRequest(view));
}

/**
 * Collapses white space and cuts `text` to `limit` characters with an ellipsis.
 */
export function shortened(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : `${flat.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

/**
 * The title of a thread: the name of the picked element, or the first line of the comment.
 */
export function threadTitle(view: FeedbackView): string {
  const element = view.capture?.element;
  const name = element === undefined ? "" : (element.name ?? element.snippet).trim();
  const firstLine = view.text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  return shortened(name === "" ? firstLine : name, TITLE_LENGTH) || `Thread ${view.number}`;
}

/**
 * Who said the last line of a thread.
 */
export type LastSide = "you" | "agent";

/**
 * What a thread row shows.
 */
export interface ThreadSummary {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly status: FeedbackView["status"];
  readonly last: { readonly side: LastSide; readonly text: string };
  readonly at: string;
  readonly waitingForYou: boolean;
  /**
   * True for a design request the loop handed back with variations that wait for a pick.
   */
  readonly waitingForPick: boolean;
  /**
   * True for a design request the loop handed back with no variations to pick from.
   */
  readonly noVariations: boolean;
}

/**
 * Whether a design request waits for the owner's pick: its capture carries the design context and the
 * loop handed it back itself, when a round of variations was ready, as the only reopening it does.
 * A design thread the owner reopened after it was fixed is an ordinary reopened thread.
 */
export function waitsForPick(view: FeedbackView): boolean {
  return handedBack(view) && !holdsNoVariations(view);
}

/**
 * Whether the loop handed a design request back itself, reopening it when a round ended.
 */
function handedBack(view: FeedbackView): boolean {
  if (view.capture?.design === undefined || view.status !== "reopened") return false;
  const last = view.history.findLast((entry) => entry.kind === "reopened");
  return last !== undefined && last.by !== "owner";
}

/**
 * Whether a design request the loop handed back ended with no variations to pick from: the loop's
 * last progress line is the one it writes for a refused or empty round. The pill says so, so it
 * agrees with the card, which tells the same thing.
 */
export function holdsNoVariations(view: FeedbackView): boolean {
  if (!handedBack(view)) return false;
  const last = view.history.findLast((entry) => entry.kind === "progress" && entry.by !== "owner");
  return last?.text === ROUND_PROGRESS.none;
}

/**
 * The last thing said on a thread, ignoring status lines that carry no words of their own.
 */
function lastWords(view: FeedbackView): { side: LastSide; text: string; at: string } {
  const spoken = view.history.findLast((entry: FeedbackHistoryEntry) =>
    entry.text.trim() !== "" &&
    (entry.kind === "noted" || entry.kind === "progress" || entry.kind === "replied" ||
      entry.kind === "fixed")
  );
  if (spoken === undefined) return { side: "you", text: view.text, at: view.receivedAt };
  return {
    side: spoken.kind === "replied" || spoken.by === "owner" ? "you" : "agent",
    text: spoken.text,
    at: spoken.at,
  };
}

/**
 * True when the agent asked to run on a checkout with uncommitted files and the owner has not
 * answered yet.
 */
export function awaitingRunAnyway(view: FeedbackView): boolean {
  if (view.status !== "claimed") return false;
  const asked = view.history.findLastIndex((entry) =>
    entry.kind === "noted" && entry.text.includes("uncommitted file(s)") &&
    entry.text.includes(`"${RUN_ANYWAY_REPLY}"`)
  );
  if (asked === -1) return false;
  return !view.history.slice(asked + 1).some((entry) =>
    entry.kind === "replied" && entry.text.trim() === RUN_ANYWAY_REPLY
  );
}

/**
 * The row of one thread.
 */
export function summarize(view: FeedbackView): ThreadSummary {
  const last = lastWords(view);
  return {
    id: view.id,
    number: view.number,
    title: threadTitle(view),
    status: view.status,
    last: { side: last.side, text: shortened(last.text, LAST_LINE_LENGTH) },
    at: last.at,
    waitingForYou: awaitingRunAnyway(view),
    waitingForPick: waitsForPick(view),
    noVariations: holdsNoVariations(view),
  };
}

/**
 * The rows of the home list, the most recently active first. A thread with the same time keeps its
 * number order, so the list does not shuffle between redraws.
 */
export function threadRows(views: readonly FeedbackView[]): ThreadSummary[] {
  return countedThreads(views).map(summarize).sort((first, second) => {
    const byTime = Date.parse(second.at) - Date.parse(first.at);
    return Number.isNaN(byTime) || byTime === 0 ? second.number - first.number : byTime;
  });
}

/**
 * A long answer, split for reading: the paragraphs, and the files named after "Files touched:".
 */
export interface SplitAnswer {
  readonly paragraphs: string[];
  readonly files: string[];
}

/**
 * The most files a list shows; the rest are left out, so a hostile answer cannot flood the panel.
 */
export const FILE_LIST_LIMIT = 30;

/**
 * Splits an agent's answer into paragraphs and a file list. The loop ends its answer with
 * "Files touched: a, b"; that tail becomes the list and every other blank-line block a paragraph.
 */
export function splitAnswer(text: string): SplitAnswer {
  const marker = /\s*Files touched:\s*([^\n]*)\s*$/;
  const found = marker.exec(text);
  const body = found === null ? text : text.slice(0, found.index);
  const files = found === null
    ? []
    : (found[1] ?? "").split(",").map((file) => file.trim().replace(/\.$/, "")).filter((file) =>
      file !== ""
    ).slice(0, FILE_LIST_LIMIT);
  const paragraphs = body.split(/\n\s*\n/).map((block) => block.trim()).filter((block) =>
    block !== ""
  );
  return { paragraphs, files };
}

/**
 * What the panel says at its foot while it waits: what the agent is doing, or what it needs from
 * the person. Null when nothing is running and nothing waits.
 */
export function footStatus(
  views: readonly FeedbackView[],
): { readonly kind: "working" | "waiting"; readonly words: string } | null {
  const claimed = countedThreads(views).filter((view) => view.status === "claimed");
  const waiting = claimed.find(awaitingRunAnyway);
  if (waiting !== undefined) {
    return {
      kind: "waiting",
      words: `Waiting for you on #${waiting.number}: press Run anyway or reply.`,
    };
  }
  const latest = claimed.at(-1);
  if (latest === undefined) return null;
  // A running step says what the agent is doing now; else the latest progress line.
  const running = threadParts(latest.history).findLast((part) =>
    part.type === "step" && part.step.state === "running"
  );
  const progress = latest.history.filter((entry) => entry.kind === "progress").at(-1);
  const words = running?.type === "step" ? running.step.label : progress?.text;
  return { kind: "working", words: words ?? `Working on #${latest.number}` };
}

/**
 * The words of the owner's last message on a thread, for the Up key to bring back: the last reply,
 * else the comment itself. Null when the thread has no owner words.
 */
export function lastOwnerWords(view: FeedbackView): string | null {
  const reply = view.history.findLast((entry) => entry.kind === "replied" && entry.by === "owner");
  if (reply !== undefined) return reply.text;
  return view.text === "" ? null : view.text;
}

/**
 * True while a run is going on a thread the agent holds: claimed and not waiting for the owner.
 */
export function isRunning(view: FeedbackView): boolean {
  return view.status === "claimed" && !awaitingRunAnyway(view);
}
