/**
 * @module
 * The AI agent plugin's commands (ADR-0382): the built-in agent's and its providers'. The app
 * commands the core answers set up, try, test, refresh, rename and remove a provider, replace its
 * key, keep a favorite model and set an agent's model (ADR-0539, replacing the six `app.model.*`
 * commands of #926, #1440 and ADR-0207), unlock the file the model keys are kept in (#1462,
 * ADR-0352), and ask the
 * built-in agent and stop its runs (#107, #1441, ADR-0213, ADR-0337, ADR-0536). The view commands the
 * page runs are the agent chat's (`chatCommands.ts`); the Ask an agent bar's and the Thread view's
 * left with the chat (ADR-0525). They are data only, read by the core, its MCP gateway and the page alike, so this
 * file imports nothing but the command interface and the protocol. The inputs the core's answer
 * reads are the core's (`@notorious/commands`), as the model keys, the key store, the model
 * worker and the agent run are; none of these commands takes an agent's call, since each spends
 * or holds the person's own key.
 */
import {
  AGENT_RUN_ANSWER_INPUT,
  AGENT_RUN_INPUT,
  AGENT_TURN_INPUT,
  type AppCommand,
  type CommandPlugin,
  KEYS_UNLOCK_INPUT,
  object,
  type Schema,
} from "@notorious/commands";
import { CHAT_VIEW_COMMANDS } from "./chatCommands.ts";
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

const NOTHING = object({});

/**
 * Builds one of the app commands the core answers.
 */
function app<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  effect: "read" | "write",
): AppCommand<Input> {
  return { kind: "app", name, title, description, effect, input };
}

/**
 * Setting up, trying, testing, refreshing, renaming and removing a provider, keeping a favorite
 * model and setting an agent's model, in the order the tool list would show them (ADR-0539
 * decision 7). None is offered to any agent: setting up a provider takes a key, a test or a
 * refresh spends or reaches the person's own provider, and choosing a model decides what the
 * person's key is spent on.
 */
const PROVIDER_COMMANDS: readonly AppCommand[] = [
  app(
    "app.provider.add",
    "Set up a provider",
    "Sets up a provider once, with one credential for all its models: a kind, its address and, " +
      "for a kind that needs one, the person's own key (ADR-0539). The key is kept on this " +
      "device outside the vault and is never sent back, logged, synced or exported. A second " +
      "provider of one kind at one address is refused. It takes a secret, so no agent is " +
      "offered it and it is not an MCP tool.",
    ADD_PROVIDER,
    "write",
  ),
  app(
    "app.provider.try",
    "Test a provider before setting it up",
    "Asks a provider as typed into setup for its models, with the key typed there, and answers " +
      "whether it listed any, how many and whether the list was cut (ADR-0539 decision 3). " +
      "Nothing is kept: the key is used for the one call and dropped. It takes a secret.",
    TRY_PROVIDER,
    "read",
  ),
  app(
    "app.provider.models",
    "Read a provider's models",
    "Reads the last good list of the models a provider offers, or of every provider's, as names " +
      "only. With refresh set, a provider whose list is none or older than ten minutes is asked " +
      "again first, which opening the model menu does (ADR-0539 decision 3). The person's own " +
      "menu reads it, so no agent is offered it.",
    PROVIDER_MODELS_INPUT,
    "read",
  ),
  app(
    "app.provider.test",
    "Test a provider",
    "Asks a provider the person set up for its models, with the key kept on this device, " +
      "through the model worker fenced to that provider's one host, and keeps the last good list. " +
      "Answers whether it listed any, how many and whether the list was cut. It uses the " +
      "person's own key.",
    PROVIDER_INPUT,
    "write",
  ),
  app(
    "app.provider.refresh",
    "Refresh a provider's models",
    "Asks a provider for its models again and keeps the new list when it is a good one; a list " +
      "that cannot be read leaves the last good list in place. The person's alone.",
    PROVIDER_INPUT,
    "write",
  ),
  app(
    "app.provider.rename",
    "Rename a provider",
    "Gives a provider a name of the person's own, shown in place of its kind's name. Left out, " +
      "the kind's name is shown again.",
    PROVIDER_RENAME_INPUT,
    "write",
  ),
  app(
    "app.provider.remove",
    "Remove a provider",
    "Removes a provider and deletes its key, its model list, its favorites and its recents from " +
      "this device; an agent set to one of its models is disabled. The person's alone.",
    PROVIDER_INPUT,
    "write",
  ),
  app(
    "app.provider.key.replace",
    "Replace a provider's key",
    "Replaces the key kept for a provider. The new key is kept before the old one is let go, so a " +
      "refusal leaves the provider as it was. It takes a secret, so it is the person's alone and " +
      "is not an MCP tool.",
    PROVIDER_KEY_REPLACE_INPUT,
    "write",
  ),
  app(
    "app.model.favorite",
    "Keep a model as a favorite",
    "Keeps a model of a provider as a favorite, with a name of the person's own if given, or " +
      "lets it go. Kept in this device's app state.",
    MODEL_FAVORITE_INPUT,
    "write",
  ),
  app(
    "app.agent.model.set",
    "Set an agent's model",
    "Sets the model an agent uses, as a reference to a provider and the model's id as that " +
      "provider lists it. The built-in agent when no agent is named. The person's alone: it " +
      "decides what the person's key is spent on.",
    AGENT_MODEL_SET_INPUT,
    "write",
  ),
];

