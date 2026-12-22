/**
 * @module
 * What a thread says, as the blocks the overlay draws (ADR-0618): who spoke, in order, with the
 * agent's consecutive words and tool calls gathered under one Claude message, a closing summary
 * for the fix, and the line that says what Claude is doing now. These are pure functions over a
 * thread's items and clock readings, so they are tested without a page. Every word stays data; the
 * views put it on the page as text, never as markup.
 */
import type { FeedbackHistoryEntry, FeedbackView } from "../../schema.ts";
import { type StepLine, threadParts } from "../../steps.ts";
import { awaitingRunAnyway, isRunning } from "../threadModel.ts";

/**
 * One piece of what Claude said or did inside a Claude message.
 */
export type ClaudePart =
  | { readonly type: "said"; readonly key: string; readonly text: string }
  | { readonly type: "status"; readonly key: string; readonly text: string }
  | { readonly type: "step"; readonly key: string; readonly step: StepLine; readonly at: string };

/**
 * A block of the conversation.
 */
export type ConversationBlock =
  | {
    readonly type: "you";
    readonly key: string;
    readonly text: string;
    readonly at: string;
  }
  | {
    readonly type: "claude";
    readonly key: string;
    readonly at: string;
    readonly parts: readonly ClaudePart[];
  }
  | {
    readonly type: "system";
    readonly key: string;
    readonly text: string;
    readonly at: string;
    readonly tone: "neutral" | "info" | "warning";
  }
  | ({ readonly type: "summary"; readonly key: string; readonly at: string } & FixNote);

/**
 * The closing note of a fix, split for reading: the paragraphs, the files touched and the checks
 * the loop ran.
 */
export interface FixNote {
  readonly paragraphs: readonly string[];
  readonly files: readonly string[];
  /**
   * The checks as the loop recorded them, for example "format passed, lint passed", or null when
   * the note names none.
   */
  readonly checks: string | null;
  /**
   * True when the note says that no file changed.
   */
  readonly noChange: boolean;
  /**
   * How many more files the note says were touched past the ones it names ("and 3 more").
   */
  readonly moreFiles: number;
}

/**
 * The most files a summary lists; the rest are counted, so a hostile note cannot flood the panel.
 */
export const SUMMARY_FILE_LIMIT = 30;

const FILES_LINE = /^Files touched:\s*(.*?)\.?$/;
const CHECKS_LINE = /^Checks:\s*(.*?)\.?$/;
const NO_CHANGE_LINE = /^No files changed\.?$/;

/**
 * Splits a fix note into its paragraphs, files and checks. The loop writes the agent's answer, then
 * a `Files touched:` (or `No files changed.`) line, then a `Checks:` line; a line the note lacks is
 * simply absent, and any other line belongs to the answer.
 */
export function parseFixNote(note: string): FixNote {
  const answer: string[] = [];
  let files: string[] = [];
  let checks: string | null = null;
  let noChange = false;
  let moreFiles = 0;
  for (const raw of note.replaceAll("\r\n", "\n").split("\n")) {
    const line = raw.trim();
    const touched = FILES_LINE.exec(line);
    const checked = CHECKS_LINE.exec(line);
    if (touched !== null) {
      const named = (touched[1] ?? "").split(",").map((file) => file.trim()).filter((file) =>
        file !== ""
      );
      const tail = /^(.*\S) and (\d{1,6}) more$/.exec(named.at(-1) ?? "");
      if (tail !== null) {
        named[named.length - 1] = tail[1] ?? "";
        moreFiles = Number(tail[2]);
      }
      files = named.slice(0, SUMMARY_FILE_LIMIT);
    } else if (checked !== null) {
      checks = (checked[1] ?? "").trim() === "" ? null : (checked[1] ?? "").trim();
    } else if (NO_CHANGE_LINE.test(line)) {
      noChange = true;
    } else {
      answer.push(raw);
    }
  }
  const paragraphs = answer.join("\n").split(/\n\s*\n/).map((block) => block.trim()).filter((
    block,
  ) => block !== "");
  return { paragraphs, files, checks, noChange, moreFiles };
}

/**
 * What a status entry says when it has no words of its own.
 */
function systemWords(entry: FeedbackHistoryEntry): { text: string; tone: "neutral" | "info" } {
  const verb = entry.kind === "claimed"
    ? "started on this"
    : entry.kind === "fixed"
    ? "marked this fixed"
    : entry.kind === "reopened"
    ? "reopened this"
    : "set this aside";
  const who = entry.by === "owner" ? "You" : "Claude";
  const note = entry.text === "" ? "" : `: ${entry.text}`;
  return {
    text: `${who} ${verb}${note}`,
    tone: entry.kind === "reopened" ? "info" : "neutral",
  };
}

/**
 * The words of the owner at the head of a thread: the comment, or the message.
 */
function openingBlock(view: FeedbackView): ConversationBlock {
  return { type: "you", key: `${view.id}:text`, text: view.text, at: view.receivedAt };
}

/**
 * Adds a Claude part to the last Claude block, or opens a new one when the last block is not
 * Claude's, so a run reads as one message with its words and tool calls in order.
 */
