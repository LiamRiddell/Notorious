/**
 * @module
 * Tests of the page dates, the structured data, the blog's list and feed, and the sitemap's
 * `lastmod`: ordinary, boundary and hostile input.
 */
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { buildSitemap } from "./build.ts";
import {
  buildFeed,
  expandPosts,
  isPostPath,
  newestPostDay,
  readPost,
  renderPostList,
  sortPosts,
} from "./blogPosts.ts";
import { shownFaqEntries } from "./faq.ts";
import {
  dateAsRssDate,
  dateInWords,
  isCalendarDay,
  lastModifiedDay,
  readPageDates,
} from "./pageDates.ts";
import {
  articleData,
  faqPageData,
  jsonForScript,
  jsonLdScript,
  softwareApplicationData,
  structuredDataFor,
  type StructuredDataInput,
} from "./structuredData.ts";

const NO_DATES = { published: null, updated: null };

const input: StructuredDataInput = {
  path: "index.html",
  title: "A title",
  description: "A description",
  dates: NO_DATES,
  siteUrl: "https://a.b/site",
  githubUrl: "https://github.com/x/y",
  version: "1.2.3",
  questions: [],
};

/**
 * Reads back the JSON a script element holds, as a browser's JSON reader would.
 */
function scriptData(html: string): unknown {
  const match = /^<script type="application\/ld\+json">(.*)<\/script>$/s.exec(html);
  return JSON.parse(match?.[1] ?? "null");
}

Deno.test("pageDates: real days are read, impossible and look-alike days are refused", () => {
  assert(isCalendarDay("2026-12-22"));
  assert(isCalendarDay("2028-02-29"));
  for (const bad of ["2026-02-29", "2026-13-01", "2026-1-5", "2026-12-22 ", "", "22-12-2026"]) {
    assertFalse(isCalendarDay(bad), bad);
  }
  assertEquals(dateInWords("2026-12-22"), "December 22, 2026");
  assertEquals(dateInWords("2026-01-05"), "January 5, 2026");
  assertThrows(() => dateInWords("soon"));
  assertEquals(dateAsRssDate("2026-12-22"), "Tue, 22 Dec 2026 00:00:00 GMT");
  assertEquals(dateAsRssDate("2026-01-05"), "Mon, 05 Jan 2026 00:00:00 GMT");
  assertThrows(() => dateAsRssDate("2026-02-30"));
});

Deno.test("pageDates: published and updated are read and checked against each other", () => {
  assertEquals(readPageDates(new Map(), "a.html"), NO_DATES);
  const both = new Map([["published", "2026-12-22"], ["updated", "2026-12-23"]]);
  assertEquals(readPageDates(both, "a.html"), { published: "2026-12-22", updated: "2026-12-23" });
  assertEquals(lastModifiedDay(readPageDates(both, "a.html")), "2026-12-23");
  assertEquals(lastModifiedDay({ published: "2026-12-22", updated: null }), "2026-12-22");
  assertEquals(lastModifiedDay(NO_DATES), null);
  assertThrows(() => readPageDates(new Map([["updated", "2026-12-22"]]), "a.html"));
  assertThrows(() =>
    readPageDates(new Map([["published", "2026-12-22"], ["updated", "2026-12-21"]]), "a.html")
  );
  assertThrows(() => readPageDates(new Map([["published", "yesterday"]]), "a.html"));
});

Deno.test("structuredData: script text can never close its element or open a comment", () => {
  const hostile = '</script><script>alert(1)</script><!-- & \u2028 \u2029 "quote"';
  const text = jsonForScript({ hostile });
  for (const forbidden of ["<", ">", "&", "\u2028", "\u2029"]) {
    assertFalse(text.includes(forbidden), `holds ${forbidden}`);
  }
  assertEquals(JSON.parse(text), { hostile });
  const script = jsonLdScript({ hostile });
  assertEquals(script.split("</script>").length, 2);
  assertEquals(scriptData(script), { hostile });
});

