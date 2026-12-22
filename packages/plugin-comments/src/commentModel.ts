/**
 * @module
 * The pure parts of comments on the canvas (#208, ADR-0192): which anchor a click makes, where a
 * pin is drawn and whether it is in view, which side of the pin its card opens on, how long ago a
 * message was written, a writer's initials, the `@` the caret is in and the people it offers, and
 * the drafts a device keeps. Nothing here touches the page, so every part is tested on its own.
 *
 * ```mermaid
 * flowchart LR
 *   CLICK["Click: point, block or connector"] --> ANCHOR["anchorAt"]
 *   ANCHOR --> THREAD["board.comment.add"]
 *   THREAD --> PLACE["pinPosition, then pinScreen"]
 *   PLACE --> VIEW["pinInView: drawn or skipped"]
 * ```
 */
import {
  authorKey,
  COMMENT_ANCHOR,
  type CommentAnchor,
  type CommentAuthor,
  type CommentThread,
  MAX_COMMENT_TEXT,
  type PinBlock,
  type PinLookup,
  pinPosition,
  readHref,
  sameAuthor,
  unreadMessages,
} from "@notorious/protocol";
import { SIZE } from "@notorious/ui";
import { check } from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";
import { boardToScreen, type Camera, formatsFor, type Point } from "@notorious/app/plugin";
import { translate } from "./commentsWords.ts";
import { DURATION } from "@notorious/ui/motion";

/**
 * The size of a pin on screen, in pixels (#208). A pin is the same size at every zoom.
 */
export const PIN_SIZE: number = SIZE["comment-pin-size"];

/**
 * What the model reads of the board to anchor a click: a block's rectangle, and the two ends of a
 * connector as points.
 */
export interface AnchorLookup {
  block(id: string): PinBlock | undefined;
  connectorEnds(id: string): { readonly from: Point; readonly to: Point } | undefined;
}

/**
 * A number held within 0 to 1, with a number that is not finite read as 0.
 */
function fraction(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/**
 * How far along the line from `from` to `to` the point nearest `point` lies, from 0 to 1. A line
 * of no length reads as its start.
 */
export function distanceAlong(from: Point, to: Point, point: Point): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  if (!(length > 0)) return 0;
  return fraction(((point.x - from.x) * dx + (point.y - from.y) * dy) / length);
}

/**
 * The anchor a click at `point` makes: on the connector it is over, else on the block it is over
 * (as fractions of the block, so the pin follows it), else on the empty board. A block or
 * connector the board does not hold pins to the board at the point.
 */
export function anchorAt(
  point: Point,
  target: { readonly block?: string | undefined; readonly connector?: string | undefined },
  lookup: AnchorLookup,
): CommentAnchor {
  const board: CommentAnchor = { type: "board", x: point.x, y: point.y };
  if (target.connector !== undefined) {
    const ends = lookup.connectorEnds(target.connector);
    if (ends !== undefined) {
      return {
        type: "connector",
        connector: target.connector,
        along: distanceAlong(ends.from, ends.to, point),
      };
    }
  }
  if (target.block !== undefined) {
    const block = lookup.block(target.block);
    if (block !== undefined && block.w > 0 && block.h > 0) {
      return {
        type: "block",
        block: target.block,
        x: fraction((point.x - block.x) / block.w),
        y: fraction((point.y - block.y) / block.h),
      };
    }
  }
  return board;
}

/**
 * Where a pin's point is on the screen, or undefined for a pin with no place (a connector that is
 * gone and left none).
 */
export function pinScreen(
  anchor: CommentAnchor,
  lookup: PinLookup,
  camera: Camera,
): { readonly point: Point; readonly detached: boolean } | undefined {
  const place = pinPosition(anchor, lookup);
  if (place === undefined) return undefined;
  const point = boardToScreen(camera, place);
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
  return { point, detached: place.detached };
}

/**
 * Whether a pin whose point is at `screen` shows in a viewport of that size, a pin's own size
 * past the edge counted, so a pin half in view is drawn and one far off is skipped.
 */
