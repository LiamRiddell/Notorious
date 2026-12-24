/**
 * @module
 * A model provider that takes as long to answer as a scenario says (#4247). It stands where the
 * app's model worker does, so the core asks it as it asks a real one and nothing reaches a
 * network. Until a scenario turns it on, no model can be reached.
 */
import type { Discovery } from "@notorious/ai-providers/discovery";
import { type DiscoverCall, type ModelSource, NO_MODEL_SOURCE } from "@notorious/core";

/**
 * The provider, which a scenario turns on and lets answer.
 */
export class SlowProvider implements ModelSource {
  readonly complete = NO_MODEL_SOURCE.complete;
  readonly #answer = Promise.withResolvers<void>();
  readonly #keys: (string | null)[] = [];
  #on = false;

  /**
   * Whether a model can be reached: once a scenario has a provider.
   */
  get available(): boolean {
    return this.#on;
  }

  /**
   * The key of each question the provider was asked, in order.
   */
  get keys(): readonly (string | null)[] {
    return this.#keys;
  }

  /**
   * Puts the provider within reach.
   */
  turnsOn(): void {
    this.#on = true;
  }

  /**
   * Answers what it was asked and whatever it is asked after.
   */
  answers(): void {
    this.#answer.resolve();
  }

  /**
   * Its one model, once it answers.
   */
  async discover(call: DiscoverCall): Promise<Discovery> {
    this.#keys.push(call.key);
    await this.#answer.promise;
    return { offered: true, models: ["slow-model"], truncated: false };
  }
}
