/**
 * @module
 * One turn of the chat over the SDK's `streamText` (ADR-0530 decision 5, amended by ADR-0532,
 * agent-chat.md 14.3): the SDK asks the model, streams its words, runs each call the model asks for
 * through a tool whose `execute` is the caller's `executeTool` (the gateway call, which holds a write
 * until the person allows it and records the turn's changes, so the hold and the undo stay ours),
 * gives the result back and asks again, until the model answers in words, the person stops it, or 16
 * requests are made. This file maps the SDK's stream to our turn events and holds the checks on a
 * model's calls. Nothing here throws: every failure ends the turn with an `end` event that carries
 * the typed error, and the thread is kept (ADR-0319).
 *
 * ```mermaid
 * flowchart TD
 *   Ask[streamText] -->|text-delta| Text[text event]
 *   Ask -->|tool-call| Start[step.start] --> Gate[the gate: checks, then executeTool] --> End[step.end] --> Ask
 *   Ask -->|invalid call| Refused[step.end refused] --> Ask
 *   Ask -->|finish, no calls| Answered[end answered]
 *   Ask -->|error part| Failed[end failed, with the typed error]
 *   Ask -->|abort| Stopped[end stopped]
 *   Ask -->|16 steps| Limit[end step-limit]
 * ```
 */
import {
  InvalidToolInputError,
  isStepCount,
  jsonSchema,
  type ModelMessage,
  streamText,
  type TextStreamPart,
  tool,
  type ToolSet,
} from "ai";
import {
  fallbackWhenExpected,
  isNotoriousError,
  type NotoriousError,
  toNotoriousError,
} from "@notorious/validation/errors";
import { ModelCanceledError } from "./modelErrors.ts";
import {
  type CapabilityNotice,
  MAX_TURN_STEPS,
  type ProviderMessage,
  type ProviderTool,
  type ProviderToolCall,
} from "./providerTypes.ts";
import { type CapableModel, mapSdkFailure } from "./sdkAdapter.ts";
import { readToolInput } from "./toolInput.ts";

/**
 * What a tool call came to, as the model is told: the result text, or the one sentence that says
 * it was refused or failed.
 */
export interface ToolOutcome {
  readonly ok: boolean;
  readonly text: string;
}

/**
 * Runs one call the model asked for. It may wait for the person's approval; it must settle when
 * the turn is stopped.
 */
export type ExecuteTool = (call: ProviderToolCall, signal: AbortSignal) => Promise<ToolOutcome>;

/**
 * What a turn is run from.
 */
export interface TurnOptions {
  readonly model: CapableModel;
  readonly messages: readonly ProviderMessage[];
  readonly tools: readonly ProviderTool[];
  readonly executeTool: ExecuteTool;
  readonly signal: AbortSignal;
  readonly maxSteps?: number;
  /**
   * After this long with nothing from the model, one `waiting` event is given.
   */
  readonly waitingAfterMilliseconds?: number;
}

/**
 * How a step ended.
 */
export type StepOutcome = "done" | "refused" | "failed";

/**
 * How a turn ended.
 */
export type TurnEnd = "answered" | "stopped" | "step-limit" | "failed";

/**
 * The events of a turn, as agent-chat.md 14.3 names them, plus the two the local kinds need: a
 * calm `waiting` while a model loads and a `notice` for what the model cannot do.
 */
export type TurnEvent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "waiting" }
  | { readonly type: "notice"; readonly notice: CapabilityNotice }
  | {
    readonly type: "step.start";
    readonly callId: string;
    readonly name: string;
    readonly count: number;
  }
  | {
    readonly type: "step.end";
    readonly callId: string;
    readonly outcome: StepOutcome;
    readonly sentence: string;
  }
  | {
    readonly type: "end";
    readonly outcome: TurnEnd;
    readonly error?: NotoriousError;
    /**
     * Set when the model's last reply was cut (`length`) or withheld (`filtered`).
     */
    readonly truncated?: "length" | "filtered";
  };

/**
 * The sentence the model is given for a call it asked for and may not make.
 */
export const REFUSED_CALL_SENTENCE = "That call was refused: it is not one of the tools offered.";

/**
 * The sentence for a call whose input did not read: a reply cut at its length ends in the middle of
 * the call, so the input is only a part of it, and a model can also write input that is not JSON.
 */
