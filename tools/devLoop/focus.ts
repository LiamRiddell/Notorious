/**
 * @module
 * Keeps a run on the owner's request (owner feedback 12). The agent is told to stay on the request,
 * but a prompt is a plea, so the loop also checks the result against the request itself:
 *
 * - an edit to a test file the request has nothing to do with is found, so the loop can put it
 *   back and say so;
 * - the agent's closing words are kept only when they share a word with the request, and any
 *   sentence in them that claims a check passed, failed or was skipped is dropped, because the loop
 *   ran the checks and reports their real result itself;
 * - the final note is built from those parts, never from the agent's words alone.
 *
 * Everything here is pure and works on text, so it is tested without a browser or an agent.
 */
import { FEEDBACK_LIMITS, type FeedbackView } from "../devFeedback/schema.ts";

/**
 * Words too common to show that two texts are about the same thing.
 */
const COMMON_WORDS: ReadonlySet<string> = new Set([
  "about",
  "after",
  "also",
  "because",
  "before",
  "button",
  "change",
  "changed",
  "does",
  "done",
  "each",
  "file",
  "files",
  "from",
  "have",
  "here",
  "into",
  "just",
  "make",
  "more",
  "need",
  "only",
  "please",
  "should",
  "so",
  "some",
  "than",
  "that",
  "the",
  "then",
  "there",
  "these",
  "they",
  "this",
  "very",
  "want",
  "when",
  "where",
  "which",
  "will",
  "with",
  "would",
  "your",
]);

/**
 * The words of a text that say what it is about: lowercase, split on anything that is not a letter
 * or digit and on camelCase joints, at least four characters, and not a common word.
 */
export function significantWords(text: string): Set<string> {
  const spaced = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  const words = spaced.split(/[^\p{L}\p{N}]+/u).filter((word) =>
    word.length >= 4 && !COMMON_WORDS.has(word)
  );
  return new Set(words);
}

/**
 * Everything the owner said about one thread: the comment, their replies, and what the picked
 * element is called and says.
 */
export function requestText(view: FeedbackView): string {
  const replies = view.history.filter((entry) => entry.kind === "replied" && entry.by === "owner");
  const element = view.capture?.element;
  const component = view.capture?.component;
  return [
    view.text,
    ...replies.map((entry) => entry.text),
    element?.name ?? "",
    element?.snippet ?? "",
    component?.name ?? "",
  ].join(" ");
}

const TEST_FILE = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

/**
 * True when a path is a test file.
 */
export function isTestFile(path: string): boolean {
  return TEST_FILE.test(path.replaceAll("\\", "/"));
}

/**
 * The folder a path belongs to: `packages/app` for a file in that package, else its first folder.
 */
function packageOf(path: string): string {
  const parts = path.replaceAll("\\", "/").split("/");
  return parts[0] === "packages" || parts[0] === "apps"
    ? parts.slice(0, 2).join("/")
    : parts[0] ?? "";
}

/**
 * The test files among `edited` that the request has nothing to do with: it does not ask about
 * tests, no word of the file's path appears in it, and no other file of its package was edited for
 * the request (a test beside the code that changed is the test of that change). These are the
 * edits the owner never asked for, such as tidying a lint finding in another package's test.
 */
export function unrelatedTestEdits(request: string, edited: readonly string[]): string[] {
  const asked = significantWords(request);
  if (asked.has("test") || asked.has("tests") || asked.has("spec") || asked.has("testing")) {
    return [];
  }
  const changed = new Set(edited.filter((path) => !isTestFile(path)).map(packageOf));
  return edited.filter((path) => {
    if (!isTestFile(path) || changed.has(packageOf(path))) return false;
    return ![...significantWords(path.replaceAll("/", " "))].some((word) => asked.has(word));
  });
}

/**
 * True when the agent's words share a significant word with the request, so they can be about it.
 */
export function answerStaysOnRequest(request: string, answer: string): boolean {
  const asked = significantWords(request);
  // A short comment ("too small") has no words to compare, so no answer is judged against it.
  if (asked.size < 3) return true;
  return [...significantWords(answer)].some((word) => asked.has(word));
}

const CHECK_WORDS =
  /\b(lint(ing|er)?|format(ting|ted)?|fmt|type[- ]?check(s|ing)?|checks?|tests?|ci)\b/i;
const CHECK_CLAIM =
  /\b(pass(ed|es|ing)?|fail(ed|s|ing)?|clean|green|ran|run|re-?run|not run|haven'?t|hasn'?t|didn'?t|did not|have not|skipped|verified|succeed(ed)?)\b/i;

/**
 * The agent's words without the sentences that report on checks. The loop ran format, lint and the
 * type check itself and states their result, so a claim from the agent (that they passed, or that
 * it did not run them) can only contradict the real one.
 */
export function withoutCheckClaims(answer: string): string {
  const sentences = answer.replaceAll("’", "'").split(/(?<=[.!?;])\s+|\n+/).map((sentence) =>
    sentence.trim()
  );
  return sentences
    .filter((sentence) =>
      sentence !== "" && !(CHECK_WORDS.test(sentence) && CHECK_CLAIM.test(sentence))
    )
    .join(" ");
}

/**
 * What the final note is built from.
 */
export interface NoteParts {
  /**
   * The owner's words about the thread, from `requestText`.
   */
  readonly request: string;
  /**
   * The agent's closing words.
   */
  readonly answer: string;
  /**
   * The files the run changed and kept.
   */
  readonly files: readonly string[];
  /**
   * The loop's own line about the checks it ran, or empty when it ran none.
   */
  readonly checks: string;
  /**
   * Edits the loop put back because the request did not need them.
   */
  readonly putBack: readonly string[];
}

/**
 * The note that goes with a fixed thread. The agent's words are used only when they are about the
 * request and say nothing about checks; otherwise the note says what changed and what the loop
 * measured, and that the agent's summary was left out. The files and the checks come from the loop.
 */
export function groundedNote(parts: NoteParts): string {
  const claimless = withoutCheckClaims(parts.answer);
  const stays = claimless !== "" && answerStaysOnRequest(parts.request, claimless);
  // No words, or only claims about checks, is "Done."; words about something else are left out.
  const opening = claimless === ""
    ? "Done."
    : stays
    ? claimless.slice(0, 1_200)
    : "I left out my own summary because it did not match your request. Here is what changed.";
  const lines = [opening];
  const names = parts.files.slice(0, 6).join(", ");
  const more = parts.files.length > 6 ? ` and ${parts.files.length - 6} more` : "";
  lines.push(parts.files.length === 0 ? "No files changed." : `Files touched: ${names}${more}.`);
  if (parts.putBack.length > 0) {
    lines.push(
      `Put back, because your request did not need them: ${parts.putBack.slice(0, 4).join(", ")}.`,
    );
  }
  if (parts.checks !== "") lines.push(`${parts.checks}.`);
  return lines.join("\n").slice(0, FEEDBACK_LIMITS.note);
}