Deno.test("structuredData: the application is free, open and names the version, with no rating", () => {
  const data = softwareApplicationData(input);
  assertEquals(data["@type"], "SoftwareApplication");
  assertEquals(data["softwareVersion"], "1.2.3");
  assertEquals(data["operatingSystem"], "Windows, macOS, Linux");
  assertEquals(data["isAccessibleForFree"], true);
  assertEquals(data["downloadUrl"], "https://a.b/site/download.html");
  assert(JSON.stringify(data["offers"]).includes('"price":"0"'));
  const text = JSON.stringify(data);
  for (const word of ["aggregateRating", "review", "ratingValue"]) assertFalse(text.includes(word));
});

Deno.test("structuredData: an article carries the page's own days and address", () => {
  const dates = { published: "2026-12-22", updated: null };
  const data = articleData({ ...input, path: "blog/post.html", dates });
  assertEquals(data["@type"], "Article");
  assertEquals(data["datePublished"], "2026-12-22");
  assertEquals(data["dateModified"], "2026-12-22");
  assertEquals(data["mainEntityOfPage"], "https://a.b/site/blog/post.html");
  const later = articleData({
    ...input,
    path: "blog/post.html",
    dates: { ...dates, updated: "2027-01-02" },
  });
  assertEquals(later["dateModified"], "2027-01-02");
});

Deno.test("structuredData: questions are the ones shown, answered in plain text", () => {
  const entries = [
    { question: "Is it free?", paragraphs: ["Yes.", "Use `deno` if you like."] },
    { question: "Second?", paragraphs: ["Two."] },
    { question: "Third?", paragraphs: ["Three."] },
  ];
  const text = JSON.stringify(faqPageData(entries.slice(0, 1)));
  assert(text.includes('"name":"Is it free?"'));
  assert(text.includes('"text":"Yes. Use deno if you like."'));
  // A link is told by its words, and its address is left out.
  const linked = [{ question: "Where?", paragraphs: ["In [the tour](https://example.com/a)."] }];
  assert(JSON.stringify(faqPageData(linked)).includes('"text":"In the tour."'));
  assertFalse(text.includes("Second?"));
  assertEquals(shownFaqEntries("<p>no tag</p>", entries), []);
  assertEquals(shownFaqEntries('<site-faq count="2"></site-faq>', entries).length, 2);
  assertEquals(shownFaqEntries("<site-faq></site-faq>", entries).length, 3);
  assertEquals(shownFaqEntries("<site-faq></site-faq>", undefined), []);
});

Deno.test("structuredData: each page gets only the data that is true of it", () => {
  assertEquals(structuredDataFor({ ...input, path: "roadmap.html" }), "");
  const home = structuredDataFor(input);
  assertEquals(home.split("<script").length, 2);
  assert(home.includes('"SoftwareApplication"'));
  const post = structuredDataFor({
    ...input,
    path: "blog/post.html",
    dates: { published: "2026-12-22", updated: null },
  });
  assert(post.includes('"Article"'));
  assertFalse(post.includes("SoftwareApplication"));
  const faqPage = structuredDataFor({
    ...input,
    path: "download.html",
    questions: [{ question: "Q?", paragraphs: ["A."] }],
  });
  assertEquals(faqPage.split("<script").length, 3);
  // A hostile title stays inside its string and its script.
  const hostile = structuredDataFor({
    ...input,
    path: "blog/post.html",
    title: '"}</script><img src=x onerror=alert(1)>',
    dates: { published: "2026-12-22", updated: null },
  });
  assertEquals(hostile.split("</script>").length, 2);
  assertFalse(hostile.includes("<img"));
});

const posts = [
  readPost(
    "blog/b.html",
    new Map([["title", "B"], ["description", "Bee"], ["published", "2026-12-22"]]),
  ),
  readPost(
    "blog/c.html",
    new Map([["title", "C"], ["description", "Sea"], ["published", "2026-12-24"]]),
  ),
  readPost(
    "blog/a.html",
    new Map([["title", "A"], ["description", "Ay"], ["published", "2026-12-22"]]),
  ),
];

