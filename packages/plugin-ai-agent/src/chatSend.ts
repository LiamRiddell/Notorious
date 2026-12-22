/**
 * @module
 * Sending from the chat (agent chat step 6, ADR-0536, docs/features/agent-chat.md sections 3.2 and
 * 8.5): `app.chat.send` and `app.chat.stop`. A send is refused by name before anything is shown
 * (nothing to send, a turn running, no model set up, no way to reach the core); otherwise the person's
 * line appears at once, the draft is cleared, and the question goes to the core as the registered
 * command `app.agent.run` with the model, the board and the ids the chat's chips send (ids, never
 * block text) and the conversation so far. The core runs the turn in a fenced worker and answers
 * once, at the end, with the reply or the code of the typed error the turn failed with; the chat
 * shows exactly one line for it.
 *
 * Stop is `app.agent.run.stop`: the person's line stays, the turn ends as stopped within one step
 * and says so. A core that cannot be reached, or refuses, ends the turn with the chat's own calm
 * lines; the failure itself goes to the page's watchdog and never into the chat.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Person
 *   participant Chat as chatSend.ts
 *   participant Core as Core (app.agent.run)
 *   Person->>Chat: Enter
 *   Chat->>Chat: refuse by name, or begin the turn
 *   Chat->>Core: model, board, ids, history
 *   Core-->>Chat: reply, or the failure's code
 *   Chat->>Chat: end the turn with one line
 *   Person->>Chat: Stop
 *   Chat->>Core: app.agent.run.stop
 * ```
 */
import { AGENT_ANSWER, AGENT_STOPPED, MAX_AGENT_QUESTION } from "@notorious/protocol";
import {
  type AppCommandPort,
  BridgeError,
  unlessCoreFailed,
  useAppStore,
  windowCommands,
} from "@notorious/app/plugin";
import { deriveContext, type DerivedContext } from "./chatContext.ts";
import { type ChatBoard, chatBoardFor } from "./chatBoards.ts";
import { chatModel } from "./chatModel.ts";
import { KNOWN_KINDS, readContextInput } from "./chatContextSource.ts";
import { hostCommands } from "./aiAgentPart.ts";
import { historyOf, type SendRefusal, type TurnOutcome } from "./chatSession.ts";
import type { ChatStore } from "./chatStore.ts";
import { type CoreRoute, followRun, nextFrame } from "./chatLive.ts";
import type { StepResolver } from "./chatStream.ts";
import { boardResolver } from "./stepBoard.ts";

/**
 * What a send reads from the window, so a test hands it stand-ins: the model asked, the context the
 * chips send, and the way to the core.
 */
export interface SendDeps {
  /**
   * The model a question asks now, by the name the person sees, and whether its agent is turned
   * off; none when the agent has no model. A send names no model: the core runs the turn on the
   * agent's own.
   */
  readonly model: () => { readonly name: string; readonly off?: boolean } | undefined;
  /**
   * What the chips send now.
   */
  readonly context: () => DerivedContext;
  /**
   * The registered commands of the core the chat asks: the board on screen's route when one is
   * there, else the window's own port (Home, a project, Settings); null when neither can be reached.
   */
  readonly commands: () => CoreRoute | null;
  /**
   * What the board `board` draws of the blocks a step names, read when the step is told; absent
   * where no board is open to ask (a stand-in, or a chat outside a board).
   */
  readonly resolver?: (board: string | null) => StepResolver | undefined;
}

/**
 * How long a send waits for the core to say it follows the run's topic before it asks anyway, in
 * milliseconds: a slow bridge must not hold a question back for words that are only a nicety.
 */
export const FOLLOW_WAIT_MS = 1_500;

/**
 * The refusal's words for an agent or a test that runs the command; the person reads the note.
 */
export const REFUSAL_WORDS: Readonly<Record<SendRefusal, string>> = Object.freeze({
  empty: "there is nothing to send",
  busy: "the agent is still answering the last message",
  noModel: "no model is chosen, so choose one in the chat's model menu first",
  disabled: "the agent is turned off because its model is not available, so choose another model",
  noCore: "the app cannot reach the agent now, so reload the window and ask again",
  tooLong: "a message is at most 4,000 characters",
});

/**
 * The code of a turn the core refused or never answered: the core refusing a model it does not
 * know, and the core unreachable.
 */
