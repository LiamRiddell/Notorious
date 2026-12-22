/**
 * @module
 * The notice a window shows in place of a page that will not load (ADR-0664). It is one
 * self-contained `data:` page that needs nothing from the app's page or its server, so it can
 * show even when both have failed: a title, a few plain lines, and Try again, a link to the
 * window's own page address, which loads the page afresh. Every word is escaped, the page's
 * content security policy allows no script, no image and no connection, and it follows the
 * system's light or dark setting.
 *
 * ```mermaid
 * flowchart LR
 *   WORDS["WindowNotice: title, lines, retry label"] --> PAGE["noticePage: escaped HTML"]
 *   ADDRESS["the window's own page address, or none"] --> CHECK{"an address on 127.0.0.1?"}
 *   CHECK -->|yes| LINK["Try again link"]
 *   CHECK -->|no| NONE["no link: the lines say what to do"]
 *   LINK --> PAGE
 *   NONE --> PAGE
 * ```
 */

/**
 * The words of a notice, written by the app: a heading, its lines and the label of Try again.
 */
export interface WindowNotice {
  readonly title: string;
  readonly lines: readonly string[];
  readonly retry: string;
}

/**
 * The most lines a notice shows.
 */
export const MAX_NOTICE_LINES = 6;

/**
 * The longest title, line or label a notice shows, in characters.
 */
export const MAX_NOTICE_LINE = 400;

/**
 * Escapes text for HTML text and attribute values.
 */
export function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (character) =>
      character === "&"
        ? "&amp;"
        : character === "<"
        ? "&lt;"
        : character === ">"
        ? "&gt;"
        : character === '"'
        ? "&quot;"
        : "&#39;",
  );
}

/**
 * Text cleaned of control and direction characters and cut to `limit` characters.
 */
function cleanedText(text: unknown, limit: number): string {
  return String(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").slice(0, limit);
}

/**
 * The address a Try again link may go to: this machine's own page server, a random path, and
 * nothing else; anything else answers null and the notice has no link.
 */
export function retryAddress(address: string | null): string | null {
  if (address === null) return null;
  return /^http:\/\/127\.0\.0\.1:\d{1,5}\/[0-9a-f]{32}$/.test(address) ? address : null;
}

/**
 * The CSS of the notice: kit-like ground and text colors in both themes, a visible focus ring.
 */
const NOTICE_STYLE = `
:root{color-scheme:light dark;--ground:#ffffff;--text:#1a1a1a;--quiet:#555555;--accent:#1a1a1a;--on-accent:#ffffff}
@media (prefers-color-scheme:dark){:root{--ground:#1b1b1b;--text:#f2f2f2;--quiet:#b5b5b5;--accent:#f2f2f2;--on-accent:#1b1b1b}}
html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;background:var(--ground);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:30rem;padding:2rem}
h1{font-size:1.5rem;font-weight:600;margin:0 0 1rem}
p{margin:0 0 .75rem;color:var(--quiet)}
p:first-of-type{color:var(--text)}
a{display:inline-block;margin-top:1rem;padding:.6rem 1.2rem;border-radius:.5rem;background:var(--accent);color:var(--on-accent);font-weight:600;text-decoration:none}
a:hover{opacity:.9}
a:active{opacity:.8}
a:focus-visible{outline:2px solid var(--text);outline-offset:3px}
`;

/**
 * The notice as one HTML page. `address` is the window's own page address, where Try again goes;
 * an address that is not this machine's page server is dropped, with its link.
 */
export function noticePage(notice: WindowNotice, address: string | null): string {
  const title = escapeHtml(cleanedText(notice.title, MAX_NOTICE_LINE));
  const lines = notice.lines.slice(0, MAX_NOTICE_LINES).map((line) =>
    `<p>${escapeHtml(cleanedText(line, MAX_NOTICE_LINE))}</p>`
  );
  const target = retryAddress(address);
  const link = target === null
    ? ""
    : `<a href="${escapeHtml(target)}" autofocus>${
      escapeHtml(cleanedText(notice.retry, MAX_NOTICE_LINE))
    }</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` +
    `<title>${title}</title><style>${NOTICE_STYLE}</style></head>` +
    `<body><main role="alert"><h1>${title}</h1>${lines.join("")}${link}</main></body></html>`;
}
