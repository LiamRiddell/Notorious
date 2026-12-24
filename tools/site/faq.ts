/**
 * @module
 * The website's FAQ is `docs/launch/faq.md`, the one source the launch copy keeps. The build reads
 * it, so no answer is typed twice: each `## question` heading and the paragraphs under it become
 * one row of the page's FAQ, the first open. A page asks for the rows with
 * `<site-faq></site-faq>`, or `<site-faq count="6"></site-faq>` for only the first six, which are the
 * ones the file puts first. An answer may hold `code` and [links](https://example.com). A row with
 * no answer, no question at all, a question the kit's markup could not hold, or a link to anything
 * but an `https` address is an error, never an empty row or a link that goes nowhere.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { escapeHtml } from "./escape.ts";

/**
 * One question and its answer, as written in the markdown file.
 */
export interface FaqEntry {
  /**
   * The question, the heading's text.
   */
  readonly question: string;
  /**
   * The answer's paragraphs, each as written with its line breaks joined by a space.
   */
  readonly paragraphs: readonly string[];
}

const TAG = /<site-faq(?: count="(\d{1,2})")?><\/site-faq>/g;
const HAS_TAG = /<site-faq[ >]/;

/**
 * Reads the questions and answers of the FAQ file. Text before the first `## ` heading (the
 * title and the draft note) is not an answer. Throws when a question has no answer, a question
 * holds a double quote, or the file has no question.
 */
export function readFaq(markdown: string): FaqEntry[] {
  // A heading closes the entry before it, a blank line closes a paragraph, and any other line is text.
  const entries: FaqEntry[] = [];
  let question: string | null = null;
  let paragraphs: string[] = [];
  let current: string[] = [];
  const endParagraph = () => {
    if (current.length > 0) paragraphs.push(current.join(" "));
    current = [];
  };
  const endEntry = () => {
    endParagraph();
    if (question === null) return;
    if (paragraphs.length === 0) {
      throw new ArgumentError({ message: `the FAQ question "${question}" has no answer` });
    }
    entries.push({ question, paragraphs });
    paragraphs = [];
  };
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^##(\s|$)/.test(line)) {
      endEntry();
      question = line.slice(2).trim();
      if (question === "" || question.includes('"')) {
        throw new ArgumentError({ message: "a FAQ question is empty or holds a double quote" });
      }
    } else if (question === null || line.startsWith("#")) {
      continue;
    } else if (line === "") {
      endParagraph();
    } else {
      current.push(line);
    }
  }
  endEntry();
  if (entries.length === 0) throw new ArgumentError({ message: "the FAQ file has no question" });
  return entries;
}

/**
 * A run of `code`, or a link with its words and its address, whichever comes first.
 */
const MARKED = /`([^`]*)`|(?<!!)\[([^[\]]+)\]\(([^()\s]*)\)/g;

/**
 * What is left of a link this build does not read: an address standing by itself, a link that names
 * its address elsewhere, an image, and one with a title, brackets in its address or a line break in it.
 */
const UNREAD_LINK = /https?:\/\/|\]\s?\(|\]\[|!\[/i;

/**
 * An answer's text, with each run of code and each link handed to `code` and `link`, and what is
 * between them to `plain`. Throws for a link to anything but an `https` address, and for one written
 * in a way this does not read, since it would be drawn with its brackets and its address. `question`
 * is named in what the author reads.
 */
function replaceMarks(
  text: string,
  question: string,
  draw: {
    readonly plain: (words: string) => string;
    readonly code: (words: string) => string;
    readonly link: (words: string, address: string) => string;
  },
): string {
  // What stands between two marks is drawn as it is, then the mark, then what is left at the end.
  let drawn = "";
  let from = 0;
  const plain = (words: string): string => {
    const lost = UNREAD_LINK.exec(words);
    if (lost === null) return draw.plain(words);
    throw new ArgumentError({
      message: `the answer to "${question}" has a link the build does not read, near ` +
        `"${words.slice(Math.max(0, lost.index - 20), lost.index + 40)}". Write it as ` +
        "[words](https://address) on one line, with no title and no image, and with %28 and %29 " +
        "for brackets in the address.",
    });
  };
  for (const match of text.matchAll(MARKED)) {
    const [whole, code, words, address] = match;
    drawn += plain(text.slice(from, match.index));
    from = match.index + whole.length;
    if (code !== undefined) {
      drawn += draw.code(code);
      continue;
    }
    if (words === undefined || address === undefined || !isWebAddress(address)) {
      throw new ArgumentError({
        message: `the FAQ link "${words ?? ""}" in the answer to "${question}" goes to ` +
          `"${address ?? ""}". It has to be a whole address that starts with https://`,
      });
    }
    drawn += draw.link(words, address);
  }
  return drawn + plain(text.slice(from));
}