export const UNREADABLE_CALL_SENTENCE =
  "That call was refused: its input was cut off or could not be read.";

/**
 * The sentence the model is given for a call that threw.
 */
export const FAILED_CALL_SENTENCE = "That call failed.";

/**
 * The most calls one step may carry out; a model that asks for more has the rest refused, as the
 * history a request carries holds no more.
 */
export const MAX_STEP_CALLS = 16;

/**
 * The parts of an SDK stream, with one `waiting` event first if the model's first word is slow. The
 * SDK's own start parts come at once, before the request is made, so the timer runs until the first
 * part that is the model's: a local model can take a minute to load, and the person sees a calm
 * waiting state, not an error.
 */
async function* withWaiting(
  source: AsyncIterable<TextStreamPart<ToolSet>>,
  waitingAfter: number,
): AsyncGenerator<TextStreamPart<ToolSet> | { readonly type: "waiting" }> {
  // One timer runs from the start until the first word of the model, whichever part comes first.
  const iterator = source[Symbol.asyncIterator]();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), waitingAfter);
  });
  let watching = true;
  try {
    for (;;) {
      const next = iterator.next();
      const raced = watching ? await Promise.race([next, late]) : await next;
      if (raced === "late") {
        watching = false;
        yield { type: "waiting" };
      }
      const settled = raced === "late" ? await next : raced;
      if (settled.done === true) return;
      if (settled.value.type === "text-delta" || settled.value.type === "tool-call") {
        watching = false;
      }
      yield settled.value;
    }
  } finally {
    clearTimeout(timer);
    await iterator.return?.();
  }
}

/**
 * The sentence of a refused call as the person's step row says it: the outcome's text without the
 * RESULT and END RESULT lines the core fences it in for the model, and without a `(cut)` note, on one
 * line. A text with no fence is passed on as it is.
 */
export function sentenceOfOutcome(text: string): string {
  const lines = text.split("\n").map((line) => line.trim());
  if (/^RESULT\b/i.test(lines[0] ?? "")) lines.shift();
  while (/^(END RESULT|\(cut\))$/i.test(lines.at(-1) ?? "x")) lines.pop();
  return lines.filter((line) => line !== "").join(" ");
}

/**
 * The ids a model gives its calls that are kept: printable ASCII, no space, 128 characters at most.
 */
const TOOL_CALL_ID_PATTERN = /^[!-~]{1,128}$/;

/**
 * What a call came to inside the gate: the outcome the model reads, and whether the call itself
 * threw (told to the person as failed, not as refused).
 */
interface GateOutcome extends ToolOutcome {
  readonly failed: boolean;
}

/**
 * One turn event waiting to be passed on, with the way to tell the gate it was.
 */
interface WaitingEvent {
  readonly event: TurnEvent;
  readonly settle: (delivered: boolean) => void;
}

/**
 * The turn events the gate gives as calls begin and end, waiting for the turn to pass them on in the
 * order they happened. A push settles once the turn's consumer has received the event, so a call
 * that must not run before its start is heard can wait for that (the core drops a call it heard
 * before its start, and the person's Show then has nothing to show).
 */
class EventChannel {
  #queue: WaitingEvent[] = [];
  readonly #unsettled = new Set<WaitingEvent>();
  #wake: (() => void) | null = null;
  #released = false;

