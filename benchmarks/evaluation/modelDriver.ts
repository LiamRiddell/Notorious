/**
 * @module
 * The model driver seam of the Code Mode evaluation (#1772, ADR-0413 decision 19). The evaluation
 * runs the built-in agent's run loop against a model, and the loop asks a `ModelSource`; this
 * module puts a small interface of our own in front of whatever answers it. A `ModelDriver` is
 * one model: one call in, one outcome and the tokens it cost out. The harness never learns where
 * the model lives or how its key is read, so the same suite runs against the owner's model (the
 * entry point wires that one), against a scripted driver in tests and against any other driver
 * later, and a driver is the only code that ever holds a key.
 *
 * ```mermaid
 * flowchart LR
 *   LOOP["runAgent: the built-in agent's loop"] -->|"ModelSource.complete"| METER["MeteredSource"]
 *   METER -->|"ModelDriver.complete"| DRIVER{{"ModelDriver"}}
 *   DRIVER --> OWNER["The owner's model"]
 *   DRIVER --> SCRIPT["A scripted driver, in tests"]
 *   DRIVER -->|"outcome and tokens"| METER
 *   METER -->|"outcome"| LOOP
 *   METER -->|"turns, tokens, peak context"| RUN["The run's record"]
 * ```
 */
import type { ModelCall, ModelOutcome, ModelSource } from "@notorious/core";

/**
 * About how many characters make one token, for the estimate used when a provider reports none.
 */
export const CHARACTERS_PER_TOKEN = 3.6;

/**
 * The tokens one call cost: what the provider's own usage fields said, or an estimate from the
 * characters sent and received when it said nothing (`estimated` then true).
 */
export interface TokenUsage {
  readonly input: number;
  readonly output: number;
  readonly estimated: boolean;
}

/**
 * One answer of a driver: the outcome the loop reads and what it cost.
 */
export interface ModelTurn {
  readonly outcome: ModelOutcome;
  readonly usage: TokenUsage;
}

/**
 * One model, as the evaluation asks it. A driver never rejects: a model that cannot be reached is
 * an outcome that says so. Its `provider` and `model` are the only facts about it a report keeps;
 * neither holds an address or a key.
 */
export interface ModelDriver {
  /**
   * The provider's kind, for the report.
   */
  readonly provider: string;
  /**
   * The model's id at its provider, for the report.
   */
  readonly model: string;
  /**
   * Asks the model once.
   */
  complete(call: ModelCall): Promise<ModelTurn>;
  /**
   * Whether `text` holds anything the driver keeps secret, such as its key, so a report can be
   * checked without the harness ever holding the secret. A driver with no secret leaves it out.
   */
  leaks?(text: string): boolean;
}

/**
 * The tokens `call` and its `outcome` would cost at CHARACTERS_PER_TOKEN, for a driver whose
 * provider reports no usage. The key and the address are not part of what is counted.
 */
export function estimateUsage(call: ModelCall, outcome: ModelOutcome): TokenUsage {
  const sent = JSON.stringify({ messages: call.messages, tools: call.tools ?? [] }).length;
  const received = outcome.ok
    ? outcome.text.length + JSON.stringify(outcome.calls ?? []).length
    : outcome.reason.length;
  return {
    input: Math.ceil(sent / CHARACTERS_PER_TOKEN),
    output: Math.ceil(received / CHARACTERS_PER_TOKEN),
    estimated: true,
  };
}

/**
 * What a run asked of the model, added up.
 */
export interface Metering {
  /**
   * How many times the model was asked.
   */
  readonly turns: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /**
   * The most input tokens one request carried: the conversation at its longest.
   */
  readonly peakContext: number;
  /**
   * Whether any turn's tokens were estimated rather than reported.
   */
  readonly estimated: boolean;
}

/**
 * A model source that asks a driver and keeps what each call cost. One source serves one run at
 * a time: `begin` starts a fresh count and `finish` reads it.
 */
export class MeteredSource implements ModelSource {
  readonly available = true;
  readonly #driver: ModelDriver;
  #turns = 0;
  #input = 0;
  #output = 0;
  #peak = 0;
  #estimated = false;

  constructor(driver: ModelDriver) {
    this.#driver = driver;
  }

  /**
   * Starts counting a new run.
   */
  begin(): void {
    this.#turns = 0;
    this.#input = 0;
    this.#output = 0;
    this.#peak = 0;
    this.#estimated = false;
  }

  /**
   * What the run since `begin` asked of the model.
   */
  finish(): Metering {
    return {
      turns: this.#turns,
      inputTokens: this.#input,
      outputTokens: this.#output,
      peakContext: this.#peak,
      estimated: this.#estimated,
    };
  }

  async complete(call: ModelCall): Promise<ModelOutcome> {
    const turn = await this.#driver.complete(call);
    this.#turns += 1;
    this.#input += turn.usage.input;
    this.#output += turn.usage.output;
    this.#peak = Math.max(this.#peak, turn.usage.input);
    this.#estimated = this.#estimated || turn.usage.estimated;
    return turn.outcome;
  }
}

/**
 * What a scripted driver is asked to answer: the call and how many calls came before it.
 */
export type ScriptStep = (call: ModelCall, turn: number) => ModelOutcome;

/**
 * A driver that answers from a function, for tests and for proving each task can be done. Its
 * usage is estimated, since there is no provider to report one.
 */
export class ScriptedDriver implements ModelDriver {
  readonly provider = "scripted";
  readonly model: string;
  readonly #step: ScriptStep;
  #turn = 0;

  constructor(step: ScriptStep, model = "scripted") {
    this.#step = step;
    this.model = model;
  }

  complete(call: ModelCall): Promise<ModelTurn> {
    const outcome = this.#step(call, this.#turn);
    this.#turn += 1;
    return Promise.resolve({ outcome, usage: estimateUsage(call, outcome) });
  }
}
