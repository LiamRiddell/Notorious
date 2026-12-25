/**
 * @module
 * The gateway's thread tools (#351, ADR-0056): an agent posts to its own thread, reads a
 * thread's messages, and reads the vault's activity log, within its scope.
 *
 * ```mermaid
 * flowchart LR
 *   AGENT["Agent"] -->|"thread_post"| OWN["its own thread, as itself"]
 *   AGENT -->|"thread_read"| READ["its thread, or any thread with the whole vault"]
 *   AGENT -->|"activity_read"| LOG["the activity log, only boards in scope"]
 * ```
 *
 * The boundary: an agent posts only to the thread its session works in and only under its
 * own name, never to another thread; an agent limited to some boards reads only its own threads
 * (the one it works in and those it left when the person decided them) and only the activity of
 * its boards.
 */
import {
  type ActivityEntry,
  MAX_THREAD_MESSAGE,
  MAX_THREAD_PAGE,
  THREAD_MESSAGE_KINDS,
  type ThreadMessageView,
  type ThreadPageView,
  type ThreadStateView,
} from "@notorious/protocol";
import { number, object, oneOf, optional, text } from "@notorious/commands";
import { UnauthorizedError } from "@notorious/validation/errors";
import { type AgentSession, scopeVault } from "./session.ts";
import type { Tool } from "./tools.ts";

/**
 * The names of the thread tools.
 */
export const THREAD_TOOLS = Object.freeze({
  post: "thread_post",
  read: "thread_read",
  activity: "activity_read",
});

/**
 * True when `name` names a thread tool.
 */
export function isThreadToolName(name: unknown): boolean {
  return Object.values(THREAD_TOOLS).some((tool) => tool === name);
}

/**
 * The most activity entries one `activity_read` answers.
 */
export const MAX_AGENT_ACTIVITY = 100;

/**
 * Which activity an agent asks for: one board's or every board's, one thread's or every
 * thread's, entries numbered below `before`, at most `limit`.
 */
export interface ActivityQuery {
  readonly board: string | null;
  readonly thread: string | null;
  readonly before: number | null;
  readonly limit: number;
}

/**
 * What the core does for the thread tools, in the vault the agent's scope names (null for the
 * vault on screen).
 */
export interface ThreadRunner {
  post(
    thread: string,
    text: string,
    kind: ThreadMessageView["kind"],
    author: string,
    vault: string | null,
  ): Promise<ThreadMessageView>;
  read(
    thread: string,
    before: string | null,
    limit: number,
    vault: string | null,
  ): Promise<ThreadPageView>;
  activity(
    query: ActivityQuery,
    vault: string | null,
  ): Promise<{
    readonly entries: readonly ActivityEntry[];
    readonly threads: readonly string[];
    readonly states: readonly ThreadStateView[];
  }>;
}

/**
 * A vault id: a thread's id, a message's id, or a board's.
 */
function vaultId(description: string) {
  return text({ max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/, description });
}

const POST = object({
  text: text({ min: 1, max: MAX_THREAD_MESSAGE, description: "What to say" }),
  kind: optional(
    oneOf(THREAD_MESSAGE_KINDS, "request for the request you were given; message otherwise"),
  ),
});

const READ = object({
  thread: optional(vaultId("The thread to read; your own when left out")),
  before: optional(vaultId("Read the messages before this one; the latest when left out")),
  limit: optional(
    number({ min: 1, max: MAX_THREAD_PAGE, whole: true, description: "How many; 50 unless given" }),
  ),
});

const ACTIVITY = object({
  board: optional(vaultId("Only this board's changes; every board you may use when left out")),
  thread: optional(
    text({ max: 64, pattern: /^[A-Za-z0-9_-]{1,64}$/, description: "Only this thread's changes" }),
  ),
  before: optional(
    number({
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
      whole: true,
      description: "Only entries numbered below this, to page back",
    }),
  ),
  limit: optional(
    number({
      min: 1,
      max: MAX_AGENT_ACTIVITY,
      whole: true,
      description: "How many; 50 unless given",
    }),
  ),
});

