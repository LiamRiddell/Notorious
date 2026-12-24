/**
 * @module
 * A model provider that takes as long to answer as a scenario says (#4247). It stands where the
 * app's model worker does, so the core asks it as it asks a real one and nothing reaches a
 * network. No model can be reached until a scenario puts this one within reach.
 */
import type { Discovery } from "@notorious/ai-providers/discovery";
import { type DiscoverCall, type ModelSource, NO_MODEL_SOURCE } from "@notorious/core";
import type { HandsPlace } from "../runner/hands.ts";

/**
 * The provider, which a scenario puts within reach and lets answer.
 */
export class SlowModel implements ModelSource {
  readonly available = true;
  readonly complete = NO_MODEL_SOURCE.complete;
  readonly #place: HandsPlace;
  readonly #answer = Promise.withResolvers<void>();
  readonly #keys: (string | null)[] = [];

  /**
   * Makes the provider of the scenario at `place`, out of reach until `isWithinReach`.
   */
  constructor(place: HandsPlace) {
    this.#place = place;
  }

  /**
   * The key of each question the provider was asked, in order.
   */
  get keys(): readonly (string | null)[] {
    return this.#keys;
  }

  /**
   * Starts the core with this provider as the one it asks.
   */
  async isWithinReach(): Promise<void> {
    await this.#place.coreStartsWith({ models: this });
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
