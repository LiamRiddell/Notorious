/**
 * @module
 * The structured data (JSON-LD) the build puts in a page's head, made only from what the page and
 * the release already hold: a software application for the home and download pages, an article for
 * a post, and the questions for a page that shows them. Nothing is typed twice, nothing is a rating
 * or a count, and the text is escaped so a title can never close the script that carries it.
 */
import type { FaqEntry } from "./faq.ts";
import type { PageDates } from "./pageDates.ts";

/**
 * The pages that describe the application itself, by path under `site/`.
 */
export const APPLICATION_PAGES: readonly string[] = ["index.html", "download.html"];

/**
 * The facts the data is made from. `siteUrl` has no trailing slash.
 */
export interface StructuredDataInput {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly dates: PageDates;
  readonly siteUrl: string;
  readonly githubUrl: string;
  readonly version: string;
  readonly questions: readonly FaqEntry[];
}

const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.html";
const LINE_SEPARATORS = /[\u2028\u2029]/g;

/**
 * The address of a page: the site's own address for the home page, else the address and the path.
 */
export function pageAddress(siteUrl: string, path: string): string {
  return path === "index.html" ? `${siteUrl}/` : `${siteUrl}/${path}`;
}

/**
 * JSON as text that is safe inside a `<script>` element: the characters that could end the script
 * or open a comment (`<`, `>`, `&`) and the two line separators a script would stop at are written
 * as `\u` escapes, which a JSON reader reads back as the same characters.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replace(LINE_SEPARATORS, (mark) => `\\u${mark.charCodeAt(0).toString(16)}`);
}

/**
 * One JSON-LD script element holding the data.
 */
export function jsonLdScript(value: unknown): string {
  return `<script type="application/ld+json">${jsonForScript(value)}</script>`;
}

/**
 * The application: free, open source under the AGPL-3.0, for three systems, at the version the
 * release file names. It has no rating, no review and no count, because the site has none.
 */
export function softwareApplicationData(input: StructuredDataInput): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Notorious",
    description: input.description,
    url: `${input.siteUrl}/`,
    applicationCategory: "DesignApplication",
    operatingSystem: "Windows, macOS, Linux",
    softwareVersion: input.version,
    isAccessibleForFree: true,
    license: LICENSE_URL,
    downloadUrl: `${input.siteUrl}/download.html`,
    sameAs: [input.githubUrl],
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
}

/**
 * The article for a post: its title, description and days, and the site as its publisher and
 * author, since the developers write it as one team.
 */
export function articleData(input: StructuredDataInput): Record<string, unknown> {
  const publisher = {
    "@type": "Organization",
    name: "Notorious",
    url: `${input.siteUrl}/`,
  };
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: input.title,
    description: input.description,
    datePublished: input.dates.published,
    dateModified: input.dates.updated ?? input.dates.published,
    mainEntityOfPage: pageAddress(input.siteUrl, input.path),
    image: `${input.siteUrl}/media/og.png`,
    inLanguage: "en",
    author: publisher,
    publisher,
  };
}

/**
 * One answer as plain text: its paragraphs joined by a space, with the backticks that mark code
 * left out.
 */
function answerText(entry: FaqEntry): string {
  return entry.paragraphs.join(" ").replaceAll("`", "");
}

/**
 * The questions a page shows, each with the answer the page shows.
 */
export function faqPageData(questions: readonly FaqEntry[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: questions.map((entry) => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: { "@type": "Answer", text: answerText(entry) },
    })),
  };
}

/**
 * Every JSON-LD script a page gets: the application on the home and download pages, the article on
 * a page with a `published` day, and the questions where the page shows some. A page with none of
 * these gets an empty string.
 */
export function structuredDataFor(input: StructuredDataInput): string {
  const scripts: string[] = [];
  if (APPLICATION_PAGES.includes(input.path)) {
    scripts.push(jsonLdScript(softwareApplicationData(input)));
  }
  if (input.dates.published !== null) scripts.push(jsonLdScript(articleData(input)));
  if (input.questions.length > 0) scripts.push(jsonLdScript(faqPageData(input.questions)));
  return scripts.join("\n    ");
}
