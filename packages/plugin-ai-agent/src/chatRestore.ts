/**
 * @module
 * The chat's last conversation on a board, back after a reload or a restart (ADR-0670, issue
 * #3928). The transcript lives in the page's memory, so a reload empties it; what lasts is in the
 * vault. The core keeps each turn in a vault thread (the person's question, then the agent's end)
 * and remembers, on this device, which threads are the last conversation of each board and which
 * turn has not ended (`chat.turns` in the device state). When a board opens with an empty chat,
 * this reads that memory, reads each turn's thread from the vault and draws the lines again.
 *
 * What the vault holds of a turn is text: the person's words and the agent's end. The steps, the
 * context chips and the Undo of a turn are not in a thread, so a restored line has none, and no
 * restored line names a block. A turn that had not ended when the page went away reads as one line
 * that says so; a turn whose thread cannot be read (a damaged file, a locked vault) is left out
 * and the rest still return.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Layer as Chat layer
 *   participant Restore as restoreChat
 *   participant Core
 *   Layer->>Restore: a board opened, the chat is empty
 *   Restore->>Core: app.device.read (chat.turns)
 *   Core-->>Restore: the board's chat id and turn threads
 *   Restore->>Core: thread.read for each turn
 *   Core-->>Restore: the question and the end of each
 *   Restore->>Layer: the lines, under the same chat id
 * ```
 */
import {
  CHAT_TURNS,
  type ChatTurnsOfBoard,
  DEVICE_STATE_READ,
  MAX_THREAD_PAGE,
  type ThreadMessageView,
  type ThreadPageView,
} from "@notorious/protocol";
import { checkJson } from "@notorious/validation";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { BridgeError } from "@notorious/app/plugin";
import type { ChatLine, ChatSession } from "./chatSession.ts";
import type { ChatStore } from "./chatStore.ts";
import type { CoreRoute } from "./chatLive.ts";

/**
 * What a restore reads, so a test hands it stand-ins for the core.
 */
export interface RestoreSource {
  /**
   * The registered commands of the core, for the device state.
   */
  readonly commands: () => CoreRoute | null;
  /**
   * A page of the messages of the vault thread `thread`, the latest, oldest first.
   */
  readonly thread: (thread: string) => Promise<ThreadPageView>;
}

/**
 * The code of the line a turn that had not ended reads as: its words are `agentChat.error.interrupted`.
 */
export const INTERRUPTED_CODE = "chat.interrupted";

/**
 * The name the core gives the built-in agent after the model's, which the line does not show.
 */
const BUILT_IN_SUFFIX = / \(built-in agent\)$/;

/**
 * What came of a restore: the lines are back, there was nothing to bring back, or the chat was
 * no longer empty (or the board no longer on screen) so nothing was touched.
 */
export type RestoreResult = "restored" | "nothing" | "skipped";

/**
 * The remembered last conversation of `board` out of the device state's text, or null when none
 * is kept or it does not read; the text comes from the device file, so it is read through the
 * schema and a name that is no board's own is never looked up.
 */
export function turnsOfBoard(text: string | undefined, board: string): ChatTurnsOfBoard | null {
  if (text === undefined) return null;
  const read = checkJson(CHAT_TURNS, text);
  if (!read.ok || !Object.hasOwn(read.value, board)) return null;
  return read.value[board] ?? null;
}

/**
 * The model's name as a line shows it: the agent's written name without the built-in mark.
 */
function modelOf(name: string): string {
  return name.replace(BUILT_IN_SUFFIX, "");
}

/**
 * The lines one turn's thread makes, numbered from `first`: the person's question and then the
 * agent's end (its last message; the earlier ones are refused calls), or the interrupted line when
 * the turn had not ended or its thread holds no end. None for a thread with no question, which no
 * turn leaves.
 */