/**
 * The thread tools a session may see.
 */
export function threadTools(): Tool[] {
  // Posting writes to the vault; reading a thread or the log changes nothing.
  return [
    {
      name: THREAD_TOOLS.post,
      title: "Post to your thread",
      description: "Posts a message to the thread your work is in, so people see what you are " +
        "doing and why. Use kind request once, for the request you were given.",
      inputSchema: POST.json,
      annotations: { readOnlyHint: false },
    },
    {
      name: THREAD_TOOLS.read,
      title: "Read a thread",
      description: "Reads a thread's messages, oldest first: your own thread unless you name " +
        "another, the latest unless you name a message to read before.",
      inputSchema: READ.json,
      annotations: { readOnlyHint: true },
    },
    {
      name: THREAD_TOOLS.activity,
      title: "Read the activity log",
      description: "Reads what changed on the boards you may use, newest first, with who " +
        "changed it, in which thread, and how many blocks and connectors each change added, " +
        "changed and removed.",
      inputSchema: ACTIVITY.json,
      annotations: { readOnlyHint: true },
    },
  ];
}

/**
 * Why a thread tool refused, for the gateway to answer as a refusal: an UnauthorizedError
 * (`agent.thread-refused`), since every one is a thread or a board outside the agent's scope.
 */
export class ThreadToolRefusal extends UnauthorizedError {
  constructor(message: string) {
    super({ code: "agent.thread-refused", message });
    this.name = "ThreadToolRefusal";
  }
}

/**
 * Runs a thread tool for `session`; answers undefined for a name that is not one. Arguments
 * not in their form throw the validation's error; a call outside the session's scope throws
 * a ThreadToolRefusal.
 */
export async function callThreadTool(
  runner: ThreadRunner,
  session: AgentSession,
  name: unknown,
  args: unknown,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  const vault = scopeVault(session.scope);
  // Each tool reads its own arguments; the thread posted to and the author always come from
  // the session, never from the arguments.
  switch (name) {
    case THREAD_TOOLS.post: {
      const post = POST.read(args, "arguments");
      const kept = await runner.post(
        session.thread,
        post.text,
        post.kind ?? "message",
        session.name,
        vault,
      );
      return { message: kept };
    }
    case THREAD_TOOLS.read: {
      const read = READ.read(args, "arguments");
      const thread = read.thread ?? session.thread;
      // An agent limited to some boards reads its own threads: the one it works in, and those
      // it worked in before the person decided them (ADR-0173).
      if (!session.workedIn(thread) && session.scope.boards !== "all") {
        throw new ThreadToolRefusal("you may read only your own thread");
      }
      return { ...await runner.read(thread, read.before ?? null, read.limit ?? 50, vault) };
    }
    case THREAD_TOOLS.activity:
      return await readActivity(runner, session, ACTIVITY.read(args, "arguments"));
    default:
      return undefined;
  }
}

/**
 * The activity an agent may read: a board outside its scope is refused, and with no board
 * named, only entries on its boards are answered, and the threads and their states only with
 * the whole vault, since they would name threads on other boards.
 */
async function readActivity(
  runner: ThreadRunner,
  session: AgentSession,
  query: { board?: string; thread?: string; before?: number; limit?: number },
): Promise<Readonly<Record<string, unknown>>> {
  const board = query.board ?? null;
  if (board !== null && !session.mayUse(board)) {
    throw new ThreadToolRefusal(`you may not use board ${board}`);
  }
  const answer = await runner.activity({
    board,
    thread: query.thread ?? null,
    before: query.before ?? null,
    limit: query.limit ?? 50,
  }, scopeVault(session.scope));
  const whole = session.scope.boards === "all";
  const threads = whole || board !== null ? answer.threads : [];
  return {
    entries: answer.entries.filter((entry) => session.mayUse(entry.board)),
    threads,
    states: answer.states.filter((state) => threads.includes(state.thread)),
  };
}
