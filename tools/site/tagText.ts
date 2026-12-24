/**
 * @module
 * What an author wrote in a page's tag, read as a browser would read it. The build draws its own
 * tags (`<kit-...>`, `<site-stage>`, `<site-picture>`) from their attributes and their text, and
 * everything it draws is escaped as it is written, so the text has to be read first. Without that,
 * the `&amp;&amp;` of a command is escaped a second time and the page shows and copies `&amp;&amp;`
 * where the shell needs `&&`. Every tag is read here, so no page can meet that again.
 */
import { decodeEntities } from "@notorious/protocol/linkPreview";
import { ArgumentError } from "@notorious/validation/errors";

const REFERENCE = /&(?:#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi;
const ATTRIBUTE = /([a-z][a-z0-9-]*)(?:="([^"]*)")?/g;

/**
 * The plain text that `markup` stands for, each character reference read once; `&nbsp;` is a plain
 * space. A reference nobody can read is an error, because it would reach the page as its own
 * letters. So is a brace written as one: the build fills `{{name}}` after the tags are drawn, and
 * the brace would no longer be told apart from a placeholder's.
 */
export function readText(markup: string): string {
  return markup.replaceAll(REFERENCE, (reference) => {
    const character = decodeEntities(reference);
    if (character === "" || character === reference || character === "{" || character === "}") {
      throw new ArgumentError({
        message: `a tag cannot hold "${reference}"; write the character itself`,
      });
    }
    return character;
  });
}

/**
 * The attributes of a tag as plain text: a name with no value reads as an empty text, and a name
 * set twice is an error.
 */
export function readAttributes(markup: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of markup.matchAll(ATTRIBUTE)) {
    const name = match[1] ?? "";
    if (found.has(name)) throw new ArgumentError({ message: `attribute "${name}" is set twice` });
    found.set(name, readText(match[2] ?? ""));
  }
  return found;
}