  /**
   * Queues an event. Settles true once the consumer has received it, false if the channel was
   * released first (the turn ended or its consumer stopped), so the caller never waits for ever.
   */
  push(event: TurnEvent): Promise<boolean> {
    if (this.#released) return Promise.resolve(false);
    return new Promise((resolve) => {
      const waiting: WaitingEvent = {
        event,
        settle: (delivered) => {
          this.#unsettled.delete(waiting);
          resolve(delivered);
        },
      };
      this.#unsettled.add(waiting);
      this.#queue.push(waiting);
      this.#wake?.();
      this.#wake = null;
    });
  }

  take(): WaitingEvent[] {
    const taken = this.#queue;
    this.#queue = [];
    return taken;
  }

  /**
   * Settles every event not yet received as not delivered, and every later push the same way.
   */
  release(): void {
    this.#released = true;
    for (const waiting of [...this.#unsettled]) waiting.settle(false);
  }

  /**
   * Settles when an event is waiting, at once if one already is.
   */
  arrival(): Promise<"arrived"> {
    if (this.#queue.length > 0) return Promise.resolve("arrived");
    return new Promise((resolve) => {
      this.#wake = () => resolve("arrived");
    });
  }
}

/**
 * The checks every call passes before the gateway sees it, and the order it runs in. The SDK runs the
 * calls of one step together; the gate runs them one after the other, so a write waits for the one
 * before it and Stop leaves the rest unsent. The gate also says when a call starts and ends, so a
 * call that is refused never has a start and a call that starts always has an end (or the turn's
 * Stop).
 */
class CallGate {
  readonly #options: TurnOptions;
  readonly #channel: EventChannel;
  readonly #usedIds = new Set<string>();
  #inThisStep = 0;
  #count = 0;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: TurnOptions, channel: EventChannel) {
    this.#options = options;
    this.#channel = channel;
  }

  /**
   * Called when the SDK starts another request: the cap on calls is per request.
   */
  newStep(): void {
    this.#inThisStep = 0;
  }

  /**
   * Runs one call after the calls before it have settled.
   */
  run(id: string, name: string, input: unknown): Promise<GateOutcome> {
    const next = this.#queue.then(() => this.#execute(id, name, input));
    // A failure goes to the caller through `next`; the queue only waits for the call to settle.
    this.#queue = next.then(
      () => undefined,
      (error: unknown) => fallbackWhenExpected(error, undefined, Error),
    );
    return next;
  }

  /**
   * The outcome of a call the gate refused: an end with no start, and an id only if it is plain.
   */
  #refuse(id: string): GateOutcome {
    void this.#channel.push({
      type: "step.end",
      callId: plainId(id),
      outcome: "refused",
      sentence: REFUSED_CALL_SENTENCE,
    });
    return { ok: false, text: REFUSED_CALL_SENTENCE, failed: false };
  }

  async #execute(id: string, name: string, input: unknown): Promise<GateOutcome> {
    const { signal } = this.#options;
    // Stop between two calls: the second is never sent to the gateway.
    if (signal.aborted) throw new ModelCanceledError();
    this.#inThisStep += 1;
    // A call past the cap, one that reuses an id of this turn, or one with an id the history would
    // not keep is refused, never run.
    if (
      this.#inThisStep > MAX_STEP_CALLS || this.#usedIds.has(id) || !TOOL_CALL_ID_PATTERN.test(id)
    ) return this.#refuse(id);
    this.#usedIds.add(id);
    // The input is read again as text, so the same limits hold as for any input: one plain object,
    // no prototype names, bounded in size and depth.
    let read: Readonly<Record<string, unknown>>;
    try {
      read = readToolInput(JSON.stringify(input) ?? "null");
    } catch (error) {
      if (isNotoriousError(error, "model.request-refused")) return this.#refuse(id);
      throw error;
    }
    this.#count += 1;
    // The call goes to the gateway only after the consumer has heard its start: the core opens the
    // step on the start and ignores the touches of a call it has not opened. A consumer that stopped
    // listening is a stopped turn, and the call is not sent.
    const started = await this.#channel.push({
      type: "step.start",
      callId: id,
      name,
      count: this.#count,
    });
    if (!started) throw new ModelCanceledError();
    return await this.#run({ id, name, input: read });
  }

  async #run(call: ProviderToolCall): Promise<GateOutcome> {
    const { signal } = this.#options;
    try {
      const outcome = await this.#options.executeTool(call, signal);
      void this.#channel.push({
        type: "step.end",
        callId: call.id,
        outcome: outcome.ok ? "done" : "refused",
        sentence: outcome.ok ? "" : sentenceOfOutcome(outcome.text),
      });
      return { ...outcome, failed: false };
    } catch (error) {
      if (signal.aborted) throw error;
      void this.#channel.push({
        type: "step.end",
        callId: call.id,
        outcome: "failed",
        sentence: FAILED_CALL_SENTENCE,
      });
      return { ok: false, text: FAILED_CALL_SENTENCE, failed: true };
    }
  }
}

/**
 * Our messages as the SDK's. A call goes back to the model as the input we read.
 */
