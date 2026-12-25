/**
 * @module
 * The chat with the built-in agent, whose model answers what a scenario says (#4286). The model
 * stands where the app's model worker does, so everything around it is the real one: the turn, the
 * card that asks before a change, the write, and Undo on the turn. Nothing reaches a network.
 *
 * ```mermaid
 * flowchart LR
 *   STEP["a step"] -->|"willRun(command, input)"| CHAT["ScriptedChat"]
 *   CHAT -->|"question, Allow once"| PAGE["the page"]
 *   PAGE --> CORE["the core's turn"]
 *   CORE -->|"complete"| CHAT
 * ```
 */
import {
  CALL_TOOL,
  type ModelCall,
  type ModelOutcome,
  type ModelSource,
  turnsFromComplete,
} from "@notorious/core";
import { toolName } from "@notorious/commands";
import type { HandsPlace } from "../runner/hands.ts";

/**
 * The provider and the model the agent is set to. The address is this computer's, so it needs no
 * key, and nothing listens there: the core asks the scripted model instead.
 */
const PROVIDER = { kind: "local", address: "http://127.0.0.1:9/v1" };
const MODEL = "scripted-model";

/**
 * How long a step waits for the chat to offer what it clicks.
 */
const OFFERED_MS = 30_000;

/**
 * The chat a person has with the agent, and the model that answers in it.
 */
export class ScriptedChat {
  readonly #place: HandsPlace;
  readonly #answers: ModelOutcome[] = [];
  readonly #models: ModelSource;

  /**
   * Makes the chat of the scenario at `place`, with no model set until `isSetUp`.
   */
  constructor(place: HandsPlace) {
    this.#place = place;
    const source = {
      available: true,
      complete: (_call: ModelCall) =>
        Promise.resolve(this.#answers.shift() ?? { ok: true, text: "Done." } as const),
    };
    this.#models = { ...source, turns: turnsFromComplete(source) };
  }

  /**
   * Starts the core with the scripted model and sets the built-in agent to it, then opens the app
   * again, as a person who set the agent up earlier finds it.
   */
  async isSetUp(): Promise<void> {
    await this.#place.coreStartsWith({ models: this.#models });
    const core = this.#place.core();
    await core.runCommand("app.provider.add", PROVIDER);
    const added = (await core.snapshot()).providers.find((one) => one.address === PROVIDER.address);
    const model = { provider: added?.id, model: MODEL };
    await core.runCommand("app.model.favorite", model);
    await core.runCommand("app.agent.model.set", model);
    if (this.#place.kind === "window") await this.#place.opensWindow();
  }

  /**
   * Has the model answer the next question by asking for `command` with `input` on the board.
   */
  willRun(command: string, input: Record<string, unknown>): void {
    const args = { ...input, board: this.#place.world.board };
    this.#answers.push({
      ok: true,
      text: "",
      calls: [{
        id: `call${this.#answers.length}`,
        name: CALL_TOOL,
        arguments: JSON.stringify({ name: toolName(command), arguments: args }),
      }],
    });
  }

  /**
   * Asks the agent `question` in the chat, and allows the one change it asks for.
   */
  async asksAndAllows(question: string): Promise<void> {
    const { page } = this.#place.window();
    const click = { timeout: OFFERED_MS };
    await page.getByRole("textbox", { name: "Ask the board agent", exact: true }).click(click);
    await page.keyboard.type(question);
    await page.getByRole("button", { name: "Send", exact: true }).click(click);
    // The card slides up as it comes, and a click waits until its button is still.
    await page.getByRole("button", { name: "Allow once", exact: true }).click(click);
  }

  /**
   * Presses Undo on the agent's turn, once the turn is over and offers it. The board has an Undo of
   * its own, so this one is found inside the turn.
   */
  async undoesTurn(): Promise<void> {
    const { page } = this.#place.window();
    await page.locator("[data-turn-action='undo'] button").click({ timeout: OFFERED_MS });
  }
}
