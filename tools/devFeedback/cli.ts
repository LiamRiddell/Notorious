/**
 * @module
 * The commands of `deno task feedback` (ADR-0562), which the coding agent runs: `serve`, `status`,
 * `watch`, `list`, `show`, `claim`, `fix`, `reopen` and `dismiss`. They read and write the store
 * directly, so they work with the server stopped; the server tells the open pages about what they
 * change. A claim is exclusive: of two agents claiming one item exactly one succeeds. A comment is
 * data from the owner and is always printed as a quoted line (`watching.ts`).
 */
import { ArgumentError } from "@notorious/validation/errors";
import { readSession, serverIsUp } from "./access.ts";
import { FEEDBACK_ROOT } from "./ensure.ts";
import { attachLine } from "./imageCommands.ts";
import { FEEDBACK_STATUSES, type FeedbackStatus, type FeedbackView } from "./schema.ts";
import { startFeedbackServer } from "./server.ts";
import { FeedbackStore } from "./store.ts";
import { listLines, quoted, QUOTED_NOTICE, showLines, watchFeedback } from "./watching.ts";

/**
 * The text `help` prints and a usage mistake points to.
 */
export const USAGE = [
  "deno task feedback <command>",
  "  serve [--port N]            run the feedback server (page:dev starts one itself)",
  "  status                      say where the server listens",
  "  watch [--new-only]          print a line for each item that arrives or is reopened",
  "  list [--status S]           list items, S one of open claimed fixed reopened dismissed",
  "  show <id>                   print everything captured for an item",
  '  claim <id> "<who>"          take an item; only one agent can',
  '  fix <id> "<note>"           mark a claimed item fixed and ask the page to reload',
  '  reopen <id> ["<note>"]      put an item back to be worked on',
  '  dismiss <id> ["<note>"]     set an item aside',
  '  say <id> "<message>"        add a note from the agent under an item, shown in the panel',
  '  progress <id> "<message>"   add a short status line under an item while working on it',
  '  attach <id> <file> [--role before|after|attached] [--alt "<words>"]',
  "                              keep a picture (a PNG, JPEG or WebP) in an item's thread",
  "  chat                        list the free messages the owner sent that name no element",
].join("\n");

/**
 * Reads the value of `--status` into a status, or throws.
 */
export function readStatusFlag(value: string | undefined): FeedbackStatus {
  const found = FEEDBACK_STATUSES.find((status) => status === value);
  if (found === undefined) {
    throw new ArgumentError({ message: `--status is one of ${FEEDBACK_STATUSES.join(", ")}` });
  }
  return found;
}

/**
 * The value that follows `flag` in `args`, or undefined.
 */
export function flagValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

/**
 * The arguments that are not flags or a flag's value.
 */
export function positionals(args: readonly string[]): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] ?? "";
    if (argument.startsWith("--")) {
      if (["--status", "--port", "--role", "--alt"].includes(argument)) index += 1;
    } else values.push(argument);
  }
  return values;
}

/**
 * Where the command's output goes and what stops `watch`.
 */
export interface CommandEnvironment {
  readonly store: FeedbackStore;
  readonly print: (line: string) => void;
  readonly signal: AbortSignal;
}

/**
 * Runs one command with its arguments and prints its result. `serve` and `watch` end only when
 * the signal aborts.
 */
export async function runCommand(
  args: readonly string[],
  environment: CommandEnvironment,
): Promise<void> {
  // The first word picks the command; the rest are its arguments, read by the command itself.
  const [command, ...rest] = args;
  const { store, print } = environment;
  const words = positionals(rest);
  const id = words[0] ?? "";
  switch (command) {
    case "watch":
      return await watchFeedback({
        store,
        emit: print,
        signal: environment.signal,
        existing: !rest.includes("--new-only"),
      });
    case "list": {
      const status = flagValue(rest, "--status");
      const views = await store.list();
      const shown = status === undefined
        ? views
        : views.filter((view) => view.status === readStatusFlag(status));
      return listLines(shown).forEach(print);
    }
    case "show":
      return showLines(await store.get(id)).forEach(print);
    case "claim":
      return print(await claimLine(store, id, words[1]));
    case "fix":
      return print(await changeLine(store, "fix", id, words[1] ?? ""));
    case "reopen":
    case "dismiss":
      return print(await changeLine(store, command, id, words[1] ?? ""));
    case "say":
    case "progress":
      return print(await threadLine(store, command, id, words[1]));
    case "attach":
      return print(
        await attachLine(store, id, words[1], {
          role: flagValue(rest, "--role"),
          alt: flagValue(rest, "--alt"),
        }),
      );
    case "chat":
      return chatLines(await store.list()).forEach(print);
    case "status":
      return print(await statusLine(store.root));
    case "serve":
      return await serve(store.root, flagValue(rest, "--port"), print, environment.signal);
    default:
      throw new ArgumentError({ message: USAGE });
  }
}

