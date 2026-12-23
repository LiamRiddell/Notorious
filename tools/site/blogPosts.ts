/**
 * @module
 * The blog's list and feed, built from each post's own metadata comments (`title`, `description`
 * and `published`), so a new post needs no edit anywhere else. Posts are ordered newest first, and
 * posts of one day by their path, so the order never changes between builds. The feed's dates are
 * the posts' own, never the time of the build.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { escapeHtml } from "./escape.ts";
import { dateAsRssDate, dateInWords, readPageDates } from "./pageDates.ts";

/**
 * One post as its metadata names it.
 */
export interface BlogPost {
  /**
   * The post's path under `site/`: `blog/public-alpha.html`.
   */
  readonly path: string;
  readonly title: string;
  readonly description: string;
  /**
   * The day it was published, `YYYY-MM-DD`.
   */
  readonly published: string;
  /**
   * The day it was last updated, `YYYY-MM-DD`, or `null` when it has not been.
   */
  readonly updated: string | null;
}

const BLOG_INDEX = "blog/index.html";
const POSTS_TAG = /<site-posts><\/site-posts>/g;

/**
 * Whether XML 1.0 allows a UTF-16 unit in text: tab, line feed and carriage return, and everything
 * from the space on except the two marks that are no characters.
 */
function allowedInXml(unit: string): boolean {
  const code = unit.charCodeAt(0);
  return code >= 0x20
    ? code !== 0xfffe && code !== 0xffff
    : code === 0x09 || code === 0x0a || code === 0x0d;
}

/**
 * Whether a page is a post: any page under `blog/` except the index.
 */
export function isPostPath(path: string): boolean {
  return path.startsWith("blog/") && path !== BLOG_INDEX && path.endsWith(".html");
}

/**
 * Reads one post from its path and metadata. A post with no title, description or `published` day
 * is an error that names the missing comment, so a post is never left out of the list unseen.
 */
export function readPost(path: string, metadata: ReadonlyMap<string, string>): BlogPost {
  const dates = readPageDates(metadata, path);
  const title = metadata.get("title") ?? "";
  const description = metadata.get("description") ?? "";
  if (title === "" || description === "") {
    throw new ArgumentError({ message: `${path} has no title or description` });
  }
  if (dates.published === null) {
    throw new ArgumentError({
      message: `${path} has no "published" comment, so the blog cannot place it`,
    });
  }
  return { path, title, description, published: dates.published, updated: dates.updated };
}

/**
 * Posts newest first; posts of one day by path, so the order is the same on every build.
 */
export function sortPosts(posts: readonly BlogPost[]): BlogPost[] {
  return [...posts].sort((first, second) =>
    second.published.localeCompare(first.published) || first.path.localeCompare(second.path)
  );
}

/**
 * Text for the blog list's markup. The braces are written as character references, since the build
 * fills `{{name}}` placeholders after the list is drawn and a title must never be one.
 */
function listText(value: string): string {
  return escapeHtml(value).replaceAll("{", "&#123;").replaceAll("}", "&#125;");
}

/**
 * The rows of the blog index, one per post, newest first, each with its date, its description and
 * a link written from the site's root with the `{{root}}` placeholder.
 */
export function renderPostList(posts: readonly BlogPost[]): string {
  const rows = sortPosts(posts).map((post) =>
    [
      '<li class="post">',
      `  <h2 class="big">${listText(post.title)}</h2>`,
      '  <div class="post__text">',
      `    <p class="text-small muted"><time datetime="${post.published}">${
        dateInWords(post.published)
      }</time></p>`,
      `    <p class="text-body muted">${listText(post.description)}</p>`,
      `    <kit-button variant="link" href="{{root}}${
        listText(post.path)
      }">Read the post</kit-button>`,
      "  </div>",
      "</li>",
    ].join("\n")
  );
  return rows.join("\n");
}

/**
 * Replaces the page's `<site-posts></site-posts>` tag with the post list. A page that asks for the
 * tag without the posts is an error.
 */
export function expandPosts(html: string, posts: readonly BlogPost[] | undefined): string {
  if (!html.includes("<site-posts")) return html;
  if (posts === undefined) {
    throw new ArgumentError({ message: "a page asks for the blog's posts but the build has none" });
  }
  return html.replaceAll(POSTS_TAG, () => renderPostList(posts));
}

/**
 * The newest day among the posts, or `null` for a blog with none. The blog index changes when a
 * post is added, so this is its `lastmod`.
 */
export function newestPostDay(posts: readonly BlogPost[]): string | null {
  return sortPosts(posts)[0]?.published ?? null;
}

/**
 * Text safe in an XML document: characters XML forbids are dropped, the rest is escaped.
 */
function xmlText(value: string): string {
  return escapeHtml(value.split("").filter(allowedInXml).join(""));
}

/**
 * The RSS 2.0 feed of the posts, newest first. `siteUrl` is the site's address; the channel
 * describes itself with `description`. Its dates are the newest post's, never the build's.
 */
export function buildFeed(
  posts: readonly BlogPost[],
  siteUrl: string,
  description: string,
): string {
  const base = siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`;
  const ordered = sortPosts(posts);
  const newest = ordered[0];
  // One item for each post, from the post's own text and day.
  const items = ordered.map((post) => {
    const address = xmlText(`${base}${post.path}`);
    return [
      "    <item>",
      `      <title>${xmlText(post.title)}</title>`,
      `      <link>${address}</link>`,
      `      <guid isPermaLink="true">${address}</guid>`,
      `      <pubDate>${dateAsRssDate(post.published)}</pubDate>`,
      `      <description>${xmlText(post.description)}</description>`,
      "    </item>",
    ].join("\n");
  });
  // The channel's dates are the newest post's, so the same posts always give the same feed.
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>Notorious blog</title>",
    `    <link>${xmlText(`${base}blog/index.html`)}</link>`,
    `    <description>${xmlText(description)}</description>`,
    "    <language>en</language>",
    `    <atom:link href="${
      xmlText(`${base}blog/feed.xml`)
    }" rel="self" type="application/rss+xml"/>`,
    ...(newest === undefined
      ? []
      : [`    <lastBuildDate>${dateAsRssDate(newest.published)}</lastBuildDate>`]),
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