const REFUSED_CODE = "chat.refused";
const DISABLED_CODE = "agent.disabled";
const CORE_CODE = "chat.core";

/**
 * How long the chat waits for the core to end a stopped turn before it ends the turn itself, in
 * milliseconds: past the core's own five seconds for a host that does not answer Stop.
 */
export const STOP_WAIT_MS = 7_000;

/**
 * What a send came to: begun, with the promise that settles when its turn has ended, or refused
 * by name.
 */
export type SendStart =
  | { readonly ok: true; readonly turn: number; readonly done: Promise<void> }
  | { readonly ok: false; readonly why: SendRefusal };

/**
 * Reads the window's stores for a send: the default model, the context `store`'s chips send and
 * the board on screen's route to the core.
 */
export function windowSendDeps(store: ChatStore): SendDeps {
  return {
    model: chatModel,
    context: () => deriveContext(readContextInput(), store.snapshot().context, KNOWN_KINDS),
    commands: () => {
      const given = store.core;
      if (given !== null) return given();
      const entry = useAppStore.getState().board;
      const host = entry === null ? null : chatBoardFor(entry.documentId);
      return routeCommands(host, windowCommands());
    },
    resolver: (board) => boardResolver(chatBoardFor(board)),
  };
}

/**
 * The way to the core a send takes: the board on screen's host when it can carry a command, else
 * the window's own port, which is the only way on Home, a project and Settings (agent chat step 7).
 * Both run the same registered command in the same core; null when neither can be reached.
 */
export function routeCommands(
  host: Pick<ChatBoard, "call" | "follow"> | null,
  port: AppCommandPort | null,
): CoreRoute | null {
  if (host !== null && host.call !== undefined) {
    return hostCommands({
      call: host.call,
      ...(host.follow === undefined ? {} : { follow: host.follow }),
    });
  }
  if (port === null) return null;
  return {
    ...(port.follow === undefined ? {} : { follow: port.follow }),
    command: (name, input, answer) => port.ask(name, input, answer),
  };
}

/**
 * Why `text` cannot be sent, or null: empty, or past the limit.
 */
export function textRefusal(text: string): SendRefusal | null {
  if (text === "") return "empty";
  return text.length > MAX_AGENT_QUESTION ? "tooLong" : null;
}

/**
 * Sends `text`, or the draft when none is given. Refused by name with nothing changed (the draft
 * stays) for an empty message, a turn running, no model and no core; otherwise the turn begins
 * and its end is the promise's.
 */
export function startSend(
  store: ChatStore,
  deps: SendDeps,
  text: string = store.snapshot().draft,
): SendStart {
  const asked = text.trim();
  const refused = refusalFor(store, deps, asked);
  if (refused !== null) {
    store.setNote(refused === "empty" ? null : refused);
    return { ok: false, why: refused };
  }
  const model = deps.model();
  const commands = deps.commands();
  if (model === undefined || commands === null) return { ok: false, why: "noModel" };
  const context = deps.context();
  const history = historyOf(store.snapshot().session);
  const turn = store.beginTurn(asked, context.chips, model.name);
  if (turn === "busy") return { ok: false, why: "busy" };
  const run = commands.follow === undefined ? null : newRunId();
  const input = {
    question: asked,
    ...(run === null ? {} : { run }),
    ...(context.send.board === null ? {} : { board: context.send.board }),
    // With no board the run reads the vault, and is told which project the person is looking at.
    ...(context.send.board === null && context.send.project !== null
      ? { project: { id: context.send.project.id, name: context.send.project.name } }
      : {}),
    ids: [...context.send.ids],
    history: [...history],
    // The page's own word on asking, and the chat the core keeps Allow for this chat under.
    ask: store.askNow(),
    chat: store.chat,
  };
  const resolve = deps.resolver?.(context.send.board);
  return { ok: true, turn, done: finish(store, commands, turn, input, run, resolve) };
}

/**
 * Why a message cannot be sent now, or null.
 */
function refusalFor(store: ChatStore, deps: SendDeps, text: string): SendRefusal | null {
  const own = textRefusal(text);
  if (own !== null) return own;
  if (store.snapshot().session.turn !== null) return "busy";
  const model = deps.model();
  if (model === undefined) return "noModel";
  if (model.off === true) return "disabled";
  return deps.commands() === null ? "noCore" : null;
}

