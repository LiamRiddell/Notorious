/**
 * @module
 * What each step of the agent says, in plain words (agent chat step 9, docs/features/agent-chat.md
 * sections 5.11 and 9.6). A step is one call to a registered tool; its phrase is a pair, present
 * while it runs ("Moving 3 stickies") and past once it is done ("Moved 3 stickies"), chosen by the
 * tool's name from a table, with the counts and kinds the run told and the board drew. A tool the
 * table does not know says the tool's own title; a refused or failed step says its one sentence, or
 * the catalog's when it gave none. Every word is from the plugin's catalog; a name from a vault is
 * passed as an argument and drawn as text, never read as markup, and a tool name that is a
 * prototype word finds nothing in a table that is a map.
 *
 * ```mermaid
 * flowchart TD
 *   STEP["StepLine: state, name, about"] --> STATE{"State"}
 *   STATE -->|"refused, failed"| SENTENCE["Its sentence, or the catalog's"]
 *   STATE -->|"running, done, closed"| TOOL{"Which tool?"}
 *   TOOL -->|"in the table"| PAIR["Present or past, with subject and label"]
 *   TOOL -->|"call_tool, not told"| GENERIC["Working, Finished a step"]
 *   TOOL -->|"another tool"| TITLE["The tool's own title"]
 * ```
 */
import type { AiAgentTranslate } from "./aiAgentWords.ts";
import { kindsText } from "./chatContextWords.ts";
import type { StepAbout, StepLine } from "./chatSession.ts";

/**
 * The one longest a sentence is drawn, in characters; the core cuts its own at 400.
 */
export const MAX_SENTENCE = 200;

/**
 * The longest a quoted name is drawn, in characters.
 */
export const MAX_QUOTED = 40;

/**
 * A phrase's family: the word ids `agentChat.step.<family>.working` and `.done` hold its pair.
 */
type Family =
  | "read"
  | "find"
  | "vaultSearch"
  | "add"
  | "move"
  | "reparent"
  | "style"
  | "remove"
  | "rename"
  | "write"
  | "frame"
  | "connect"
  | "arrange"
  | "access";

/**
 * The family of each registered tool the table knows, by the tool's name. A map, so a name such as
 * `constructor` finds nothing.
 */
const FAMILIES: ReadonlyMap<string, Family> = new Map<string, Family>([
  ["board_block_read", "read"],
  ["board_find", "find"],
  ["vault_search", "vaultSearch"],
  ["board_block_add", "add"],
  ["board_block_move", "move"],
  ["board_block_reparent", "reparent"],
  ["board_block_style", "style"],
  ["board_block_remove", "remove"],
  ["board_block_rename", "rename"],
  ["board_text_insert", "write"],
  ["board_frame_wrap", "frame"],
  ["board_connector_add", "connect"],
  ["board_block_arrange", "arrange"],
  ["access_request", "access"],
]);

/**
 * The families whose phrase holds a quoted name or query as its own words, so it is not shown again
 * beside the phrase.
 */
const QUOTES_LABEL: ReadonlySet<Family> = new Set<Family>(["find", "vaultSearch"]);

/**
 * How a row reads: the words, a muted detail beside them, and which of the three looks it takes.
 */
export interface StepWords {
  readonly text: string;
  readonly detail: string;
  readonly look: "working" | "done" | "warning";
}

/**
 * `text` as one line cut to `limit` characters, never between the two halves of one character.
 */
export function cut(text: string, limit: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= limit) return line;
  const last = line.charCodeAt(limit - 1);
  return line.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
}

/**
 * The blocks a step names, in words: "3 stickies" when the board drew every one, "5 blocks" when it
 * drew none or only some, and "1 sticky" for the one kind a call adds.
 */
export function subjectOf(about: StepAbout, translate: AiAgentTranslate): string {
  const total = Math.max(about.total, about.ids.length);
  const drawn = about.kinds.reduce((sum, [, count]) => sum + count, 0);
  if (about.kinds.length > 0 && drawn === total) return kindsText(about.kinds, translate);
  if (total === 0 && about.kind !== "") return kindsText([[about.kind, 1]], translate);
  return translate("agentChat.chip.blocks", { count: Math.max(total, 1) });
}

/**
 * The word ids of each phrase, written out in full as `[working, done]` so the plugin's own source
 * says every word it owns (the words test reads the source for each id), never built from a family
 * and a tense at run time.
 */