function modelMessagesOf(messages: readonly ProviderMessage[]): ModelMessage[] {
  return messages.filter((message) => message.role !== "system").map((message): ModelMessage => {
    // Each role maps to the SDK message of the same name; the system's words go in `instructions`.
    switch (message.role) {
      case "user":
        return { role: "user", content: message.text };
      case "assistant":
        return {
          role: "assistant",
          content: [
            ...(message.text === "" ? [] : [{ type: "text" as const, text: message.text }]),
            ...message.toolCalls.map((call) => ({
              type: "tool-call" as const,
              toolCallId: call.id,
              toolName: call.name,
              input: call.input,
            })),
          ],
        };
      case "tool":
        return {
          role: "tool",
          content: [{
            type: "tool-result",
            toolCallId: message.toolCallId,
            toolName: message.toolName,
            output: { type: "text", value: message.text },
          }],
        };
    }
  });
}

/**
 * The system messages as the SDK's instructions: it refuses a system message among the others.
 */
function instructionsFor(messages: readonly ProviderMessage[]): { instructions?: string } {
  const words = messages.flatMap((message) => message.role === "system" ? [message.text] : []);
  return words.length === 0 ? {} : { instructions: words.join("\n\n") };
}

/**
 * The tools offered, each running through the gate. The model reads a result as its text.
 */
function toolsOf(tools: readonly ProviderTool[], gate: CallGate): ToolSet {
  const set: ToolSet = {};
  for (const offered of tools) {
    set[offered.name] = tool({
      description: offered.description,
      inputSchema: jsonSchema({ ...offered.inputSchema }),
      execute: (input, context) => gate.run(context.toolCallId, offered.name, input),
      toModelOutput: ({ output }) => ({ type: "text", value: output.text }),
    });
  }
  return set;
}

/**
 * What the stream says so far, for the end event.
 */
interface TurnState {
  steps: number;
  lastFinish: string | null;
  callsInStep: number;
  lastStepHadCalls: boolean;
  failure: unknown;
  /**
   * The ids of the calls whose input did not read, so their refusal says so.
   */
  readonly unreadable: Set<string>;
}

/**
 * A call id as it is passed on: the model's own when it is plain and bounded, otherwise empty.
 */
function plainId(id: string): string {
  return TOOL_CALL_ID_PATTERN.test(id) ? id : "";
}

/**
 * The turn events of one part of the SDK's stream. A call's start and end come from the gate, so a
 * call that never runs (a stopped turn, a cut reply) has neither; only a call the SDK itself refused,
 * an unknown tool or input that did not read, is ended here, with no start and no word of its own.
 */
function eventsOfPart(
  part: TextStreamPart<ToolSet>,
  state: TurnState,
  stopped: boolean,
): TurnEvent[] {
  switch (part.type) {
    case "text-delta":
      return part.text === "" ? [] : [{ type: "text", text: part.text }];
    case "start-step":
      state.callsInStep = 0;
      return [];
    case "tool-call":
      state.callsInStep += 1;
      // The SDK's tool error carries only the words of the failure, so a call whose input did not read
      // (cut at the length limit, or not JSON) is noted here, where the call still holds its error.
      if (part.invalid === true && InvalidToolInputError.isInstance(part.error)) {
        state.unreadable.add(part.toolCallId);
      }
      return [];
    case "tool-error":
      // A stop that reached a waiting call is not a refusal.
      if (stopped) return [];
      return [{
        type: "step.end",
        callId: plainId(part.toolCallId),
        outcome: "refused",
        sentence: state.unreadable.has(part.toolCallId)
          ? UNREADABLE_CALL_SENTENCE
          : REFUSED_CALL_SENTENCE,
      }];
    case "finish-step":
      state.steps += 1;
      state.lastFinish = part.finishReason;
      state.lastStepHadCalls = state.callsInStep > 0;
      return [];
    case "error":
      state.failure = part.error;
      return [];
    default:
      return [];
  }
}

/**
 * The end event: how the stream stopped.
 */
