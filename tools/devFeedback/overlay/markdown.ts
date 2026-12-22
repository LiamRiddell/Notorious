/// <reference lib="dom" />
/**
 * @module
 * A small, safe Markdown for the agent's words: paragraphs, headings, bullet and numbered lists and
 * fenced code blocks, read into plain blocks. The views draw each block as text in an element they
 * name, so nothing the agent (or a page it read) wrote can become markup, a link or a script. Links
 * are shown as their words; images are not drawn.
 */
/**
 * The most characters one rendering reads, so a very long answer cannot stall the page.
 */
export const MARKDOWN_LIMIT = 8_000;

/**
 * One block of the text, before it is drawn.
 */
export type Block =
  | { readonly type: "paragraph"; readonly text: string }
  | { readonly type: "heading"; readonly text: string }
  | { readonly type: "code"; readonly text: string; readonly language: string }
  | { readonly type: "list"; readonly ordered: boolean; readonly items: readonly string[] };

const FENCE = /^ {0,3}```\s*([A-Za-z0-9_+-]{0,20})\s*$/;
const BULLET = /^ {0,3}[-*+]\s+(.*)$/;
const NUMBERED = /^ {0,3}\d{1,3}[.)]\s+(.*)$/;
const HEADING = /^ {0,3}#{1,6}\s+(.*)$/;

/**
 * Splits text into blocks. An unclosed code fence runs to the end of the text.
 */
export function parseBlocks(source: string): Block[] {
  // One pass over the lines: a fence opens a code block that runs to its closing fence, list lines
  // gather into one list, a blank line ends a paragraph, and any other line joins the paragraph.
  const lines = source.slice(0, MARKDOWN_LIMIT).replaceAll("\r\n", "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const fence = FENCE.exec(line);
    if (fence !== null) {
      flush();
      const code: string[] = [];
      for (index++; index < lines.length && !FENCE.test(lines[index] ?? ""); index++) {
        code.push(lines[index] ?? "");
      }
      blocks.push({ type: "code", text: code.join("\n"), language: fence[1] ?? "" });
      continue;
    }
    const bullet = BULLET.exec(line) ?? NUMBERED.exec(line);
    if (bullet !== null) {
      flush();
      const ordered = !BULLET.test(line);
      const items = [bullet[1] ?? ""];
      while (index + 1 < lines.length) {
        const next = (ordered ? NUMBERED : BULLET).exec(lines[index + 1] ?? "");
        if (next === null) break;
        items.push(next[1] ?? "");
        index++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      flush();
      blocks.push({ type: "heading", text: heading[1] ?? "" });
    } else if (line.trim() === "") {
      flush();
    } else {
      paragraph.push(line.trim());
    }
  }
  flush();
  return blocks;
}