const PHRASE_IDS = {
  lookup: ["agentChat.step.lookup.working", "agentChat.step.lookup.done"],
  read: ["agentChat.step.read.working", "agentChat.step.read.done"],
  find: ["agentChat.step.find.working", "agentChat.step.find.done"],
  findPlain: ["agentChat.step.findPlain.working", "agentChat.step.findPlain.done"],
  vaultSearch: ["agentChat.step.vaultSearch.working", "agentChat.step.vaultSearch.done"],
  vaultSearchPlain: [
    "agentChat.step.vaultSearchPlain.working",
    "agentChat.step.vaultSearchPlain.done",
  ],
  add: ["agentChat.step.add.working", "agentChat.step.add.done"],
  move: ["agentChat.step.move.working", "agentChat.step.move.done"],
  reparent: ["agentChat.step.reparent.working", "agentChat.step.reparent.done"],
  style: ["agentChat.step.style.working", "agentChat.step.style.done"],
  remove: ["agentChat.step.remove.working", "agentChat.step.remove.done"],
  rename: ["agentChat.step.rename.working", "agentChat.step.rename.done"],
  write: ["agentChat.step.write.working", "agentChat.step.write.done"],
  frame: ["agentChat.step.frame.working", "agentChat.step.frame.done"],
  connect: ["agentChat.step.connect.working", "agentChat.step.connect.done"],
  connectNamed: ["agentChat.step.connectNamed.working", "agentChat.step.connectNamed.done"],
  arrange: ["agentChat.step.arrange.working", "agentChat.step.arrange.done"],
  access: ["agentChat.step.access.working", "agentChat.step.access.done"],
} as const;

/**
 * The word id of a phrase in the tense asked for.
 */
function phraseId<Name extends keyof typeof PHRASE_IDS>(
  name: Name,
  done: boolean,
): (typeof PHRASE_IDS)[Name][number] {
  return PHRASE_IDS[name][done ? 1 : 0];
}

/**
 * The family's phrase for `working` or done, with its arguments.
 */
function pair(
  family: Family,
  about: StepAbout,
  done: boolean,
  translate: AiAgentTranslate,
): string {
  const label = cut(about.label, MAX_QUOTED);
  const quoted = label === "" ? "" : `“${label}”`;
  if (family === "find" && label === "") return translate(phraseId("findPlain", done));
  if (family === "vaultSearch" && label === "") {
    return translate(phraseId("vaultSearchPlain", done));
  }
  const from = cut(about.names[0] ?? "", MAX_QUOTED);
  const to = cut(about.names[1] ?? "", MAX_QUOTED);
  if (family === "connect" && from !== "" && to !== "") {
    return translate(phraseId("connectNamed", done), { from, to });
  }
  return translate(phraseId(family, done), {
    subject: subjectOf(about, translate),
    label: quoted,
  });
}

/**
 * The words of one step for a row: its phrase, the muted detail beside it and its look.
 */
export function stepWords(step: StepLine, translate: AiAgentTranslate): StepWords {
  // A refused or failed step says its own sentence; the others say the phrase of their tool.
  if (step.state === "refused" || step.state === "failed") {
    const own = cut(step.sentence ?? "", MAX_SENTENCE);
    const fallback = translate(
      step.state === "refused" ? "agentChat.step.refused" : "agentChat.step.failed",
    );
    return { text: own === "" ? fallback : own, detail: "", look: "warning" };
  }
  const done = step.state === "done";
  const about = step.about;
  if (step.name === "describe_tool") {
    return {
      text: translate(phraseId("lookup", done)),
      detail: "",
      look: lookOf(step),
    };
  }
  const family = about === undefined ? undefined : FAMILIES.get(about.tool);
  let text: string;
  let detail = "";
  if (about === undefined) {
    text = done
      ? translate("agentChat.step.generic.done")
      : translate("agentChat.step.generic.working");
  } else if (family === undefined) {
    text = cut(about.title, 80) === ""
      ? translate("agentChat.step.generic.working")
      : cut(about.title, 80);
  } else {
    text = pair(family, about, done, translate);
    if (!QUOTES_LABEL.has(family)) detail = cut(about.label, MAX_QUOTED);
  }
  if (step.state === "closed") text = translate("agentChat.step.unfinished", { phrase: text });
  return { text, detail, look: lookOf(step) };
}

/**
 * Which of the three looks a step has: a running step works, a closed one is done as far as it
 * got, a refused or failed one warns.
 */
function lookOf(step: StepLine): StepWords["look"] {
  if (step.state === "running") return "working";
  return step.state === "closed" ? "warning" : "done";
}

/**
 * Whether a step can be shown on the board: it has the blocks it named and a board to show them on,
 * and it did not end refused or failed.
 */
export function canShow(step: StepLine): boolean {
  return step.about !== undefined && step.about.ids.length > 0 && typeof step.board === "string" &&
    step.state !== "refused" && step.state !== "failed";
}
