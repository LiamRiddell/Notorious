/**
 * @module
 * What a sticky prints for its author (#206, ADR-0185): a person's name as they wrote it, an
 * agent's as `Agent: <name>`, and `Unknown` for a sticky with no author (one written before
 * authors, or whose stored author is malformed). The name is cleaned of the characters that hide
 * or reorder text (zero-width characters, direction overrides, controls) and cut at 60 units with
 * an ellipsis, so a hostile or very long name draws as a short line of plain text on the page, on
 * the canvas and in an exported image alike. Exports other than the image write the full name.
 *
 * ```mermaid
 * flowchart LR
 *   AUTHOR["author: person or agent, name"] --> CLEAN["Hidden characters dropped"]
 *   CLEAN --> CUT["Cut at 60 with an ellipsis"]
 *   CUT --> LABEL["Ana, or Agent: Scout"]
 *   NONE["No author"] --> UNKNOWN["Unknown"]
 * ```
 */
import { type BlockAuthor, withoutHiddenCharacters } from "@notorious/protocol";

/**
 * What a sticky with no author prints.
 */
export const UNKNOWN_AUTHOR = "Unknown";

/**
 * The most UTF-16 units of a name a label keeps before its ellipsis.
 */
export const MAX_AUTHOR_LABEL = 60;

/**
 * The words in front of an agent's name.
 */
export const AGENT_AUTHOR_PREFIX = "Agent: ";

/**
 * The words a label puts round a name, in the language shown: what a sticky with no author says,
 * and an agent's name with the words in front of it. The page hands the catalog's (#1891); the
 * English ones stand in where nothing does (a test, an export).
 */
export interface AuthorWords {
  readonly unknown: string;
  agent(name: string): string;
}

/**
 * The English author words.
 */
export const ENGLISH_AUTHOR_WORDS: AuthorWords = Object.freeze({
  unknown: UNKNOWN_AUTHOR,
  agent: (name: string) => `${AGENT_AUTHOR_PREFIX}${name}`,
});

/**
 * The name a label prints for `author`, cleaned and cut; empty when the name is nothing but
 * hidden characters.
 */
function nameOf(author: BlockAuthor): string {
  const whole = withoutHiddenCharacters(author.name, Number.MAX_SAFE_INTEGER);
  if (whole.length <= MAX_AUTHOR_LABEL) return whole;
  return `${withoutHiddenCharacters(whole, MAX_AUTHOR_LABEL - 1)}…`;
}

/**
 * The label for a sticky's author: the person's name, `Agent: <name>` for an agent, and
 * `Unknown` for none or for a name that cleans to nothing, in `words` (English unless given).
 */
export function authorLabel(
  author: BlockAuthor | null | undefined,
  words: AuthorWords = ENGLISH_AUTHOR_WORDS,
): string {
  if (author === null || author === undefined) return words.unknown;
  const name = nameOf(author);
  if (name === "") return words.unknown;
  return author.kind === "agent" ? words.agent(name) : name;
}

/**
 * The name an export writes for a sticky's author: the whole cleaned name, `Agent: <name>` for
 * an agent, and empty when the sticky has no author (a table cell says nothing rather than
 * Unknown).
 */
export function authorExportName(author: BlockAuthor | null | undefined): string {
  if (author === null || author === undefined) return "";
  const name = withoutHiddenCharacters(author.name, Number.MAX_SAFE_INTEGER);
  if (name === "") return "";
  return author.kind === "agent" ? `${AGENT_AUTHOR_PREFIX}${name}` : name;
}