export function pinInView(
  screen: Point,
  viewport: { readonly width: number; readonly height: number },
): boolean {
  return pinInViewAt(screen.x, screen.y, viewport);
}

/**
 * `pinInView` for a point given as two numbers, which the frame's pass over every pin uses so it
 * makes no point to read.
 */
export function pinInViewAt(
  x: number,
  y: number,
  viewport: { readonly width: number; readonly height: number },
): boolean {
  return x >= -PIN_SIZE && y >= 0 && x <= viewport.width + PIN_SIZE &&
    y <= viewport.height + PIN_SIZE;
}

/**
 * The size of a thread's card on screen, which the side it opens on leaves room for: the
 * `comment-card-width` and `comment-card-max-height` tokens the card's own classes read.
 */
export const CARD_SIZE = Object.freeze({
  width: SIZE["comment-card-width"],
  height: SIZE["comment-card-max-height"],
});

/**
 * The side of its pin a card opens on: to the right unless that runs off the viewport, and below
 * unless that does.
 */
export function cardSide(
  screen: Point,
  viewport: { readonly width: number; readonly height: number },
): { readonly horizontal: "right" | "left"; readonly vertical: "below" | "above" } {
  return {
    horizontal: screen.x + PIN_SIZE + CARD_SIZE.width > viewport.width && screen.x > CARD_SIZE.width
      ? "left"
      : "right",
    vertical: screen.y + CARD_SIZE.height > viewport.height && screen.y > CARD_SIZE.height
      ? "above"
      : "below",
  };
}

/**
 * How long ago a message was written, as the reference whiteboard says it: "Just now" under a
 * minute, then "5 min ago", "3 hr ago", "2 days ago", and the day and month for a week or more
 * (#208). A time in the future or that is not a number reads as "Just now". `timeZone` is for
 * tests; the page leaves it to the device.
 */
export function relativeTime(then: number, now: number, timeZone?: string): string {
  const seconds = Number.isFinite(then) && Number.isFinite(now) ? (now - then) / 1000 : 0;
  if (!(seconds >= 60)) return translate("cmt.now");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return translate("cmt.minutes", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return translate("cmt.hours", { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return translate("cmt.days", { n: days });
  const date = new Date(then);
  return Number.isNaN(date.getTime())
    ? translate("cmt.now")
    : formatsFor(timeZone).date(date, "monthDay");
}

/**
 * A message's whole date and time, shown when the pointer rests on its age (#208): "16 October
 * 2026 at 01:28"; empty for a time that is not a date.
 */
export function fullDate(then: number, timeZone?: string): string {
  const date = new Date(then);
  if (!Number.isFinite(then) || Number.isNaN(date.getTime())) return "";
  return formatsFor(timeZone).dateTime(date, "long");
}

/**
 * The count a pin shows of its thread's replies (#208): none for a thread of one message, then the
 * number of replies up to 99, and "99+" past that.
 */
export function replyBadge(messages: number): string | null {
  const replies = Number.isFinite(messages) ? Math.floor(messages) - 1 : 0;
  if (replies < 1) return null;
  return replies > 99 ? translate("cmt.badgeMax") : formatsFor().number(replies);
}

/**
 * What a thread's card says when its pin lost what it was attached to (#208, ADR-0192): the block
 * or the line was deleted and the pin stays where it was; nothing for a pin still attached or one
 * on the board.
 */
export function detachedNote(anchor: CommentAnchor, detached: boolean): string | null {
  if (!detached || anchor.type === "board") return null;
  return translate(anchor.type === "block" ? "cmt.blockGone" : "cmt.lineGone");
}

/**
 * The `@name` the caret is in, if any: where the `@` is and what has been typed after it. The `@`
 * must start the text or follow a space, and what follows holds no space, so an address
 * (`ana@example.com`) is not a mention.
 */
export function mentionQuery(
  text: string,
  caret: number,
): { readonly start: number; readonly query: string } | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)));
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  const query = before.slice(at + 1);
  if (/\s/u.test(query)) return null;
  if (at > 0 && !/\s/u.test(before.charAt(at - 1))) return null;
  return { start: at, query };
}

