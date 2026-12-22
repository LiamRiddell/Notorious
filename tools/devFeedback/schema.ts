/**
 * @module
 * What the overlay sends and the store keeps (ADR-0562). Every value that reaches the server from
 * a page, and every file read back from the store, is read through these schemas, so a hostile page,
 * a hand-edited file or a half-written one is refused and never trusted. Sizes are capped here and
 * nowhere else.
 */
import { SOURCE_FILE_LONGEST, SOURCE_FILE_PATTERN } from "./sourcePlace.ts";
import {
  boolean,
  dictionary,
  fieldsOf,
  type Infer,
  list,
  number,
  object,
  oneOf,
  optional,
  text,
} from "@notorious/validation";
import { FEEDBACK_IMAGE_LIMITS, feedbackImageSchema } from "./images.ts";

/**
 * The exact words of the panel's Undo button, sent as a free message. The dev loop's agent reads a
 * message that is exactly this as a request to put back the files of its last change; no other
 * text is ever read as a command (docs/architecture/dev-feedback.md, The dev loop).
 */
export const UNDO_MESSAGE = "Undo the last change";

/**
 * The exact words that confirm a run on a checkout with uncommitted changes: a reply on the item
 * that waits for it. The dev loop asks first because the agent edits the owner's checkout in place.
 */
export const RUN_ANYWAY_REPLY = "Run anyway";

/**
 * The version of the store's file formats. Version 1 held comments and the four status events;
 * version 2 adds free messages (item kind `message`), agent notes and progress lines, and the owner's
 * replies as new event kinds. A version 1 item has no `kind` and reads as a comment, and an event
 * kind a reader does not know is skipped, so old files stay valid and old readers keep working.
 */
export const FEEDBACK_SCHEMA_VERSION = 2;

/**
 * Every size limit of the tool.
 */
export const FEEDBACK_LIMITS = {
  comment: 4_000,
  note: 2_000,
  who: 80,
  snippet: 200,
  selector: 600,
  url: 300,
  label: 200,
  styleValue: 120,
  attributeValue: 160,
  styleCount: 20,
  snapshotHtml: 4_000,
  snapshotStyleCount: 48,
  morePicks: 5,
  attributeCount: 14,
  body: 64 * 1_024,
  items: 5_000,
  progress: 200,
  history: 400,
  events: 2_000,
} as const;

/**
 * The statuses an item shows, in the order a person meets them.
 */
export const FEEDBACK_STATUSES = ["open", "claimed", "fixed", "reopened", "dismissed"] as const;

/**
 * One status.
 */
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/**
 * The shape of an item's id: `fb-`, the time in base 36, a dash and six hex digits. No path
 * separator, dot or other character can be in it, so an id never leaves its folder.
 */
export const FEEDBACK_ID_PATTERN = /^fb-[0-9a-z]{6,12}-[0-9a-f]{6}$/;

/**
 * An item's id.
 */
export const feedbackId = text({ min: 10, max: 30, pattern: FEEDBACK_ID_PATTERN });

/**
 * A time as ISO 8601 text.
 */
const instant = text({ min: 20, max: 30, pattern: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/ });

/**
 * A number of pixels, whole or fractional.
 */
const pixels = number({ min: -1_000_000, max: 1_000_000 });

/**
 * The view the comment was made in.
 */
const pageContext = object({
  url: text({ max: FEEDBACK_LIMITS.url }),
  title: text({ max: FEEDBACK_LIMITS.label }),
  screen: text({ max: FEEDBACK_LIMITS.label }),
  boardId: optional(text({ max: FEEDBACK_LIMITS.label })),
  panel: optional(text({ max: FEEDBACK_LIMITS.label })),
});

/**
 * The element that was clicked.
 */
const elementContext = object({
  selector: text({ min: 1, max: FEEDBACK_LIMITS.selector }),
  // A tag name only: letters, digits and hyphens, so a stored value can never be a selector.
  tag: text({ min: 1, max: 40, pattern: /^[A-Za-z][A-Za-z0-9-]*$/ }),
  role: optional(text({ max: 40 })),
  name: optional(text({ max: FEEDBACK_LIMITS.label })),
  snippet: text({ max: FEEDBACK_LIMITS.snippet }),
  box: object({ x: pixels, y: pixels, width: pixels, height: pixels }),
  pointer: object({ x: pixels, y: pixels }),
  attributes: dictionary(text({ max: FEEDBACK_LIMITS.attributeValue }), {
    max: FEEDBACK_LIMITS.attributeCount,
    names: /^[a-z][a-z0-9-]{0,40}$/,
  }),
});