function addClaudePart(
  blocks: ConversationBlock[],
  part: ClaudePart,
  at: string,
  id: string,
): void {
  const last = blocks.at(-1);
  if (last?.type === "claude") {
    blocks[blocks.length - 1] = { ...last, parts: [...last.parts, part] };
  } else {
    blocks.push({ type: "claude", key: `${id}:claude:${part.key}`, at, parts: [part] });
  }
}

/**
 * The blocks of a thread, in the order things happened.
 */
export function conversationOf(view: FeedbackView): ConversationBlock[] {
  const blocks: ConversationBlock[] = [openingBlock(view)];
  for (const part of threadParts(view.history)) {
    const key = `${view.id}:${part.index}`;
    if (part.type === "step") {
      addClaudePart(blocks, { type: "step", key, step: part.step, at: part.at }, part.at, view.id);
      continue;
    }
    const entry = part.entry;
    // The owner's Stop is a note from the owner, so it is drawn as theirs.
    if (entry.kind === "replied" || (entry.kind === "noted" && entry.by === "owner")) {
      blocks.push({ type: "you", key, text: entry.text, at: entry.at });
    } else if (entry.kind === "said" || entry.kind === "noted") {
      addClaudePart(blocks, { type: "said", key, text: entry.text }, entry.at, view.id);
    } else if (entry.kind === "progress") {
      addClaudePart(blocks, { type: "status", key, text: entry.text }, entry.at, view.id);
    } else if (entry.kind === "fixed" && entry.text.trim() !== "") {
      blocks.push({ type: "summary", key, at: entry.at, ...parseFixNote(entry.text) });
    } else {
      const words = systemWords(entry);
      const tone = awaitingRunAnyway(view) && entry.kind === "claimed" ? "warning" : words.tone;
      blocks.push({ type: "system", key, text: words.text, at: entry.at, tone });
    }
  }
  return blocks;
}

/**
 * What Claude is doing now on a thread, for the line above the composer.
 */
export interface NowLine {
  /**
   * What is happening, in the words of the step's intent ("Reading the title bar to see how the
   * items are placed"), or "Thinking" between steps.
   */
  readonly label: string;
  /**
   * When this activity began, as milliseconds since the epoch; 0 when unknown.
   */
  readonly since: number;
  /**
   * When the run began, as milliseconds since the epoch; 0 when unknown.
   */
  readonly runSince: number;
  readonly kind: "step" | "thinking";
}

/**
 * The time an entry happened, or 0 when its text is not a time.
 */
function timeOf(iso: string | undefined): number {
  const parsed = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * What Claude is doing now, or null when no run goes on the thread (nothing claimed, or the loop
 * only waits for the owner).
 */
export function nowLineOf(view: FeedbackView): NowLine | null {
  if (!isRunning(view)) return null;
  const claimed = view.history.findLast((entry) => entry.kind === "claimed");
  const runSince = timeOf(claimed?.at);
  const parts = threadParts(view.history);
  const running = parts.findLast((part) => part.type === "step" && part.step.state === "running");
  if (running?.type === "step") {
    return {
      label: running.step.label,
      since: timeOf(running.at),
      runSince,
      kind: "step",
    };
  }
  // Between steps: the time since the last thing the loop wrote is how long Claude has been thinking.
  const latest = view.history.at(-1);
  return { label: "Thinking", since: timeOf(latest?.at) || runSince, runSince, kind: "thinking" };
}

/**
 * Words for a stretch of time on the now line: "5 s" under a minute, then "1 m 05 s".
 */
export function elapsedClock(ms: number): string {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1_000)) : 0;
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} m ${String(seconds % 60).padStart(2, "0")} s`;
}

/**
 * The steps of a thread, counted by what they came to, for the head of a run's group.
 */
export function stepTally(
  parts: readonly ClaudePart[],
): { readonly total: number; readonly failed: number; readonly running: number } {
  let total = 0;
  let failed = 0;
  let running = 0;
  for (const part of parts) {
    if (part.type !== "step") continue;
    total += 1;
    if (part.step.state === "failed") failed += 1;
    if (part.step.state === "running") running += 1;
  }
  return { total, failed, running };
}

/**
 * One piece of a line of text: plain, bold, italic or code.
 */
export interface InlinePiece {
  readonly kind: "text" | "code" | "bold" | "italic";
  readonly text: string;
}

/**
 * Splits a line into its pieces: `code`, **bold** and *italic* marks become their own piece, an
 * unmatched mark stays as typed. Nothing here is markup: the views draw each piece as text.
 */
export function inlinePieces(source: string): InlinePiece[] {
  const pieces: InlinePiece[] = [];
  const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let last = 0;
  for (const match of source.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) pieces.push({ kind: "text", text: source.slice(last, start) });
    const [, code, bold, italic] = match;
    if (code !== undefined) pieces.push({ kind: "code", text: code });
    else if (bold !== undefined) pieces.push({ kind: "bold", text: bold });
    else pieces.push({ kind: "italic", text: italic ?? "" });
    last = start + match[0].length;
  }
  if (last < source.length) pieces.push({ kind: "text", text: source.slice(last) });
  return pieces;
}