/**
 * The most people the picker offers at once.
 */
export const MENTION_OPTIONS = 6;

/**
 * The people the picker offers for what was typed after the `@`: those whose name starts with it
 * (case ignored), then those that hold it, at most MENTION_OPTIONS, `self` left out.
 */
export function mentionOptions(
  people: readonly CommentAuthor[],
  query: string,
  self: CommentAuthor | null,
): CommentAuthor[] {
  const wanted = query.normalize("NFC").toLocaleLowerCase();
  const own = self === null ? null : authorKey(self);
  const eligible = people.filter((one) => authorKey(one) !== own);
  const named = (one: CommentAuthor) => one.name.normalize("NFC").toLocaleLowerCase();
  const starts = eligible.filter((one) => named(one).startsWith(wanted));
  const holds = eligible.filter((one) =>
    !named(one).startsWith(wanted) && named(one).includes(wanted)
  );
  return [...starts, ...holds].slice(0, MENTION_OPTIONS);
}

/**
 * The text with the `@` and what was typed after it, up to the caret, replaced by `@name` and a
 * space, and where the caret goes.
 */
export function applyMention(
  text: string,
  caret: number,
  start: number,
  author: CommentAuthor,
): { readonly text: string; readonly caret: number } {
  const head = `${text.slice(0, start)}@${author.name} `;
  return { text: head + text.slice(caret), caret: head.length };
}

/**
 * `insert` written into `text` at `caret`, and where the caret is after it: null when the result
 * would pass the comment's limit, which refuses the whole insert rather than cutting an emoji in
 * half. A caret outside the text is taken at its nearest end.
 */
export function insertAtCaret(
  text: string,
  caret: number,
  insert: string,
): { readonly text: string; readonly caret: number } | null {
  const at = Number.isFinite(caret)
    ? Math.min(Math.max(0, Math.trunc(caret)), text.length)
    : text.length;
  const next = text.slice(0, at) + insert + text.slice(at);
  return next.length > MAX_COMMENT_TEXT ? null : { text: next, caret: at + insert.length };
}

/**
 * Whether text can be posted: something shown, within the limit.
 */
export function postable(text: string): boolean {
  return text.trim().length > 0 && text.length <= MAX_COMMENT_TEXT;
}

/**
 * What a device keeps of a comment not yet posted (#208): drafts of new threads, each with the
 * anchor it was started at, and drafts of replies, by thread.
 */
export interface CommentDrafts {
  readonly threads: readonly {
    readonly id: string;
    readonly anchor: CommentAnchor;
    readonly text: string;
  }[];
  readonly replies: Readonly<Record<string, string>>;
}

/**
 * No drafts.
 */
export const NO_DRAFTS: CommentDrafts = Object.freeze({ threads: [], replies: {} });

/**
 * The most drafts of either kind a device keeps, so a hostile or corrupt store cannot grow
 * without end.
 */
export const MAX_DRAFTS = 200;

/**
 * Reads drafts back from what the device stored: only entries of the right shape, text within the
 * limit, at most MAX_DRAFTS of each kind; anything else reads as no drafts.
 */