export function linesOfTurn(
  messages: readonly ThreadMessageView[],
  open: boolean,
  first: number,
): readonly ChatLine[] {
  const question = messages.find((each) =>
    each.kind === "request" && each.author.kind === "person"
  );
  if (question === undefined) return [];
  // The person's line has no chips: what a turn was sent with is not kept in its thread.
  const person: ChatLine = { kind: "person", id: first, text: question.text, chips: [] };
  const ends = messages.filter((each) => each.kind === "message" && each.author.kind === "agent");
  // Earlier agent messages are refused calls; only the last is the end, and none counts while open.
  const end = open ? undefined : ends.at(-1);
  if (end !== undefined) {
    const agent: ChatLine = {
      kind: "agent",
      id: first + 1,
      text: end.text,
      model: modelOf(end.author.name),
      steps: [],
    };
    return [person, agent];
  }
  // No end to show: one line says so, so the question never reads as answered.
  const who = ends.at(-1)?.author.name ?? "";
  const interrupted: ChatLine = {
    kind: "system",
    id: first + 1,
    tone: "error",
    code: INTERRUPTED_CODE,
    model: modelOf(who),
    text: "",
    steps: [],
  };
  return [person, interrupted];
}

/**
 * The transcript the turns' threads make: each turn's lines in order, numbered from 1, with no
 * turn running. `pages` has each thread's messages, or null for a thread that could not be read,
 * which is left out; `open` is the thread of the turn that had not ended.
 */
export function sessionOfTurns(
  threads: readonly string[],
  pages: ReadonlyArray<readonly ThreadMessageView[] | null>,
  open: string | null,
): ChatSession {
  const lines: ChatLine[] = [];
  let next = 1;
  threads.forEach((thread, place) => {
    const messages = pages[place];
    if (messages === null || messages === undefined) return;
    const made = linesOfTurn(messages, thread === open, next);
    lines.push(...made);
    next += made.length;
  });
  return { lines, turn: null, next };
}

/**
 * Reads the remembered last conversation of `board` from the device state; null for none, for a
 * core that cannot be reached and for a state that does not read.
 */
async function rememberedTurns(
  source: RestoreSource,
  board: string,
): Promise<ChatTurnsOfBoard | null> {
  const route = source.commands();
  if (route === null) return null;
  const answer = await route.command("app.device.read", {}, DEVICE_STATE_READ)
    .catch((error: unknown) => fallbackWhenExpected(error, null, BridgeError));
  return answer === null ? null : turnsOfBoard(answer.values["chat.turns"], board);
}

/**
 * One turn's messages, or null when the thread cannot be read now: the core refused it (the vault
 * is locked, or the thread's file is damaged or newer than this build), which leaves the turn out.
 */
async function messagesOf(
  source: RestoreSource,
  thread: string,
): Promise<readonly ThreadMessageView[] | null> {
  try {
    const page = await source.thread(thread);
    return page.messages.slice(-MAX_THREAD_PAGE);
  } catch (error) {
    return fallbackWhenExpected(error, null, BridgeError);
  }
}

/**
 * Brings back the last conversation on `board` into `store`, if the chat is still empty and `stillHere`
 * says the board is still the one on screen once the vault has answered. The chat takes the
 * remembered chat's id, so its next turn joins the same conversation. Answers what it came to.
 */
export async function restoreChat(
  store: ChatStore,
  board: string,
  source: RestoreSource,
  stillHere: () => boolean = () => true,
): Promise<RestoreResult> {
  const before = store.snapshot().session;
  if (before.lines.length > 0 || before.turn !== null) return "skipped";
  const generation = store.generation;
  const remembered = await rememberedTurns(source, board);
  if (remembered === null || remembered.threads.length === 0) return "nothing";
  const pages = await Promise.all(remembered.threads.map((thread) => messagesOf(source, thread)));
  if (store.generation !== generation || !stillHere()) return "skipped";
  const session = sessionOfTurns(remembered.threads, pages, remembered.open);
  if (session.lines.length === 0) return "nothing";
  return store.restore(remembered.chat, session) ? "restored" : "skipped";
}