/**
 * Unlocking the model keys' file, and asking the built-in agent and stopping it.
 */
const AGENT_COMMANDS: readonly AppCommand[] = [
  app(
    "app.keys.unlock",
    "Unlock the file the model keys are kept in",
    "Opens the encrypted file the keys of the models are kept in, on a Linux " +
      "computer with no running keyring, with the person's passphrase, or makes the file with " +
      "that passphrase the first time (#1462, ADR-0352). A passphrase that does not open the " +
      "file is refused by name and nothing is changed. The passphrase is a secret, so this is " +
      "the person's alone and is not an MCP tool.",
    KEYS_UNLOCK_INPUT,
    "write",
  ),
  app(
    "app.agent.run",
    "Ask the built-in agent",
    "Asks one of the models the person added a question about the blocks they " +
      "selected, and answers its reply, or the one sentence saying why there is none (#107, " +
      "ADR-0213). The model acts as an agent session of the core (#1441, ADR-0337): under its " +
      "own name with the built-in mark, in its own thread, with the board asked about as its " +
      "scope, and through the same registered commands, schemas, locks and refusals as an MCP " +
      "agent. The question, every refused call and the end (the reply, a provider's failure, " +
      "Stop or the step cap) are kept in that thread. The turn runs in a worker fenced to the " +
      "model's one host (ADR-0536), with `history` (the chat's earlier messages, at most 20) " +
      "given to the model so a follow up makes sense, and the answer's `code` names the typed " +
      "error a failed turn ended with. The chat's Send (`app.chat.send`) runs it. It spends " +
      "the person's own key, so it is theirs alone and is not offered to agents.",
    AGENT_RUN_INPUT,
    "write",
  ),
  app(
    "app.agent.run.stop",
    "Stop the built-in agent's run",
    "Stops the built-in agent's runs this window asked for in the core (#1441, " +
      "ADR-0337): each ends at its next step and says so in its thread, and what it did is " +
      "kept. Answers how many were stopped. The chat's Stop (`app.chat.stop`) runs it. The " +
      "person's alone, like asking.",
    NOTHING,
    "write",
  ),
];

/**
 * Answering the agent's approval card and undoing or redoing a turn (agent chat step 10, ADR-0541,
 * ADR-0542). Each is the person's decision, so no agent is offered any of them: an app command is
 * never an MCP tool, and the registry's tool list is checked for these names.
 */
const TURN_COMMANDS: readonly AppCommand[] = [
  app(
    "app.agent.run.answer",
    "Answer the agent's approval card",
    "Answers the card of a run this window started: `once` lets the calls the turn holds run and " +
      "the turn's later calls with them, `chat` does the same for the chat's later turns, and " +
      "`deny` refuses the calls held and tells the agent by name that it was refused (ADR-0541). " +
      "Refused by name for a run that is not going on in this window, a request that is not " +
      "waiting or one answered already. It is the person's decision: no agent is offered it and " +
      "it is not an MCP tool.",
    AGENT_RUN_ANSWER_INPUT,
    "write",
  ),
  app(
    "app.agent.turn.undo",
    "Undo a turn of the built-in agent",
    "Takes one whole turn of the built-in agent back off its board in one step, through the " +
      "board writer's author undo scoped to that turn's changes (`vault.board.writer.undo`, " +
      "ADR-0245, ADR-0542): the blocks it touched go back as they were before the turn, except " +
      "blocks another writer changed since, which stay and are counted in `kept`. A turn the " +
      "core did not run in this window is refused by name. It is the person's decision: no agent " +
      "is offered it and it is not an MCP tool.",
    AGENT_TURN_INPUT,
    "write",
  ),
  app(
    "app.agent.turn.redo",
    "Redo a turn of the built-in agent",
    "Gives a turn back after its undo, leaving the board as it was after the turn. Allowed only " +
      "while the undo is still the last step of the person's history; later, it is refused by " +
      "name and nothing changes. It is the person's decision: no agent is offered it and it is " +
      "not an MCP tool.",
    AGENT_TURN_INPUT,
    "write",
  ),
];

/**
 * The app commands the core answers: the providers', the keys' file's and the built-in agent's.
 */
export const AI_AGENT_APP_COMMANDS: readonly AppCommand[] = Object.freeze([
  ...PROVIDER_COMMANDS,
  ...AGENT_COMMANDS,
  ...TURN_COMMANDS,
]);

/**
 * What the AI agent plugin hands the command registry of every process (ADR-0364).
 */
export const AI_AGENT_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "aiAgent",
  commands: Object.freeze([
    ...AI_AGENT_APP_COMMANDS,
    ...CHAT_VIEW_COMMANDS,
  ]),
});