export function readDrafts(raw: string | null): CommentDrafts {
  // Anything that does not parse, or is not an object, reads as no drafts.
  if (raw === null) return NO_DRAFTS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    // JSON.parse refuses text that is not JSON with a SyntaxError: no drafts.
    ignoreExpected(error, SyntaxError);
    return NO_DRAFTS;
  }
  if (typeof parsed !== "object" || parsed === null) return NO_DRAFTS;
  const stored: unknown = Reflect.get(parsed, "threads");
  const replied: unknown = Reflect.get(parsed, "replies");
  const threads: { id: string; anchor: CommentAnchor; text: string }[] = [];
  for (const entry of Array.isArray(stored) ? stored.slice(0, MAX_DRAFTS) : []) {
    const id: unknown = typeof entry === "object" && entry !== null
      ? Reflect.get(entry, "id")
      : null;
    const text: unknown = typeof entry === "object" && entry !== null
      ? Reflect.get(entry, "text")
      : null;
    const anchor = check(
      COMMENT_ANCHOR,
      typeof entry === "object" && entry !== null ? Reflect.get(entry, "anchor") : null,
    );
    if (typeof id !== "string" || typeof text !== "string" || !anchor.ok) continue;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || text.length > MAX_COMMENT_TEXT) continue;
    threads.push({ id, anchor: anchor.value, text });
  }
  const replies = new Map<string, string>();
  if (typeof replied === "object" && replied !== null && !Array.isArray(replied)) {
    for (const key of Object.keys(replied).slice(0, MAX_DRAFTS)) {
      const text: unknown = Reflect.get(replied, key);
      if (typeof text === "string" && text.length <= MAX_COMMENT_TEXT) replies.set(key, text);
    }
  }
  return { threads, replies: Object.fromEntries(replies) };
}

/**
 * Drafts as the device stores them: those with text, and no more than MAX_DRAFTS of either kind.
 */
export function writeDrafts(drafts: CommentDrafts): string {
  const replies = Object.entries(drafts.replies).filter(([, text]) => text.trim().length > 0)
    .slice(0, MAX_DRAFTS);
  const threads = drafts.threads.filter((one) => one.text.trim().length > 0).slice(0, MAX_DRAFTS);
  return JSON.stringify({ threads, replies: Object.fromEntries(replies) });
}

/**
 * The key a device keeps one board's drafts under.
 */
export function draftsKey(board: string): string {
  return `comments.drafts.${board}`;
}

/**
 * How a pin looks (#209, ADR-0188): blue while its thread holds a message the person has not
 * read, white once read, and gray with a check once resolved.
 */
export type PinTone = "unread" | "read" | "resolved";

/**
 * The tone of a thread's pin for `reader`, given the id of the last message they read. A resolved
 * thread reads as resolved even while it holds an unread message, since a reply reopens it and
 * this one was written before the resolution.
 */
export function pinTone(
  thread: CommentThread,
  readPoint: string | undefined,
  reader: CommentAuthor | null,
): PinTone {
  if (thread.resolved !== undefined) return "resolved";
  return reader !== null && unreadMessages(thread, readPoint, reader).length > 0
    ? "unread"
    : "read";
}

/**
 * How many threads hold a message `reader` has not read, resolved threads left out. This is the
 * number the badge shows.
 */
export function unreadThreads(
  threads: readonly CommentThread[],
  reads: ReadonlyMap<string, string>,
  reader: CommentAuthor | null,
): number {
  if (reader === null) return 0;
  let count = 0;
  for (const thread of threads) {
    if (pinTone(thread, reads.get(thread.id), reader) === "unread") count++;
  }
  return count;
}

/**
 * The order the panel lists threads in: the one with the newest message first, or the oldest
 * thread first.
 */
export type PanelSort = "newest" | "oldest";

/**
 * Which threads the panel lists: all of them, those with unread messages, those the person
 * started, or those that mention them.
 */
export type PanelFilter = "all" | "unread" | "mine" | "mentions";

/**
 * What the panel was asked to list.
 */
export interface PanelQuery {
  readonly text: string;
  readonly sort: PanelSort;
  readonly filter: PanelFilter;
  readonly resolved: boolean;
}

/**
 * The filter a control's value names; anything else reads as all.
 */
export function filterOf(value: string): PanelFilter {
  return value === "unread" || value === "mine" || value === "mentions" ? value : "all";
}

/**
 * The sort a control's value names; anything else reads as newest.
 */
export function sortOf(value: string): PanelSort {
  return value === "oldest" ? "oldest" : "newest";
}

/**
 * The panel's first query: everything open, the newest first, nothing searched for.
 */
export const PANEL_DEFAULT: PanelQuery = Object.freeze({
  text: "",
  sort: "newest",
  filter: "all",
  resolved: false,
});