Deno.test("blogPosts: posts are the blog's pages but the index, newest first, ties by path", () => {
  assert(isPostPath("blog/a.html"));
  assertFalse(isPostPath("blog/index.html"));
  assertFalse(isPostPath("docs/a.html"));
  assertFalse(isPostPath("blog/feed.xml"));
  assertEquals(sortPosts(posts).map((post) => post.path), [
    "blog/c.html",
    "blog/a.html",
    "blog/b.html",
  ]);
  assertEquals(newestPostDay(posts), "2026-12-24");
  assertEquals(newestPostDay([]), null);
});

Deno.test("blogPosts: a post with no day, no title or a false day is refused by name", () => {
  const error = assertThrows(() =>
    readPost("blog/x.html", new Map([["title", "T"], ["description", "D"]]))
  );
  assert(String(error).includes("published"));
  assertThrows(() => readPost("blog/x.html", new Map([["published", "2026-12-22"]])));
  assertThrows(() =>
    readPost(
      "blog/x.html",
      new Map([["title", "T"], ["description", "D"], ["published", "2026-02-30"]]),
    )
  );
});

Deno.test("blogPosts: the list is escaped and cannot hold a placeholder or markup", () => {
  const hostile = readPost(
    "blog/h.html",
    new Map([
      ["title", "<img src=x> {{root}}"],
      ["description", '"><script>alert(1)</script> {{ version }}'],
      ["published", "2026-12-22"],
    ]),
  );
  const html = renderPostList([hostile]);
  assertFalse(html.includes("<img"));
  assertFalse(html.includes("<script"));
  assertFalse(html.includes("{{ version"));
  assertFalse(html.includes("{{root}} "));
  assert(html.includes('href="{{root}}blog/h.html"'));
  assert(html.includes('<time datetime="2026-12-22">December 22, 2026</time>'));
  assertEquals(expandPosts("<p>none</p>", undefined), "<p>none</p>");
  assertThrows(() => expandPosts("<site-posts></site-posts>", undefined));
  assertEquals(expandPosts("<site-posts></site-posts>", []), "");
});

Deno.test("blogPosts: the feed is well formed, ordered, dated by its posts and the same each time", () => {
  const feed = buildFeed(posts, "https://a.b/site", "Notes & more");
  assertEquals(feed, buildFeed([...posts].reverse(), "https://a.b/site/", "Notes & more"));
  assert(feed.includes("<description>Notes &amp; more</description>"));
  assert(feed.includes("<lastBuildDate>Thu, 24 Dec 2026 00:00:00 GMT</lastBuildDate>"));
  assert(feed.indexOf("blog/c.html") < feed.indexOf("blog/a.html"));
  assert(feed.includes('<atom:link href="https://a.b/site/blog/feed.xml"'));
  const empty = buildFeed([], "https://a.b", "None");
  assertFalse(empty.includes("<item>"));
  assertFalse(empty.includes("lastBuildDate"));
  const hostile = buildFeed(
    [readPost(
      "blog/h.html",
      new Map([["title", "A\u0000<b>&\u001F"], ["description", "D"], ["published", "2026-12-22"]]),
    )],
    "https://a.b",
    "D",
  );
  assert(hostile.includes("<title>A&lt;b&gt;&amp;</title>"));
  assertFalse(hostile.includes("\u0000"));
});

Deno.test("buildSitemap: lastmod comes from the page's own day and is left off where there is none", () => {
  const sitemap = buildSitemap(
    ["index.html", "blog/a.html"],
    "https://a.b/site",
    new Map([["blog/a.html", "2026-12-22"]]),
  );
  assert(sitemap.includes("<loc>https://a.b/site/</loc></url>"));
  assert(sitemap.includes("<loc>https://a.b/site/blog/a.html</loc><lastmod>2026-12-22</lastmod>"));
  assertEquals(sitemap.split("<lastmod>").length, 2);
});
