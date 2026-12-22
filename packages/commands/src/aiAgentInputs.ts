/**
 * @module
 * The inputs of the built-in agent's commands the core answers (#107, #926, #1440, #1441, #1462,
 * ADR-0207, ADR-0213, ADR-0337, ADR-0352): asking a model and unlocking the file the
 * model keys are kept in. The AI agent plugin declares the
 * commands that take them (`@notorious/plugin-ai-agent`, ADR-0382); the inputs stay here, the
 * core's, because the core reads them before it reaches a model or the key store, as it reads the
 * history plugin's inputs before it asks the history worker for a plan (ADR-0378). The inputs of
 * the provider commands (ADR-0539) are the protocol's.
 */
import { boolean, list, object, oneOf, optional, text } from "./schema.ts";
import { MAX_ASK_CONTEXT } from "./askAgentContext.ts";
import {
  AGENT_MODEL_ID,
  BOARD_ID_PATTERN,
  ITEM_ID_PATTERN,
  MAX_AGENT_QUESTION,
  TREE_ENTRY_PATTERN,
} from "@notorious/protocol";
import { RUN_ID_PATTERN } from "@notorious/protocol/runProgress";
import { KEY_PASSPHRASE_LENGTH } from "@notorious/protocol/keyPassphrase";

/**
 * What unlocking the file the model keys are kept in takes: the person's passphrase.
 */
export const KEYS_UNLOCK_INPUT = object({
  passphrase: text({
    min: KEY_PASSPHRASE_LENGTH.min,
    max: KEY_PASSPHRASE_LENGTH.max,
    description: "The passphrase the file is unlocked with",
  }),
});

/**
 * What asking the built-in agent takes: the agent (the built-in one when left out), the question,
 * and the board and blocks it is about, at most MAX_ASK_CONTEXT. With no board (Home, a project, Settings: agent chat step 7) the
 * run reads the vault only, and `project` names the project the person is looking at.
 */
export const AGENT_RUN_INPUT = object({
  // A turn runs on the model the agent was set to and on nothing else (ADR-0539 decision 5): the
  // chat names no model. A caller that does name one is refused unless it is the agent's.
  agent: optional(text({ min: 1, max: 40, pattern: /^[a-z][a-z0-9-]*$/ })),
  model: optional(AGENT_MODEL_ID),
  question: text({
    min: 1,
    max: MAX_AGENT_QUESTION,
    description: "What the person asks",
  }),
  board: optional(
    text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board the blocks are on" }),
  ),
  ids: optional(list(
    text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block the question is about" }),
    { max: MAX_ASK_CONTEXT, description: "The blocks the question is about" },
  )),
  project: optional(object({
    id: text({ max: 32, pattern: TREE_ENTRY_PATTERN, description: "The project's id in the tree" }),
    name: text({ max: 200, description: "The project's name" }),
  })),
  run: optional(
    text({
      max: 64,
      pattern: RUN_ID_PATTERN,
      description: "The id the page follows the run's progress under, as the topic run/<id>",
    }),
  ),
  history: optional(list(
    object({
      role: oneOf(["user", "assistant"], "Who said it"),
      text: text({ max: 8_000, description: "What was said" }),
    }),
    { max: 20, description: "What was said before in this chat, oldest first" },
  )),
  ask: optional(
    boolean(
      "Whether the agent's calls that change a board wait for the person's approval first " +
        "(ask before edits); left out, they wait",
    ),
  ),
  chat: optional(
    text({
      max: 64,
      pattern: RUN_ID_PATTERN,
      description: "The chat the run belongs to, which Allow for this chat is kept under",
    }),
  ),
});

/**
 * What `app.agent.run.answer` takes (agent chat step 10, ADR-0541): the run, the request its
 * `run.approval` event named, and the person's answer: `once` allows the calls this turn holds,
 * `chat` allows them and the chat's later turns, `deny` refuses them and tells the agent.
 */
export const AGENT_RUN_ANSWER_INPUT = object({
  run: text({ max: 64, pattern: RUN_ID_PATTERN, description: "The run the card belongs to" }),
  request: text({ min: 1, max: 64, description: "The request id the card carried" }),
  answer: oneOf(["once", "chat", "deny"], "The person's answer to the card"),
});

/**
 * What `app.agent.turn.undo` and `app.agent.turn.redo` take (ADR-0542): the turn, as the answer of
 * its run named it. The core knows the board and the author of a turn it ran; none is taken here.
 */
export const AGENT_TURN_INPUT = object({
  turn: text({ min: 1, max: 64, description: "The turn the agent's changes belong to" }),
});
