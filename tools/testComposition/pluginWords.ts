/**
 * @module
 * Every plugin's words in hand for a test, and the page's language switched for it (ADR-0401). A
 * test process has no second script, so importing this module hands in the words of every plugin
 * the app composes (`apps/desktop/plugins/words.ts`), as Storybook's preview does; `inLanguage`
 * then draws in any language, the pseudo-languages included: accented and longer (`en-XA`) and
 * mirrored right to left (`ar-XB`). Tests import it as `#plugin-words`, only from a `tests/`
 * folder, before anything they draw; it sits in this folder because its `deno.json` takes the
 * app's compiler options.
 */
import { handInPluginWords, type LanguageRoot, showPageLanguage } from "@notorious/app/page";
import type { PluginWordsPart, PluginWordsSlice } from "@notorious/app/plugin";
import { accent, argumentsOf, type MessageValues, parseMessage } from "@notorious/i18n";
import { PLUGIN_WORDS } from "../../apps/desktop/plugins/words.ts";

handInPluginWords(PLUGIN_WORDS);

export { accent };

// The composition's list, for a core test that checks every plugin's words (the core may not
// import the app's composition itself).
export { PLUGIN_WORDS };

/**
 * Every plugin's English, by id, for a test that compares a message with what was drawn.
 */
export const PLUGIN_ENGLISH: Readonly<Record<string, string>> = Object.freeze(
  Object.assign({}, ...PLUGIN_WORDS.map((slice) => slice.english)),
);

/**
 * What a run in a language saw of the page: the language and the direction it was written in.
 */
export interface ShownLanguage {
  readonly language: string;
  readonly direction: string;
}

/**
 * Runs `run` with the page showing `code`, and back in English after, whatever `run` did. `run` is
 * handed the language and direction the page was written in.
 */
export async function inLanguage<Result>(
  code: string,
  run: (shown: ShownLanguage) => Result | Promise<Result>,
): Promise<Result> {
  const root: LanguageRoot = { documentElement: { lang: "", dir: "" } };
  await showPageLanguage(code, root);
  try {
    const page = root.documentElement;
    return await run({ language: page.lang, direction: page.dir });
  } finally {
    await showPageLanguage("en", root);
  }
}

/**
 * `text` as React writes it into HTML, for a test that looks for a message in drawn markup.
 */
export function escaped(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}

/**
 * Text people type that a message must carry as text, whatever language is shown.
 */
export const HOSTILE_TEXT: readonly string[] = Object.freeze([
  "<script>alert(1)</script>",
  "{count, plural, other {#}}",
  "RÐµsearch",
  "__proto__",
  "constructor",
  "a".repeat(5_000),
]);

/**
 * What one message's check saw that it should not have, or nothing.
 */
function messageProblems(
  part: PluginWordsPart & { translate(id: string, values?: MessageValues): string },
  id: string,
  english: string,
  shown: readonly [string, string],
): string[] {
  const read = parseMessage(english);
  if (!read.ok) return [`${id} does not read: ${read.reason}`];
  const names = [...argumentsOf(read.message).keys()];
  if (names.length > 0) return [];
  const [accented, mirrored] = shown;
  const problems: string[] = [];
  if (part.translate(id) !== english) problems.push(`${id} is not its English`);
  if (accented !== accent(english)) problems.push(`${id} is not accented: ${accented}`);
  if (mirrored !== accent(english)) problems.push(`${id} is not accented when mirrored`);
  return problems;
}

/**
 * Checks every message of a plugin's slice through its words part (ADR-0401): a message with no
 * arguments reads as its English, accented in the accented language and in the mirrored one, where
 * the page is written right to left; a message with arguments, each given every hostile text and a
 * huge or broken number, answers text (empty where a select's other case is) and never throws,
 * carrying a text argument as written.
 * Answers every problem found, none when the words hold.
 */
export async function pluginWordsProblems(
  part: PluginWordsPart & { translate(id: string, values?: MessageValues): string },
  slice: PluginWordsSlice,
): Promise<string[]> {
  const problems: string[] = [];
  if (part.plugin !== slice.plugin) problems.push(`the part says ${part.plugin}'s words`);
  const ids = Object.keys(slice.english);
  const accented = await inLanguage("en-XA", () => ids.map((id) => part.translate(id)));
  const mirrored = await inLanguage("ar-XB", (page) => {
    if (page.direction !== "rtl") problems.push("the mirrored language is not right to left");
    return ids.map((id) => part.translate(id));
  });
  for (const [index, id] of ids.entries()) {
    const english = slice.english[id] ?? "";
    problems.push(
      ...messageProblems(part, id, english, [accented[index] ?? "", mirrored[index] ?? ""]),
    );
    problems.push(...await hostileProblems(part, id, english));
  }
  return problems;
}

/**
 * The problems of a message with arguments given hostile values in each language: none for a
 * message with no arguments.
 */
async function hostileProblems(
  part: { translate(id: string, values?: MessageValues): string },
  id: string,
  english: string,
): Promise<string[]> {
  const read = parseMessage(english);
  if (!read.ok) return [];
  const kinds = [...argumentsOf(read.message)];
  if (kinds.length === 0) return [];
  const problems: string[] = [];
  for (const code of ["en", "en-XA", "ar-XB"]) {
    await inLanguage(code, () => {
      for (const text of [...HOSTILE_TEXT, Number.MAX_SAFE_INTEGER, Number.NaN, -1]) {
        const values = Object.fromEntries(kinds.map(([name]) => [name, text]));
        const said = part.translate(id, values);
        // A select may answer nothing for a key it does not know (an emoji's name), never a crash.
        if (typeof said !== "string") problems.push(`${id} answered no text`);
        const plain = kinds.find(([, kind]) => kind === "text");
        if (
          typeof text === "string" && plain !== undefined && english.includes(`{${plain[0]}}`) &&
          !said.includes(text)
        ) {
          problems.push(`${id} in ${code} lost its ${plain[0]}`);
        }
      }
    });
  }
  return problems;
}

/**
 * Where drawn markup `html` still says one of `ids` (plugins' messages with no arguments) in English,
 * or lacks it accented: none when every one is drawn in the accented language.
 */
export function englishLeft(html: string, ids: readonly string[]): string[] {
  return ids.flatMap((id) => {
    const english = PLUGIN_ENGLISH[id];
    if (english === undefined) return [`${id} is no plugin's word`];
    const problems: string[] = [];
    if (!html.includes(escaped(accent(english)))) problems.push(`${id} is not drawn accented`);
    if (html.includes(`>${escaped(english)}<`)) problems.push(`${id} is still English`);
    if (html.includes(`"${escaped(english)}"`)) {
      problems.push(`${id} is still English as an attribute`);
    }
    return problems;
  });
}
