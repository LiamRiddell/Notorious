/**
 * @module
 * The shell of the website's docs section. The docs pages are written once in
 * `site/source/pages/docs/`, each with a `docs` metadata line naming its slug, and the build wraps
 * the page's own text in the shell this module draws: a left navigation on a wide screen, the same
 * list folded into a compact menu on a phone, and links to the previous and the next page. The
 * order below is the order of the navigation and of the previous and next links.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { escapeHtml } from "./escape.ts";
import { readText } from "./tagText.ts";

/**
 * One page of the docs: its slug (the file's name without `.html`), the words the navigation
 * shows and the group it sits in.
 */
export interface DocumentationPage {
  readonly slug: string;
  readonly label: string;
  readonly group: string;
}

/**
 * Every docs page in reading order. The first is the docs home.
 */
export const DOCUMENTATION_PAGES: readonly DocumentationPage[] = [
  { slug: "index", label: "Docs home", group: "Start here" },
  { slug: "getting-started", label: "Getting started", group: "Start here" },
  { slug: "install-windows", label: "Install on Windows", group: "Start here" },
  { slug: "install-macos", label: "Install on macOS", group: "Start here" },
  { slug: "install-linux", label: "Install on Linux", group: "Start here" },
  { slug: "board", label: "The board", group: "Use Notorious" },
  { slug: "agent", label: "Working with the agent", group: "Use Notorious" },
  { slug: "export", label: "Export", group: "Use Notorious" },
  { slug: "shortcuts", label: "Keyboard shortcuts", group: "Use Notorious" },
  { slug: "mcp", label: "Connect other agents over MCP", group: "Connect" },
  { slug: "privacy-and-files", label: "Privacy and your files", group: "Your data" },
  { slug: "troubleshooting", label: "Troubleshooting and known issues", group: "Your data" },
];

/**
 * The path of a docs page under `site/`.
 */
export function documentationPath(slug: string): string {
  return `docs/${slug}.html`;
}

/**
 * The docs page a path names, or `null` when the path is not a docs page.
 */
export function documentationPageOf(slug: string): DocumentationPage | null {
  return DOCUMENTATION_PAGES.find((page) => page.slug === slug) ?? null;
}

/**
 * The groups in order, each with its pages.
 */
function grouped(): Array<{ group: string; pages: DocumentationPage[] }> {
  const groups: Array<{ group: string; pages: DocumentationPage[] }> = [];
  for (const page of DOCUMENTATION_PAGES) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.group === page.group) last.pages.push(page);
    else groups.push({ group: page.group, pages: [page] });
  }
  return groups;
}

/**
 * The navigation list for the page `current`, as kit buttons the build then draws. The page you
 * are on is marked with `aria-current`.
 */
function navigationList(current: string, size: "sm" | "default"): string {
  return grouped().map(({ group, pages }) => {
    const items = pages.map((page) => {
      const mark = page.slug === current ? "page" : "false";
      return `<li><kit-button variant="ghost" size="${size}" href="{{root}}${
        documentationPath(page.slug)
      }" aria-current="${mark}">${escapeHtml(page.label)}</kit-button></li>`;
    }).join("");
    return `<div class="docs-nav__group"><p class="docs-nav__title text-group-label muted">${
      escapeHtml(group)
    }</p><ul class="docs-nav__list">${items}</ul></div>`;
  }).join("");
}

/**
 * The previous and next links of the page `current`, or an empty text when it is the only page.
 */
function pager(current: string): string {
  const index = DOCUMENTATION_PAGES.findIndex((page) => page.slug === current);
  const before = DOCUMENTATION_PAGES[index - 1];
  const after = DOCUMENTATION_PAGES[index + 1];
  const link = (page: DocumentationPage, direction: "Previous" | "Next"): string =>
    `<kit-button variant="outline" size="lg" href="{{root}}${
      documentationPath(page.slug)
    }" class="docs-pager__${direction.toLowerCase()}">${direction}: ${
      escapeHtml(page.label)
    }</kit-button>`;
  const previous = before === undefined ? "" : link(before, "Previous");
  const next = after === undefined ? "" : link(after, "Next");
  return `<nav class="docs-pager" aria-label="Previous and next page">${previous}${next}</nav>`;
}

