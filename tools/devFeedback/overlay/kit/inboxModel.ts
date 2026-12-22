/**
 * @module
 * What the inbox list shows and how it is filtered (ADR-0618): the filters with their counts, the
 * words and tone of each status, and the short labels a row and a chip carry. Pure functions over
 * the store's views, so they are tested without a page.
 */
import type { FeedbackView } from "../../schema.ts";
import { itemLabel } from "../canvasItems.ts";
import { isUndoRequest } from "../threadModel.ts";

/**
 * The filters of the inbox list, in the order they are shown. They are drawn on the list only, never
 * inside a thread.
 */
export const INBOX_FILTERS = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "claimed", label: "Working" },
  { id: "fixed", label: "Fixed" },
] as const;

/**
 * One filter's id.
 */
export type InboxFilter = (typeof INBOX_FILTERS)[number]["id"];

/**
 * True when `view` belongs under `filter`. Free messages and Undo requests show only under All, and
 * an Undo request is a command, never a row.
 */
export function inFilter(view: FeedbackView, filter: InboxFilter): boolean {
  if (isUndoRequest(view)) return false;
  if (filter === "all") return true;
  if (view.kind === "message") return false;
  if (filter === "open") return view.status === "open" || view.status === "reopened";
  return view.status === filter;
}

/**
 * How many items each filter holds, for the counts beside the filters.
 */
export function inboxCounts(views: readonly FeedbackView[]): Record<InboxFilter, number> {
  const counts: Record<InboxFilter, number> = { all: 0, open: 0, claimed: 0, fixed: 0 };
  for (const view of views) {
    for (const { id } of INBOX_FILTERS) if (inFilter(view, id)) counts[id] += 1;
  }
  return counts;
}

/**
 * The tone of the kit's Badge for each status.
 */
export type StatusTone = "info" | "warning" | "success" | "violet" | "neutral";

/**
 * The words and tone a status is drawn with. A design thread that is reopened is one whose variations
 * are shown and wait for a pick, so its pill says that instead of a "Reopened" nobody did, and one whose round held nothing says "No variations" in the warning tone.
 */
export function statusLook(status: FeedbackView["status"], design: boolean | "none" = false): {
  readonly words: string;
  readonly tone: StatusTone;
} {
  switch (status) {
    case "open":
      return { words: "Open", tone: "info" };
    case "claimed":
      return { words: "Working", tone: "warning" };
    case "fixed":
      return { words: "Fixed", tone: "success" };
    case "reopened":
      if (design === "none") return { words: "No variations", tone: "warning" };
      if (design) return { words: "Pick a variation", tone: "info" };
      return { words: "Reopened", tone: "violet" };
    default:
      return { words: "Set aside", tone: "neutral" };
  }
}

/**
 * The words on an element chip: its tag and the accessible name or text it was found with.
 */
export function elementLabel(view: FeedbackView): string {
  const element = view.capture?.element;
  if (element === undefined) return "";
  // An item the canvas draws is named by its kind and words, not by the canvas element.
  const item = itemLabel(view);
  if (item !== null) return item;
  const name = element.name ?? element.snippet;
  return name === "" ? `<${element.tag}>` : `<${element.tag}> ${name.slice(0, 40)}`;
}

/**
 * A time of day as the person reads it, or an empty string for a time that does not parse.
 */
export function clockTime(iso: string): string {
  const time = new Date(iso);
  return Number.isNaN(time.getTime())
    ? ""
    : time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * The empty list's words for a filter.
 */
export function emptyWords(filter: InboxFilter): string {
  return filter === "all"
    ? "Nothing yet. Pick an element on the page, or write to Claude below."
    : "Nothing here.";
}