function endOf(options: TurnOptions, state: TurnState, maxSteps: number): TurnEvent {
  const typed = state.failure === undefined
    ? null
    : toNotoriousError(mapSdkFailure(state.failure), "agent");
  if (options.signal.aborted || (typed !== null && isNotoriousError(typed, "model.canceled"))) {
    return { type: "end", outcome: "stopped" };
  }
  if (typed !== null) return { type: "end", outcome: "failed", error: typed };
  // The last allowed step still asked for calls and they ran, whatever finish word the server used.
  const ran = state.lastFinish === "tool-calls" || state.lastFinish === "stop";
  if (state.lastStepHadCalls && ran && state.steps >= maxSteps) {
    return { type: "end", outcome: "step-limit" };
  }
  if (state.lastFinish === "length" || state.lastFinish === "content-filter") {
    return {
      type: "end",
      outcome: "answered",
      truncated: state.lastFinish === "length" ? "length" : "filtered",
    };
  }
  return { type: "end", outcome: "answered" };
}

/**
 * The events waiting in the channel, each told it was delivered once the consumer has come back for
 * the next item, which is after it has handled this one.
 */
function* gateEventsOf(channel: EventChannel): Generator<{ readonly gate: TurnEvent }> {
  for (const waiting of channel.take()) {
    yield { gate: waiting.event };
    waiting.settle(true);
  }
}

/**
 * The SDK's parts with the gate's events given in the order they happened: each is passed on as soon
 * as it is waiting, even while the stream has nothing new.
 */
async function* withGateEvents<T>(
  source: AsyncIterable<T>,
  channel: EventChannel,
): AsyncGenerator<T | { readonly gate: TurnEvent }> {
  const iterator = source[Symbol.asyncIterator]();
  try {
    let next = iterator.next();
    for (;;) {
      yield* gateEventsOf(channel);
      const raced = await Promise.race([next, channel.arrival()]);
      if (raced === "arrived") continue;
      if (raced.done === true) break;
      yield raced.value;
      next = iterator.next();
    }
    yield* gateEventsOf(channel);
  } finally {
    channel.release();
    await iterator.return?.();
  }
}

/**
 * Stops the turn when the model's last request ended at its length limit: the reply is cut, any call
 * in it is only a part of one, and asking again would only spend the same limit a second time.
 */
function endsAtLength(
  options: { readonly steps: ReadonlyArray<{ readonly finishReason: string }> },
): boolean {
  return options.steps.at(-1)?.finishReason === "length";
}

/**
 * Runs a turn. Never throws: the last event is always an `end`.
 */
export async function* runTurn(options: TurnOptions): AsyncGenerator<TurnEvent> {
  const maxSteps = options.maxSteps ?? MAX_TURN_STEPS;
  const state: TurnState = {
    steps: 0,
    lastFinish: null,
    callsInStep: 0,
    lastStepHadCalls: false,
    failure: undefined,
    unreadable: new Set(),
  };
  const channel = new EventChannel();
  const gate = new CallGate(options, channel);
  try {
    // Stop before the first request asks for nothing.
    if (options.signal.aborted) throw new ModelCanceledError();
    const result = streamText({
      model: options.model.model,
      ...instructionsFor(options.messages),
      messages: modelMessagesOf(options.messages),
      tools: toolsOf(options.tools, gate),
      stopWhen: [isStepCount(maxSteps), endsAtLength],
      prepareStep: () => {
        gate.newStep();
        return undefined;
      },
      abortSignal: options.signal,
      // Nothing is reported anywhere (ADR-0532): no telemetry integration is registered, and it is off.
      telemetry: { isEnabled: false },
      // One request per step: a retry is a second request the person did not ask for.
      maxRetries: 0,
      onError: () => undefined,
    });
    const waiting = options.waitingAfterMilliseconds ?? 3000;
    for await (const item of withGateEvents(withWaiting(result.fullStream, waiting), channel)) {
      for (const notice of options.model.takeNotices()) yield { type: "notice", notice };
      if ("gate" in item) yield item.gate;
      else if (item.type === "waiting") yield item;
      else yield* eventsOfPart(item, state, options.signal.aborted);
    }
    for (const notice of options.model.takeNotices()) yield { type: "notice", notice };
    yield endOf(options, state, maxSteps);
  } catch (error) {
    const typed = toNotoriousError(mapSdkFailure(error), "agent");
    const stopped = options.signal.aborted || isNotoriousError(typed, "model.canceled");
    yield stopped
      ? { type: "end", outcome: "stopped" }
      : { type: "end", outcome: "failed", error: typed };
  }
}