/**
 * The time of a thread's newest message.
 */
function newestAt(thread: CommentThread): number {
  return thread.messages.at(-1)?.createdAt ?? 0;
}

/**
 * Whether a thread holds the words typed in the search: every word (split on spaces, case ignored,
 * both sides in one Unicode form) in a message's text or a writer's name. No words match
 * every thread. The text is matched as plain text, so a query of `<b>` finds only those characters.
 */
export function threadMatches(thread: CommentThread, text: string): boolean {
  const words = text.normalize("NFC").toLocaleLowerCase().split(/\s+/u).filter((
    one,
  ) => one !== "");
  if (words.length === 0) return true;
  const held = thread.messages
    .map((message) => `${message.author.name} ${message.text}`)
    .join("\n")
    .normalize("NFC")
    .toLocaleLowerCase();
  return words.every((word) => held.includes(word));
}

/**
 * The threads the panel lists for `query`: resolved ones only when asked for, the filter applied,
 * the search applied, then sorted (ties by id, so two panels list alike).
 */
export function panelThreads(
  threads: readonly CommentThread[],
  reads: ReadonlyMap<string, string>,
  reader: CommentAuthor | null,
  query: PanelQuery,
): CommentThread[] {
  // A thread stays when it passes the resolved switch and the chosen filter; the search and the
  // sort come after.
  const keep = (thread: CommentThread): boolean => {
    if (thread.resolved !== undefined && !query.resolved) return false;
    if (
      query.filter === "unread" &&
      pinTone(thread, reads.get(thread.id), reader) !== "unread"
    ) {
      return false;
    }
    if (query.filter === "mine") {
      return reader !== null && sameAuthor(thread.createdBy, reader);
    }
    if (query.filter === "mentions") {
      return reader !== null &&
        thread.messages.some((message) => message.mentions.some((one) => sameAuthor(one, reader)));
    }
    return true;
  };
  const kept = threads.filter((thread) => keep(thread) && threadMatches(thread, query.text));
  const sign = query.sort === "newest" ? -1 : 1;
  return kept.sort((first, second) => {
    const gap = (newestAt(first) - newestAt(second)) * sign;
    if (gap !== 0) return gap;
    return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
  });
}

/**
 * The height of one row of the panel, in pixels: the padding, the name line, an excerpt of two
 * lines and a place line of two lines, with the gaps between (#1113, it was 84, which cut the
 * last line; the place line gained its second line when its words came to the catalog, as the
 * longer pseudo-language's "Attached block was deleted" is wider than the panel).
 */
export const PANEL_ROW_HEIGHT = 132;

/**
 * How long the view glides to a thread picked in the panel, in milliseconds: `duration-slow`, as
 * every camera glide to a place.
 */
export const PANEL_GLIDE_MS: number = DURATION["duration-slow"];

/**
 * Where a panel row says its thread is (#209): "On canvas" for a pin on the board, the block's
 * name for one on a block, "On a line" for one on a connector, and that the block or line was
 * deleted for a pin whose block or line is gone.
 */
export function placeLabel(
  anchor: CommentAnchor,
  name: string | undefined,
  detached: boolean,
): string {
  if (anchor.type === "board") return translate("cmt.onCanvas");
  if (anchor.type === "connector") return translate(detached ? "cmt.lineGone" : "cmt.onLine");
  if (detached || name === undefined) return translate("cmt.blockGone");
  return name;
}

/**
 * One run of a message as its card draws it (#208): plain text, a mention of a writer the message
 * names, or a web or mail address. Every part is drawn as text; none is markup.
 */
export type MessagePart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "mention"; readonly text: string; readonly author: CommentAuthor }
  | { readonly kind: "link"; readonly text: string; readonly href: string };

/**
 * A run of text that may be an address: one starting `http://`, `https://`, `mailto:` or `www.`,
 * up to the next space.
 */