/**
 * Claims an item for `who` and says so.
 */
async function claimLine(
  store: FeedbackStore,
  id: string,
  who: string | undefined,
): Promise<string> {
  if (who === undefined || who.trim() === "") {
    throw new ArgumentError({ message: 'claim needs who is taking it: claim <id> "<who>"' });
  }
  const view = await store.claim(id, who.trim());
  return `claimed #${view.number} ${view.id} for ${JSON.stringify(who.trim())}`;
}

/**
 * Adds the agent's note or progress line to an item's thread and says so.
 */
async function threadLine(
  store: FeedbackStore,
  command: "say" | "progress",
  id: string,
  message: string | undefined,
): Promise<string> {
  if (message === undefined || message.trim() === "") {
    throw new ArgumentError({ message: `${command} needs a message: ${command} <id> "<message>"` });
  }
  const view = await store.addToThread(
    id,
    command === "say" ? "noted" : "progress",
    "agent",
    message.trim(),
  );
  return `${command} added to #${view.number} ${view.id}`;
}

/**
 * Lists the owner's free chat messages, each as a quoted line of data.
 */
export function chatLines(views: readonly FeedbackView[]): string[] {
  const messages = views.filter((view) => view.kind === "message");
  if (messages.length === 0) return ["no chat messages"];
  return messages.map((view) => `${view.id}  ${QUOTED_NOTICE}: ${quoted(view.text)}`);
}

/**
 * Applies a fix, reopen or dismiss and says what the item is now.
 */
async function changeLine(
  store: FeedbackStore,
  kind: "fix" | "reopen" | "dismiss",
  id: string,
  note: string,
): Promise<string> {
  if (kind === "fix" && note.trim() === "") {
    throw new ArgumentError({ message: 'fix needs a note for the owner: fix <id> "<note>"' });
  }
  const view = kind === "fix"
    ? await store.fix(id, note)
    : kind === "reopen"
    ? await store.reopen(id, "agent", note)
    : await store.dismiss(id, "agent", note);
  return `${view.status} #${view.number} ${view.id}${
    kind === "fix" ? "; the page will reload" : ""
  }`;
}

/**
 * Where the server listens, or that none runs.
 */
async function statusLine(root: string): Promise<string> {
  const session = await readSession(root);
  if (session !== null && await serverIsUp(session)) {
    return `the feedback server listens at http://127.0.0.1:${session.port}`;
  }
  return "no feedback server runs; start `deno task page:dev` or `deno task feedback serve`";
}

/**
 * Runs the server until the signal aborts.
 */
async function serve(
  root: string,
  port: string | undefined,
  print: (line: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const wanted = port === undefined ? undefined : readPort(port);
  // A second server would overwrite the session file the open pages and commands rely on.
  const session = await readSession(root);
  if (session !== null && await serverIsUp(session)) {
    return print(`a feedback server already runs at http://127.0.0.1:${session.port}; not started`);
  }
  const server = await startFeedbackServer({
    root,
    ...(wanted === undefined ? {} : { port: wanted }),
  });
  print(`the feedback server listens at ${server.url}`);
  await waitFor(signal);
  await server.close();
}

/**
 * Reads a port number from the command line: a whole number a user may bind, never NaN.
 */
export function readPort(value: string): number {
  const port = Number(value);
  if (!/^\d{1,5}$/.test(value) || !Number.isInteger(port) || port < 1024 || port > 65_535) {
    throw new ArgumentError({ message: "--port is a whole number from 1024 to 65535" });
  }
  return port;
}

/**
 * Resolves when `signal` aborts.
 */
function waitFor(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

/**
 * The store the commands use: `.feedback` at the repository's root.
 */
export function defaultStore(): FeedbackStore {
  return new FeedbackStore(FEEDBACK_ROOT);
}