/**
 * Where the element was written: the repository-relative file, line and column the dev build put on
 * it as `data-nv-src` (docs/architecture/dev-feedback.md, Element anchoring).
 */
const sourceContext = object({
  file: text({ min: 1, max: SOURCE_FILE_LONGEST, pattern: SOURCE_FILE_PATTERN }),
  line: number({ min: 0, max: 10_000_000, whole: true }),
  column: number({ min: 0, max: 10_000_000, whole: true }),
  inherited: optional(boolean()),
});

/**
 * One more element picked into the same thread: enough to find it and to see what it is.
 */
const morePickContext = object({
  selector: text({ min: 1, max: FEEDBACK_LIMITS.selector }),
  tag: text({ min: 1, max: 40, pattern: /^[A-Za-z][A-Za-z0-9-]*$/ }),
  name: optional(text({ max: FEEDBACK_LIMITS.label })),
  snippet: text({ max: FEEDBACK_LIMITS.snippet }),
  source: optional(sourceContext),
});

/**
 * The picked element as the page holds it at the click: its sanitized markup and a wider set of
 * computed styles, both capped. Text is cut and no field value is ever read.
 */
const snapshotContext = object({
  html: text({ max: FEEDBACK_LIMITS.snapshotHtml }),
  styles: dictionary(text({ max: FEEDBACK_LIMITS.styleValue }), {
    max: FEEDBACK_LIMITS.snapshotStyleCount,
    names: /^[a-z][a-zA-Z-]{0,40}$/,
  }),
});

/**
 * The nearest component the page's framework names, when it names one.
 */
const componentContext = object({
  name: text({ min: 1, max: 120 }),
  file: optional(text({ max: FEEDBACK_LIMITS.url })),
  line: optional(number({ min: 0, max: 10_000_000, whole: true })),
  // The props the component was drawn with that choose a look (variant, size, tone), as short words.
  props: optional(dictionary(text({ max: 32 }), { max: 16, names: /^[a-zA-Z][a-zA-Z0-9]{0,39}$/ })),
});

/**
 * The request that makes a comment a design request (ADR-0639): how many variations to propose
 * (`count`), and, for a later round, the note that steers it.
 */
const designContext = object({
  count: number({ min: 1, max: 5, whole: true }),
});

/**
 * A box in pixels or board units.
 */
const boxContext = object({ x: pixels, y: pixels, width: pixels, height: pixels });

/**
 * The shape of a canvas item's id: letters, digits and a few separators, never a path, a quote or
 * a space, so a stored id can be put in a line of output and handed to a board tool as it is.
 */
export const CANVAS_ITEM_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,100}$/;

/**
 * The item on the canvas that was clicked (a block), as the board knew it then:
 * the id and kind to find it with the board tools, where it was on the board and on screen, and a
 * few words that name it. Absent for a comment on a page element.
 */
export const canvasItemContext = object({
  id: text({ min: 1, max: 100, pattern: CANVAS_ITEM_ID_PATTERN }),
  // The board the item is on, to name it to the board's tools.
  boardId: optional(text({ min: 1, max: 100, pattern: CANVAS_ITEM_ID_PATTERN })),
  // The block's kind: a name only.
  type: text({ min: 1, max: 60, pattern: /^[A-Za-z][A-Za-z0-9_-]*$/ }),
  board: boxContext,
  screen: boxContext,
  zoom: number({ min: 0, max: 100_000 }),
  title: text({ max: FEEDBACK_LIMITS.snippet }),
  text: text({ max: FEEDBACK_LIMITS.snippet }),
  parent: optional(text({ min: 1, max: 100, pattern: CANVAS_ITEM_ID_PATTERN })),
  locked: boolean(),
  collapsed: boolean(),
});

/**
 * What the overlay sends when a comment is made.
 */
