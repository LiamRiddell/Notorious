/**
 * @module
 * What the shell host does for the core's models (ADR-0213, ADR-0536): answers a one-shot question
 * (`model.complete`) with the outcome of a model worker, and runs a chat turn (`turn.start`) in a
 * stream worker, carrying each report of the turn back to the core and the core's answers to the
 * calls the model asks for and its Stop to the turn. The host never calls a model itself: the
 * source it holds starts a fenced worker for each. A turn the core names that is not running (it
 * ended already) is ignored, and a host whose models cannot run a turn ends the core's turn at
 * once as unreachable, so the core is never left waiting.
 */
import {
  type HostMessage,
  type ModelSource,
  replyWith,
  type TurnCall,
  type TurnHandle,
  type TurnReport,
  UNREACHABLE_DISCOVERY,
  type WorkerMessage,
} from "@notorious/core";

/**
 * The messages of a one-shot question.
 */
type Complete = Extract<WorkerMessage, { type: "model.complete" }>;

/**
 * The message of a discovery of a provider's models.
 */
type Discover = Extract<WorkerMessage, { type: "model.discover" }>;

/**
 * The messages of a chat turn.
 */
export type TurnMessage = Extract<
  WorkerMessage,
  { type: "turn.start" | "turn.tool" | "turn.stop" }
>;

/**
 * The host's models for the core, and the turns it has running.
 */
export class ModelRelay {
  readonly #models: ModelSource;
  readonly #send: (message: HostMessage) => void;
  readonly #running = new Map<number, TurnHandle>();
  /**
   * Which core the running turns belong to: it changes when the core's worker ends, so a turn of
   * an earlier core never reports into a later one whose turn ids start again.
   */
  #epoch = 0;

  constructor(models: ModelSource, send: (message: HostMessage) => void) {
    this.#models = models;
    this.#send = send;
  }

  /**
   * Asks a model for the core and answers with its outcome. The outcome holds the reply or one
   * fixed reason, never the key or the address.
   */
  async #complete(message: Complete): Promise<void> {
    const { id, endpoint, model, key, messages, tools } = message;
    const call = { endpoint, model, key, messages, ...(tools === undefined ? {} : { tools }) };
    const outcome = await this.#models.complete(call);
    this.#send(replyWith(id, outcome));
  }

  /**
   * Asks a provider for its models for the core and answers with the list or the one reason there
   * is none, never the key or the address. A host whose models cannot discover answers that the
   * provider is unreachable, so the core never waits on it.
   */
  async #discover(message: Discover): Promise<void> {
    const { id, endpoint, kind, key } = message;
    const found = await (this.#models.discover?.({ endpoint, kind, key }) ??
      Promise.resolve(UNREACHABLE_DISCOVERY));
    this.#send(replyWith(id, found));
  }

  /**
   * Acts on a message of the core's about a model: a one-shot question, a discovery, or a chat
   * turn to start, answer a call of or stop.
   */
  handle(message: Complete | Discover | TurnMessage): void {
    if (message.type === "model.complete") {
      void this.#complete(message);
      return;
    }
    if (message.type === "model.discover") {
      void this.#discover(message);
      return;
    }
    if (message.type === "turn.start") return this.#start(message);
    const running = this.#running.get(message.turn);
    if (message.type === "turn.tool") running?.answer(message.callId, message.ok, message.text);
    else running?.stop();
  }

  /**
   * Stops every running turn and forgets it, as the core's worker ending does: each turn's worker
   * is told to stop and nothing it says afterward reaches the core that replaces this one.
   */
  stopAll(): void {
    this.#epoch += 1;
    const running = [...this.#running.values()];
    this.#running.clear();
    for (const turn of running) turn.stop();
  }

  /**
   * Runs the core's turn on the host's source and reports what it does under the turn's id.
   */
  #start(message: Extract<TurnMessage, { type: "turn.start" }>): void {
    const { id } = message;
    const call: TurnCall = {
      shape: message.shape,
      endpoint: message.endpoint,
      model: message.model,
      key: message.key,
      messages: message.messages,
      tools: message.tools,
    };
    const epoch = this.#epoch;
    const report = (outcome: TurnReport) => {
      if (epoch !== this.#epoch) return;
      this.#send({ type: "turn.report", turn: id, report: outcome });
      if (outcome.kind === "ended") this.#running.delete(id);
    };
    const turns = this.#models.turns;
    // A host whose models cannot run a turn ends it at once, so the core never waits on it.
    if (turns === undefined) {
      report({ kind: "ended", outcome: "failed", code: "model.unreachable" });
    } else this.#running.set(id, turns.start(call, report));
  }
}