const ADDRESS = /(?:https?:\/\/|mailto:|www\.)[^\s<>"]+/giu;

/**
 * Characters that end a sentence rather than an address, taken off an address's end.
 */
const TRAILING = /[.,;:!?'"\u2019\u201D]+$/u;

/**
 * The parts of a message's text (#208): each `@name` that starts a word and names one of the
 * writers the message mentions becomes a mention, drawn with that writer's name as it is now; each
 * address that reads as a web page or an email address becomes a link; the rest stays text. A
 * mention the message does not carry, a look-alike name or an address of another scheme stays
 * text. The text is read in its composed form (NFC).
 */
export function messageParts(
  value: string,
  mentions: readonly CommentAuthor[],
): MessagePart[] {
  const text = value.normalize("NFC");
  const parts: MessagePart[] = [];
  let plain = 0;
  const push = (at: number, part: MessagePart, length: number) => {
    if (at > plain) parts.push({ kind: "text", text: text.slice(plain, at) });
    parts.push(part);
    plain = at + length;
  };
  for (const found of foundRuns(text, mentions)) push(found.at, found.part, found.length);
  if (plain < text.length) parts.push({ kind: "text", text: text.slice(plain) });
  return parts;
}

/**
 * A mention or a link found in a message, where it starts and how long it is.
 */
interface FoundRun {
  readonly at: number;
  readonly length: number;
  readonly part: MessagePart;
}

/**
 * The mentions and links of `text` in order, none overlapping another; a mention inside an
 * address is part of the address.
 */
function foundRuns(text: string, mentions: readonly CommentAuthor[]): FoundRun[] {
  const links = linksIn(text);
  const inLink = (at: number) => links.some((link) => at >= link.at && at < link.at + link.length);
  const named = mentionRuns(text, mentions).filter((run) => !inLink(run.at));
  return [...links, ...named].sort((first, second) => first.at - second.at);
}

/**
 * The addresses of `text` that read as links, with sentence punctuation left off their ends and a
 * closing bracket kept only when the address opened one.
 */
function linksIn(text: string): FoundRun[] {
  const runs: FoundRun[] = [];
  for (const match of text.matchAll(ADDRESS)) {
    let written = match[0].replace(TRAILING, "");
    while (written.endsWith(")") && count(written, "(") < count(written, ")")) {
      written = written.slice(0, -1).replace(TRAILING, "");
    }
    const href = readHref(/^www\./iu.test(written) ? `https://${written}` : written);
    if (href === undefined) continue;
    runs.push({
      at: match.index,
      length: written.length,
      part: { kind: "link", text: written, href },
    });
  }
  return runs;
}

/**
 * How many times `character` is in `text`.
 */
function count(text: string, character: string): number {
  return text.split(character).length - 1;
}

/**
 * The `@name` runs of `text` that name one of `mentions`: an `@` that starts a word, the longest
 * name that follows it in any case, and nothing after it that continues the name.
 */
function mentionRuns(text: string, mentions: readonly CommentAuthor[]): FoundRun[] {
  const names = mentions
    .map((author) => ({ author, key: author.name.normalize("NFC").toLowerCase() }))
    .filter((one) => one.key !== "")
    .sort((first, second) => second.key.length - first.key.length);
  const runs: FoundRun[] = [];
  for (let at = text.indexOf("@"); at !== -1; at = text.indexOf("@", at + 1)) {
    if (continuesWord(text[at - 1]) || text[at - 1] === "@") continue;
    const chosen = names.find((one) => {
      const written = text.slice(at + 1, at + 1 + one.key.length);
      return written.toLowerCase() === one.key && !continuesWord(text[at + 1 + one.key.length]);
    });
    if (chosen === undefined) continue;
    const length = chosen.key.length + 1;
    runs.push({
      at,
      length,
      part: { kind: "mention", text: `@${chosen.author.name}`, author: chosen.author },
    });
    at += length - 1;
  }
  return runs;
}

/**
 * True when a character continues a word, so `@Ann` does not mention `@Anna`.
 */
function continuesWord(character: string | undefined): boolean {
  return character !== undefined && /[\p{L}\p{N}_]/u.test(character);
}