/**
 * Whether `address` is a whole `https` address, written as one.
 */
function isWebAddress(address: string): boolean {
  return address.startsWith("https://") && URL.canParse(address);
}

/**
 * One paragraph as HTML: the text escaped, `code` in backticks drawn as code, and links as links.
 */
function paragraphHtml(text: string, question: string): string {
  const html = replaceMarks(text, question, {
    plain: escapeHtml,
    code: (words) => `<code>${escapeHtml(words)}</code>`,
    link: (words, address) =>
      `<a href="${escapeHtml(address)}">${
        escapeHtml(words).replaceAll(/`([^`]*)`/g, "<code>$1</code>")
      }</a>`,
  });
  return `<p>${html}</p>`;
}

/**
 * One answer as plain text, for the data search engines read: its paragraphs joined by a space, a
 * run of code or a link by its words alone.
 */
export function answerText(entry: FaqEntry): string {
  return replaceMarks(entry.paragraphs.join(" "), entry.question, {
    plain: (words) => words,
    code: (words) => words,
    link: (words) => words.replaceAll("`", ""),
  });
}

/**
 * The rows for the kit's section, one `kit-section` tag per question, the first open.
 */
export function renderFaqRows(entries: readonly FaqEntry[]): string {
  return entries.map((entry, index) => {
    const answer = entry.paragraphs.map((each) => paragraphHtml(each, entry.question)).join("");
    return `<kit-section id="faq-${index + 1}" title="${escapeHtml(entry.question)}"${
      index === 0 ? " open" : ""
    }>${answer}</kit-section>`;
  }).join("\n");
}

/**
 * Replaces the page's `<site-faq></site-faq>` tag with the rows, or with the first `count` rows
 * when the tag gives one. A page that asks for the tag without the entries is an error, and so is a
 * count of zero.
 */
export function expandFaq(html: string, entries: readonly FaqEntry[] | undefined): string {
  if (!HAS_TAG.test(html)) return html;
  if (entries === undefined) {
    throw new ArgumentError({ message: "a page asks for the FAQ but the build has none" });
  }
  return html.replaceAll(TAG, (_whole, count: string | undefined) => {
    if (count === undefined) return renderFaqRows(entries);
    const wanted = Number(count);
    if (wanted < 1) throw new ArgumentError({ message: "a page asks for no FAQ rows" });
    return renderFaqRows(entries.slice(0, wanted));
  });
}

/**
 * The questions a page's `<site-faq>` tags show, in the order it shows them: the whole file for a
 * bare tag, the first rows for a tag with a count. A page with no tag shows none, so a page is
 * only ever described by the questions a reader can see on it.
 */
export function shownFaqEntries(
  html: string,
  entries: readonly FaqEntry[] | undefined,
): FaqEntry[] {
  if (entries === undefined) return [];
  const shown: FaqEntry[] = [];
  for (const match of html.matchAll(TAG)) {
    const wanted = match[1] === undefined ? entries.length : Number(match[1]);
    shown.push(...entries.slice(0, wanted));
  }
  return shown;
}
