/**
 * @module
 * Following what a block links to (#226, ADR-0119), from its badge or with `app.link.follow`. A
 * block link goes to its blocks (ADR-0118). A web page or an email address is opened in the
 * person's browser or mail program by the core (`app.link.open`), never by the page, which never
 * navigates. The first link to each site this session asks first, naming the site in ASCII so a
 * look-alike reads as what it is. Anything that is no link is refused and said.
 *
 * ```mermaid
 * flowchart LR
 *   BADGE["Badge, app.link.follow"] --> READ["readHref"]
 *   READ -->|"block link"| GO["Go to block"]
 *   READ -->|"site asked before"| OPEN["Core: app.link.open"]
 *   READ -->|"new site"| ASK["Ask: open this link?"] -->|"Open"| OPEN
 *   READ -->|"no link"| SAY["Said"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { hrefSite, readBlockLink, readHref } from "@notorious/protocol";
import { readCommentLink } from "@notorious/protocol/commentLink";

/**
 * What following a link says when the block links nowhere, or to something no block may hold.
 */
export const NO_LINK = "This block links nowhere";

/**
 * What following says when the browser or mail program could not be opened.
 */
export const LINK_UNOPENED = "The link could not be opened";

/**
 * The site a question names for an email address, which has no host to name.
 */
export const EMAIL_SITE = "email";

/**
 * A question waiting for the person: open `href`, on `site`?
 */
export interface LinkAsk {
  readonly href: string;
  readonly site: string;
}

/**
 * What following a link needs: going to blocks, the sites asked about this session, asking, and
 * opening through the core.
 */
export interface FollowHost {
  goTo(board: string, blocks: readonly string[]): boolean;
  /**
   * Shows a comment thread a link names (#1834): true when it was shown; left out where nothing
   * shows threads.
   */
  openThread?(board: string, thread: string): boolean;
  trusted(site: string): boolean;
  ask(question: LinkAsk): void;
  open(href: string): void;
  say(message: BoardMessage): void;
  /**
   * Whether `href` was followed a moment ago, so this press is a click arriving twice (#1253).
   * Asked once for each address that is about to be opened or gone to, never for one that only
   * asks first.
   */
  repeated?(href: string): boolean;
}

/**
 * What following a link to a comment thread that is not on this board says.
 */
export const NO_THREAD = "That comment is not on this board";

/**
 * How long, in milliseconds, following the same address again counts as the same click: a double
 * click or an impatient press follows once.
 */
export const REPEAT_FOLLOW_MS = 600;

/**
 * The addresses followed a moment ago (#1253), so a double click on a link, or presses arriving
 * faster than the board can answer them, open a page or ask a question once. Keeps the last
 * address only: following a different one forgets the first.
 */
export class RecentFollows {
  #href: string | null = null;
  #at = Number.NEGATIVE_INFINITY;

  /**
   * Whether `href` was the address followed within REPEAT_FOLLOW_MS before `now`; either way it
   * is the address followed now. A `now` that is not a number, or that is before the last one,
   * is never a repeat.
   */
  repeats(href: string, now: number): boolean {
    const elapsed = now - this.#at;
    const again = href === this.#href && Number.isFinite(elapsed) && elapsed >= 0 &&
      elapsed < REPEAT_FOLLOW_MS;
    this.#href = href;
    this.#at = Number.isFinite(now) ? now : Number.NEGATIVE_INFINITY;
    return again;
  }
}

/**
 * The site `href` is asked about by: its host in ASCII, or EMAIL_SITE for an email address.
 */
export function siteOf(href: string): string {
  return hrefSite(href) ?? EMAIL_SITE;
}

/**
 * Follows `href`; false when it is no link.
 */
export function followHref(host: FollowHost, href: string | undefined): boolean {
  const read = readHref(href);
  if (read === undefined) {
    host.say(failure(NO_LINK));
    return false;
  }
  const blocks = readBlockLink(read);
  if (blocks !== undefined) {
    return host.repeated?.(read) === true ? true : host.goTo(blocks.board, blocks.blocks);
  }
  const thread = readCommentLink(read);
  if (thread !== undefined) {
    if (host.repeated?.(read) === true) return true;
    if (host.openThread?.(thread.board, thread.thread) === true) return true;
    host.say(failure(NO_THREAD));
    return false;
  }
  const site = siteOf(read);
  // A question is not a follow: asking again changes nothing, and what is answered is followed.
  if (!host.trusted(site)) host.ask({ href: read, site });
  else if (host.repeated?.(read) !== true) host.open(read);
  return true;
}