/**
 * Asks the core and ends the turn with what it answers; a failure ends it with the chat's own
 * code and goes to the watchdog.
 */
async function finish(
  store: ChatStore,
  commands: CoreRoute,
  turn: number,
  input: Readonly<Record<string, unknown>>,
  run: string | null,
  resolve: StepResolver | undefined,
): Promise<void> {
  let outcome: TurnOutcome;
  // A chat forgotten while the turn ran (the plugin turned off) numbers its turns again from 1, so
  // this turn's end belongs to nobody in the new chat.
  const generation = store.generation;
  const followed = run === null || commands.follow === undefined ? null : followRun(
    commands.follow,
    run,
    store.live,
    reportUnexpected,
    nextFrame,
    typeof input["board"] === "string" ? input["board"] : null,
    resolve,
  );
  try {
    if (followed !== null) await waitFor(followed.ready, FOLLOW_WAIT_MS);
    const { answer } = await commands.command("app.agent.run", input, AGENT_ANSWER);
    outcome = {
      ok: answer.ok,
      text: answer.text,
      code: answer.code ?? null,
      ...(answer.changes === undefined ? {} : { changes: answer.changes }),
      ...(answer.cut === true ? { cut: true } : {}),
    };
  } catch (error) {
    // The chat says its calm line for every failure; one the core's call is expected to end in (a
    // refusal, no answer, an answer that does not read) is nobody else's, and any other is the
    // watchdog's, with its own words.
    outcome = { ok: false, text: "", code: codeOfFailure(error) };
    reportUnexpected(error);
  }
  // What the run told the page is published and let go of before the turn ends, so the reply's line
  // takes the steps and replaces the streamed words.
  followed?.stop();
  if (store.generation === generation) store.endTurn(turn, outcome);
}

/**
 * A new run id: 36 letters, digits and dashes, which no other run has.
 */
export function newRunId(): string {
  return crypto.randomUUID();
}

/**
 * Waits for `promise`, but no longer than `milliseconds`.
 */
async function waitFor(promise: Promise<void>, milliseconds: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => timer = setTimeout(resolve, milliseconds));
  await Promise.race([promise, late]);
  clearTimeout(timer);
}

/**
 * Hands the page's watchdog a failure of a call to the core that the call is not expected to end in:
 * a refusal, a request the core never answered and an answer that does not read are the chat's own
 * lines and report nothing.
 */
export function reportUnexpected(error: unknown): void {
  try {
    unlessCoreFailed(error, undefined);
  } catch (unexpected) {
    reportError(unexpected);
  }
}

/**
 * The chat's code for a failed call to the core: a refusal the core gave (a model it does not
 * know, a build that cannot reach one), or the core out of reach.
 */
export function codeOfFailure(error: unknown): string {
  if (error instanceof BridgeError && error.reached) {
    // An agent turned off is its own line: the core refused the send by code (ADR-0547).
    return error.problem === DISABLED_CODE ? DISABLED_CODE : REFUSED_CODE;
  }
  return CORE_CODE;
}

/**
 * Stops the turn that is running: Stop is taken at once (the turn reads as stopping) and the core
 * ends the run at its next step, which ends the turn. Answers whether a turn was running.
 */
export function stopTurn(
  store: ChatStore,
  deps: SendDeps,
  waitMilliseconds: number = STOP_WAIT_MS,
): boolean {
  const turn = store.snapshot().session.turn;
  if (!store.requestStop() || turn === null) return false;
  // The core ends a stopped run within a few seconds; a core that never answers (a request that
  // never settles) must not leave the chat busy for ever, so the turn ends here as stopped.
  const generation = store.generation;
  setTimeout(() => {
    // A chat forgotten meanwhile (the plugin turned off) has numbers of its own, so this is not its turn.
    if (store.generation === generation) {
      store.endTurn(turn.id, { ok: false, text: "", code: null });
    }
  }, waitMilliseconds);
  const commands = deps.commands();
  if (commands === null) return true;
  // A Stop the core could not take leaves the turn to end by itself.
  void commands.command("app.agent.run.stop", {}, AGENT_STOPPED).catch(reportUnexpected);
  return true;
}
