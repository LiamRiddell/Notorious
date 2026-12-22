/**
 * @module
 * The core's answers to the provider commands (ADR-0539 decision 7): `app.provider.add`,
 * `rename`, `remove` and `key.replace`, `app.model.favorite` and `app.agent.model.set`. Each is
 * the person's alone: the AI agent plugin declares them with no offer to any agent, because setting
 * up a provider takes a key and choosing a model decides what the person's key is spent on. A key
 * arrives once in a command's input and goes to the key store; nothing a command answers holds it.
 *
 * The caller has waited for the model setup to be ready (the migration of the models added before
 * providers); each command changes the setup and answers true; the caller answers the app snapshot, which lists
 * the providers with `keyed` and the ends of the key and never a key.
 *
 * ```mermaid
 * flowchart LR
 *   CMD["app.provider.*, app.model.favorite, app.agent.model.set"] --> READY["setup ready"]
 *   READY --> STORE["ProviderStore, ModelChoices"]
 *   STORE --> SNAP["the app snapshot: no key"]
 * ```
 */
import {
  ADD_PROVIDER,
  AGENT_MODEL_SET_INPUT,
  MODEL_FAVORITE_INPUT,
  PROVIDER_INPUT,
  PROVIDER_KEY_REPLACE_INPUT,
  PROVIDER_RENAME_INPUT,
} from "@notorious/protocol/providers";
import type { ModelSetup } from "./modelSetup.ts";

/**
 * The names of the commands this answers.
 */
export const PROVIDER_SETUP_COMMANDS: ReadonlySet<string> = new Set([
  "app.provider.add",
  "app.provider.rename",
  "app.provider.remove",
  "app.provider.key.replace",
  "app.model.favorite",
  "app.agent.model.set",
]);

/**
 * Runs the command `name` with `input` (read here against its schema, so a hostile field is
 * refused whatever the caller did) on the setup. Answers true when it ran; a refusal is thrown as
 * a typed error whose message holds no key.
 */
export async function runSetupCommand(
  name: string,
  input: unknown,
  setup: ModelSetup,
): Promise<boolean> {
  // Each case reads its own input against its schema before it touches the setup.
  switch (name) {
    case "app.provider.add": {
      const read = ADD_PROVIDER.read(input, "input");
      await setup.providers.add(read);
      return true;
    }
    case "app.provider.rename": {
      const read = PROVIDER_RENAME_INPUT.read(input, "input");
      await setup.providers.rename(read.provider, read.label);
      return true;
    }
    case "app.provider.remove": {
      await setup.providers.remove(PROVIDER_INPUT.read(input, "input").provider);
      return true;
    }
    case "app.provider.key.replace": {
      const read = PROVIDER_KEY_REPLACE_INPUT.read(input, "input");
      await setup.providers.replaceKey(read.provider, read.key);
      return true;
    }
    case "app.model.favorite":
      await setup.favorite(MODEL_FAVORITE_INPUT.read(input, "input"));
      return true;
    case "app.agent.model.set":
      await setup.setAgentModel(AGENT_MODEL_SET_INPUT.read(input, "input"));
      return true;
    default:
      return false;
  }
}
