/**
 * @module
 * Stand-ins for the AI agent plugin's app commands (the provider commands, `app.model.favorite`, `app.agent.model.set`, `app.keys.unlock`,
 * `app.agent.run` and `app.agent.run.stop`), which its package declares and the app composes
 * (`@notorious/plugin-ai-agent`, ADR-0382). No package under `packages/` imports a plugin package,
 * so the gateway's tests hand their registry these, made from the inputs the core owns; the core's
 * answer to each is the core's, and the plugin's own commands are tested in its package and
 * through the app's composition.
 */
import {
  AGENT_RUN_ANSWER_INPUT,
  AGENT_RUN_INPUT,
  AGENT_TURN_INPUT,
  type AppCommand,
  type CommandPlugin,
  type CommandRegistry,
  createRegistry,
  KEYS_UNLOCK_INPUT,
  object,
} from "@notorious/commands";
import {
  ADD_PROVIDER,
  AGENT_MODEL_SET_INPUT,
  MODEL_FAVORITE_INPUT,
  PROVIDER_INPUT,
  PROVIDER_KEY_REPLACE_INPUT,
  PROVIDER_MODELS_INPUT,
  PROVIDER_RENAME_INPUT,
  TRY_PROVIDER,
} from "@notorious/protocol/providers";

/**
 * One app command that reads `input`.
 */
function app(name: string, input: AppCommand["input"], effect: "read" | "write"): AppCommand {
  return { kind: "app", name, title: name, description: name, effect, input };
}

/**
 * The AI agent plugin's app commands, as the core reads them.
 */
export const AI_AGENT_STAND_INS: CommandPlugin = Object.freeze({
  plugin: "aiAgent",
  commands: Object.freeze([
    app("app.provider.add", ADD_PROVIDER, "write"),
    app("app.provider.try", TRY_PROVIDER, "read"),
    app("app.provider.models", PROVIDER_MODELS_INPUT, "read"),
    app("app.provider.test", PROVIDER_INPUT, "write"),
    app("app.provider.refresh", PROVIDER_INPUT, "write"),
    app("app.provider.rename", PROVIDER_RENAME_INPUT, "write"),
    app("app.provider.remove", PROVIDER_INPUT, "write"),
    app("app.provider.key.replace", PROVIDER_KEY_REPLACE_INPUT, "write"),
    app("app.model.favorite", MODEL_FAVORITE_INPUT, "write"),
    app("app.agent.model.set", AGENT_MODEL_SET_INPUT, "write"),
    app("app.keys.unlock", KEYS_UNLOCK_INPUT, "write"),
    app("app.agent.run", AGENT_RUN_INPUT, "write"),
    app("app.agent.run.stop", object({}), "write"),
    app("app.agent.run.answer", AGENT_RUN_ANSWER_INPUT, "write"),
    app("app.agent.turn.undo", AGENT_TURN_INPUT, "write"),
    app("app.agent.turn.redo", AGENT_TURN_INPUT, "write"),
  ]),
});

/**
 * A registry of every shared command and the stand-ins, every plugin on.
 */
export function aiAgentRegistry(): CommandRegistry {
  return createRegistry([AI_AGENT_STAND_INS]);
}
