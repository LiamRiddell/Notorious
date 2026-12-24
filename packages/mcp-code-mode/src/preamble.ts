/**
 * @module
 * The preamble: the one part of the API every Code Mode session always loads (ADR-0413). It
 * says what the API is, how to find a command and how to run a script, and names the namespaces
 * with their counts. It holds nothing about the key, the session, the time or the vault, so the
 * same commands always give the same bytes and a provider's prompt cache keeps it.
 */
import { DEFAULT_LIMITS } from "./runTypes.ts";

/**
 * The preamble's opening: how a script reaches Notorious.
 */
const OPENING_START = "Notorious is a whiteboard. You work on it by running TypeScript with " +
  "notorious_run. The script gets one global, notorious, and every call on it runs a registered " +
  "command under your key's scope:\n\n" +
  "  const boards = await notorious.boards();          // [{ id, name }]\n" +
  "  const board = notorious.board(boards[0].id);\n" +
  '  const { created } = await board.block.add({ block: { id: "s1", kind: "sticky", ' +
  "x: 0, y: 0, w: 200, h: 200 } });\n" +
  "  console.log(created);                             // console.log and the return value come back\n\n" +
  "To find blocks and lay them out, use board.query and board.layout:\n\n" +
  '  const stickies = await board.query({ kind: "sticky", text: "todo" });   // typed handles\n';

/**
 * The layout line of the opening: grid and tree are named only while their command is offered.
 */
const LAYOUT_WITH_ENGINES =
  "  await board.layout.grid(stickies, { columns: 3 });                      // or .stack, .tree\n\n";

/**
 * The layout line while board.block.layout is held back: stack only.
 */
const LAYOUT_STACK_ONLY =
  '  await board.layout.stack(stickies, { direction: "row" });               // one after another\n\n';

/**
 * How much one run hands back, so a script takes what it needs and never logs a whole board to find
 * the end missing.
 */
const HANDS_BACK = "One run hands back at most " +
  `${DEFAULT_LIMITS.outputCharacters} characters of output and as many of its return value, and ` +
  "says when it left some out. ";

/**
 * Where whole files come from, named only while the command is offered.
 */
const WHOLE_EXPORT = "For a board's whole Markdown, CSV or JSON Canvas files, call the " +
  "board_export_files tool beside notorious_run. ";

/**
 * The rest of the opening, after the layout line, up to what a run hands back.
 */
const OPENING_MIDDLE =
  "Types are checked before the run (not in a session run): a mistake is refused with its line and " +
  "nothing runs, and a call with wrong input is refused when it runs. A " +
  "refusal throws a NotoriousError with a code (not_allowed, locked, missing, invalid) and says " +
  "what would help. All edits of one run are one change and " +
  "one undo step on one board, or nothing if the script fails. Pass preview: true to see the " +
  "change without applying it. Pass session: true to keep the script's top-level variables, " +
  "functions and classes for your next run here (a failed run ends the session). Pass recipe: an id " +
  "from vault_recipe_list in place of script to run a saved script, under your own scope. A script " +
  "cannot change the vault itself (make, rename, move or delete a board or project, save a recipe, " +
  "store a picture): the vault_ tools beside notorious_run do that. ";

/**
 * The end of the opening.
 */
const OPENING_END = "The script runs in a small " +
  "sandbox: no import, fetch, timer or file, and a trimmed standard library (Object.hasOwn is " +
  "there; Object.groupBy, Object.getOwnPropertyDescriptors and toLocaleString are not).\n\n";

/**
 * One line of the finding block: a call and what it does, the words lined up under the first line's.
 */
function finding(call: string, words: string): string {
  const widest = '  notorious_api_search({ query: "move blocks into a frame" })'.length + 2;
  return `${`  ${call}`.padEnd(widest)}${words}\n`;
}

/**
 * How to find a command before writing the script. `namespace` and `command` are ones the catalog
 * has, shown as the examples of a namespace search and of describing, so an example never names a
 * command a held feature or a read only key keeps out; null (an empty catalog) leaves that line out.
 */
function findingOf(namespace: string | null, command: string | null): string {
  const search = finding(
    'notorious_api_search({ query: "move blocks into a frame" })',
    "ranked commands, one line each",
  );
  const one = namespace === null
    ? ""
    : finding(`notorious_api_search({ query: "${namespace}.*" })`, "one namespace");
  const describe = command === null
    ? ""
    : finding(`notorious_api_describe({ names: ["${command}"] })`, "declarations and an example");
  return `Find what you need before you write the script:\n${search}${one}${describe}\n`;
}

/**
 * The namespace the preamble shows as its example: a board one when the catalog has any, so the
 * example is a place an agent works in, else the first.
 */
function exampleNamespace(
  namespaces: readonly { readonly namespace: string }[],
): string | null {
  const board = namespaces.find(({ namespace }) => namespace.startsWith("board."));
  return (board ?? namespaces[0])?.namespace ?? null;
}

/**
 * The preamble for a catalog of `size` commands in `namespaces`, given in the catalog's fixed
 * order.
 */
export function preambleOf(
  size: number,
  namespaces: readonly { readonly namespace: string; readonly count: number }[],
  layoutEngines = true,
  describeExample: string | null = "board.frame.wrap",
  exportsFiles = false,
): string {
  const opening = OPENING_START + (layoutEngines ? LAYOUT_WITH_ENGINES : LAYOUT_STACK_ONLY) +
    OPENING_MIDDLE + HANDS_BACK + (exportsFiles ? WHOLE_EXPORT : "") + OPENING_END;
  const listed = namespaces.map(({ namespace, count }) => `${namespace} (${count})`).join(", ");
  return `${opening}The API has ${size} commands. ${
    findingOf(exampleNamespace(namespaces), describeExample)
  }Namespaces: ${listed}.\n`;
}