export const captureSchema = object({
  comment: text({ min: 1, max: FEEDBACK_LIMITS.comment }),
  capturedAt: instant,
  page: pageContext,
  theme: oneOf(["light", "dark", "unknown"]),
  viewport: object({
    width: number({ min: 0, max: 100_000 }),
    height: number({ min: 0, max: 100_000 }),
    pixelRatio: number({ min: 0, max: 100 }),
  }),
  element: elementContext,
  component: optional(componentContext),
  source: optional(sourceContext),
  more: optional(list(morePickContext, { max: FEEDBACK_LIMITS.morePicks })),
  snapshot: optional(snapshotContext),
  // The named components above the element, nearest first, so a design request knows the tree.
  componentTree: optional(list(componentContext, { max: 6 })),
  design: optional(designContext),
  item: optional(canvasItemContext),
  styles: dictionary(text({ max: FEEDBACK_LIMITS.styleValue }), {
    max: FEEDBACK_LIMITS.styleCount,
    names: /^[a-z][a-zA-Z-]{0,40}$/,
  }),
});

/**
 * A comment as the overlay sends it.
 */
export type FeedbackCapture = Infer<typeof captureSchema>;

/**
 * The kinds of item: a comment on an element, and a free message to the agent.
 */
export const FEEDBACK_ITEM_KINDS = ["comment", "message"] as const;

/**
 * One kind of item.
 */
export type FeedbackItemKind = (typeof FEEDBACK_ITEM_KINDS)[number];

/**
 * An item as the store keeps it, never changed after it is written. A comment holds its capture; a
 * message holds its text. A version 1 file has neither `version` nor `kind` and is a comment.
 */
export const itemSchema = object({
  id: feedbackId,
  receivedAt: instant,
  version: optional(number({ min: 1, max: 1_000, whole: true })),
  kind: optional(oneOf(FEEDBACK_ITEM_KINDS)),
  capture: optional(captureSchema),
  text: optional(text({ min: 1, max: FEEDBACK_LIMITS.comment })),
});

/**
 * One item file.
 */
export type FeedbackItem = Infer<typeof itemSchema>;

/**
 * The kinds of event that change an item's status.
 */
export const FEEDBACK_EVENT_KINDS = [
  "claimed",
  "fixed",
  "reopened",
  "dismissed",
  "noted",
  "progress",
  "replied",
  "step",
  "said",
] as const;

/**
 * True for the kinds that are lines of a thread and change no status: notes, progress lines,
 * replies, the agent's steps and its words as it works.
 */
export function isThreadLine(kind: FeedbackEventKind): boolean {
  return kind === "noted" || kind === "progress" || kind === "replied" || kind === "step" ||
    kind === "said";
}

/**
 * The exact words of the Stop button, written to a thread as an owner's note. The dev loop's agent
 * ends the run on that thread when it sees this note after the run began; no other text is read as
 * a command.
 */
export const STOP_NOTE = "Stop this run";

/**
 * One kind of event.
 */
export type FeedbackEventKind = (typeof FEEDBACK_EVENT_KINDS)[number];

/**
 * A status change, written once as a file of its own and never changed.
 */
export const eventSchema = object({
  id: feedbackId,
  kind: oneOf(FEEDBACK_EVENT_KINDS),
  by: text({ min: 1, max: FEEDBACK_LIMITS.who }),
  note: text({ max: FEEDBACK_LIMITS.note }),
  at: instant,
  generation: number({ min: 0, max: 100_000, whole: true }),
});

/**
 * One event file.
 */
export type FeedbackEvent = Infer<typeof eventSchema>;

/**
 * Words the owner sends: a free message to the agent, or a reply on a thread.
 */
export const ownerTextSchema = object({ text: text({ min: 1, max: FEEDBACK_LIMITS.comment }) });

/**
 * One line of an item's thread: what happened, who did it, the words with it and when.
 */
export const historyEntrySchema = object({
  kind: oneOf(FEEDBACK_EVENT_KINDS),
  by: text({ min: 1, max: FEEDBACK_LIMITS.who }),
  text: text({ max: FEEDBACK_LIMITS.note }),
  at: instant,
});

/**
 * One line of a thread.
 */
export type FeedbackHistoryEntry = Infer<typeof historyEntrySchema>;

/**
 * What a page asks of an item it owns: reopen or dismiss, with an optional note.
 */
export const ownerActionSchema = object({ note: optional(text({ max: FEEDBACK_LIMITS.note })) });

/**
 * The session file: where the server listens and the token it wants.
 */