/**
 * A heading's text as an address fragment: lowercase words joined by hyphens.
 */
function headingSlug(text: string): string {
  const words = text.replace(/<[^>]*>/g, " ").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const slug = words.join("-").slice(0, 60);
  return slug === "" ? "section" : slug;
}

/**
 * Gives every plain `<h2>` of a docs page an id, and returns the page with the ids and the
 * headings' ids and words, so a long page can say what is on it.
 */
export function numberedHeadings(
  body: string,
): { body: string; headings: Array<{ id: string; text: string }> } {
  const headings: Array<{ id: string; text: string }> = [];
  const used = new Set<string>();
  const marked = body.replace(/<h2>([\s\S]*?)<\/h2>/g, (_match, inner: string) => {
    const base = headingSlug(inner);
    let id = base;
    for (let count = 2; used.has(id); count += 1) id = `${base}-${count}`;
    used.add(id);
    headings.push({ id, text: readText(inner.replace(/<[^>]*>/g, "").trim()) });
    return `<h2 id="${id}">${inner}</h2>`;
  });
  return { body: marked, headings };
}

/**
 * The "On this page" links of a long page: one link to each of its headings, or an empty text
 * for a page with fewer than three.
 */
function onThisPage(headings: ReadonlyArray<{ id: string; text: string }>): string {
  if (headings.length < 3) return "";
  const items = headings.map((heading) =>
    `<li><a href="#${heading.id}">${escapeHtml(heading.text)}</a></li>`
  ).join("");
  return `<nav class="docs-toc" aria-label="On this page"><p class="docs-toc__title">On this page</p><ul>${items}</ul></nav>`;
}

/**
 * Puts `insert` after the page's opening line (its lede, or failing that its title).
 */
function afterOpening(body: string, insert: string): string {
  if (insert === "") return body;
  const lede = /<p[^>]*class="lede[^"]*"[^>]*>[\s\S]*?<\/p>/.exec(body);
  const end = lede !== null ? lede.index + lede[0].length : body.indexOf("</h1>") + 5;
  return end < 5 ? body : body.slice(0, end) + insert + body.slice(end);
}

/**
 * Makes every code block of a docs page reachable by keyboard: a block wider than the page scrolls
 * sideways, and a scrolling block that cannot take focus cannot be scrolled without a pointer. Each
 * `<pre>` gets `tabindex="0"` and the name "Code example" as a group, unless the page already set
 * either, so every docs page gets it from here and none repeats it.
 */
export function reachableCode(body: string): string {
  return body.replace(/<pre(\s[^>]*)?>/g, (_tag, attributes: string | undefined) => {
    const present = attributes ?? "";
    const focus = /\btabindex=/.test(present) ? "" : ' tabindex="0"';
    const name = /\b(role|aria-label|aria-labelledby)=/.test(present)
      ? ""
      : ' role="group" aria-label="Code example"';
    return `<pre${present}${focus}${name}>`;
  });
}

/**
 * Wraps the text of the docs page `slug` in the docs shell. A slug that is not in `DOCUMENTATION_PAGES` is
 * an error, so a page cannot ship without a place in the navigation.
 */
export function wrapDocumentationPage(slug: string, body: string): string {
  if (documentationPageOf(slug) === null) {
    throw new ArgumentError({ message: `docs page "${slug}" is not in the docs navigation` });
  }
  const numbered = numberedHeadings(body);
  const opened = reachableCode(afterOpening(numbered.body, onThisPage(numbered.headings)));
  return [
    '<div class="wrap docs">',
    '<aside class="docs-side">',
    '<kit-section title="Docs menu" id="docs-menu" class="docs-menu"><nav aria-label="Docs menu">',
    navigationList(slug, "default"),
    "</nav></kit-section>",
    `<nav class="docs-nav" aria-label="Docs">${navigationList(slug, "sm")}</nav>`,
    "</aside>",
    `<article class="docs-body">${opened}${pager(slug)}</article>`,
    "</div>",
  ].join("");
}