export const sessionSchema = fieldsOf({
  port: number({ min: 1024, max: 65_535, whole: true }),
  token: text({ min: 32, max: 128, pattern: /^[0-9a-f]+$/ }),
  startedAt: instant,
});

/**
 * The session file's content.
 */
export type FeedbackSession = Infer<typeof sessionSchema>;

/**
 * What the panel knows of a thread's uncommitted change: whether the agent changed files, which, and
 * what became of them (ADR-0619).
 */
export const changeSummarySchema = object({
  state: oneOf(["none", "ready", "committed", "reverted"]),
  files: list(text({ min: 1, max: 400 }), { max: 200 }),
  checks: text({ max: 400 }),
  commit: optional(text({ min: 7, max: 64, pattern: /^[0-9a-f]+$/ })),
  /**
   * True while an agent run is in progress on the thread, when Done and Revert wait.
   */
  running: boolean(),
});

/**
 * A thread's change as the panel reads it.
 */
export type ChangeSummary = Infer<typeof changeSummarySchema>;

/**
 * What the overlay shows of an item: the item with its status folded from its events.
 */
export const viewSchema = object({
  id: feedbackId,
  number: number({ min: 1, max: 1_000_000, whole: true }),
  status: oneOf(FEEDBACK_STATUSES),
  generation: number({ min: 0, max: 100_000, whole: true }),
  claimedBy: optional(text({ max: FEEDBACK_LIMITS.who })),
  note: optional(text({ max: FEEDBACK_LIMITS.note })),
  receivedAt: instant,
  kind: oneOf(FEEDBACK_ITEM_KINDS),
  text: text({ min: 1, max: FEEDBACK_LIMITS.comment }),
  capture: optional(captureSchema),
  history: list(historyEntrySchema, { max: FEEDBACK_LIMITS.history }),
  images: optional(list(feedbackImageSchema, { max: FEEDBACK_IMAGE_LIMITS.perItem })),
  eventCount: number({ min: 0, max: 1_000_000, whole: true }),
});

/**
 * An item as shown: its comment and context, and where it stands.
 */
export type FeedbackView = Infer<typeof viewSchema>;

/**
 * The list the server answers with.
 */
export const viewListSchema = object({ items: list(viewSchema, { max: FEEDBACK_LIMITS.items }) });

/**
 * The most the style diff keeps: changed properties of one element, changed descendants, and
 * threads with a diff.
 */
export const STYLE_DIFF_LIMITS = { changes: 60, inside: 12, threads: 50, label: 80 } as const;

/**
 * One changed property of an element: its camel case name and its computed value before and after.
 */
export const styleChangeSchema = object({
  property: text({ min: 1, max: 40, pattern: /^[a-zA-Z]+$/ }),
  before: text({ max: FEEDBACK_LIMITS.styleValue }),
  after: text({ max: FEEDBACK_LIMITS.styleValue }),
  // The kit tokens that held the value before the swap, read before it, so a token the swap redefined
  // still names the old side.
  beforeTokens: optional(list(text({ max: 82, pattern: /^--[a-zA-Z0-9-]{1,80}$/ }), { max: 3 })),
});

/**
 * One changed property of an element, as the diff holds it.
 */
export type StyleChangeRecord = Infer<typeof styleChangeSchema>;

/**
 * What the style changes of a thread did to the element it follows and to its descendants, from the
 * first change the page showed to the last. Values are the browser's computed values, never text
 * from a page.
 */
export const styleDiffSchema = object({
  changes: list(styleChangeSchema, { max: STYLE_DIFF_LIMITS.changes }),
  inside: list(
    object({
      label: text({ max: STYLE_DIFF_LIMITS.label }),
      changes: list(styleChangeSchema, { max: STYLE_DIFF_LIMITS.changes }),
    }),
    { max: STYLE_DIFF_LIMITS.inside },
  ),
  // True when the cap, the read budget or a limit of the card left some changes out.
  truncated: optional(boolean()),
});

/**
 * The diff of one thread.
 */
export type StyleDiff = Infer<typeof styleDiffSchema>;

/**
 * The style diffs kept for a tab, by thread id, as session storage holds them.
 */
export const styleDiffsSchema = object({
  diffs: dictionary(styleDiffSchema, {
    max: STYLE_DIFF_LIMITS.threads,
    names: FEEDBACK_ID_PATTERN,
  }),
});
