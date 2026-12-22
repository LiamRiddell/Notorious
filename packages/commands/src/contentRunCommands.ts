/**
 * @module
 * How an agent's plugin command reaches the content document a block points at (#1668,
 * ADR-0406): a command such as `board.table.row.add` that names a block pointing at a dataset
 * is not planned against the board but run inside the dataset's own actor, as one of the plugin's
 * `plans`. The command says so with `contentPlan` (the plan's name and the input field naming the
 * block); the gateway reads the block over the agent's connection, so scope, lock and threads
 * hold, then asks the core to run the plan under the agent's own writer. A block that points at
 * nothing keeps the command's board plan.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["board_table_row_add: id, cells"] --> READ["Gateway reads the block as the agent"]
 *   READ --> POINTS{"points at a document?"}
 *   POINTS -->|"no"| BOARD["The board plan, as before"]
 *   POINTS -->|"yes"| CORE["Core: groups, plugin on, the agent's token"]
 *   CORE --> ACTOR["The dataset's actor runs the plan"]
 * ```
 */
import { CONTENT_POINTER } from "@notorious/protocol/contentPointer";
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { FIELDS } from "./boardCommandInputs.ts";
import {
  anything,
  boolean,
  type Infer,
  list,
  nullable,
  number,
  object,
  optional,
  text,
} from "./schema.ts";

/**
 * Where an edit command's change goes when its block points at a content document: the plan the
 * content type declares under `plan`, and the field of the command's input that names the block.
 */
export interface ContentPlanRoute {
  readonly plan: string;
  readonly block: string;
}

/**
 * What a new content document of a command is made from: the block to add (its id and its box,
 * pointing at nothing yet), the plain value of the content type's roots the document starts with,
 * as `contentPlainValue` answers one, and the name its asset is given.
 */
export interface ContentCreation {
  readonly block: Readonly<Record<string, unknown>> & { readonly id: string };
  readonly value: Readonly<Record<string, unknown>>;
  readonly name: string;
}

/**
 * Set on an edit command that, when its input asks, makes a new content document and a block
 * pointing at it in place of the block its plan would add (#1668, ADR-0477): the page's add a
 * table. The core runs it for a person's run, making the document from `make` in the vault worker
 * before the block is added and pointed in the same run. A run that does not go through the core
 * (an agent's, planned on the board) plans the command as it is.
 */
export interface ContentCreateRoute<Input = unknown> {
  /**
   * The content type's name, as its plugin names it.
   */
  readonly type: string;
  /**
   * Whether this input asks for a new content document.
   */
  when(input: Input): boolean;
  /**
   * The block and the first content for an input `when` accepted; throws a `CommandError` for an
   * input that cannot be made.
   */
  make(input: Input): ContentCreation;
}

/**
 * The name the gateway asks the core to run a plan under (#1668). No command has it, so no tool is
 * ever offered for it: the core runs it only for the agents' vault runner, and only with a pointer
 * the gateway read from the board as the agent.
 */
export const AGENT_CONTENT_RUN = "core.content.run";

/**
 * A plugin's id or a content type's name.
 */
const NAME = text({ min: 1, max: 72, pattern: /^[a-z][A-Za-z0-9./+-]{0,71}$/ });

/**
 * What the gateway asks the core to run: the block as the agent read it (its kind and the asset
 * its pointer names), the plan and its input as the agent gave them, and the agent's command
 * groups, or null for every group.
 */
export const AGENT_CONTENT_RUN_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
  block: FIELDS.block,
  kind: text({ min: 1, max: 32, pattern: /^[a-z][A-Za-z_]*$/ }),
  asset: CONTENT_POINTER.entries.asset,
  plan: text({ min: 1, max: 130, pattern: /^[a-z][A-Za-z0-9.]{0,127}$/ }),
  /**
   * The agent's name as the person sees it, for the activity of the boards that show the content.
   */
  by: text({ min: 1, max: 100 }),
  input: anything("The plan's input, which the plan reads again"),
  groups: nullable(list(NAME, { max: 256 })),
});

/**
 * The gateway's question as the core read it.
 */
export type AgentContentRunInput = Infer<typeof AGENT_CONTENT_RUN_INPUT>;

/**
 * What the core answers: the plugin that owns the content and its type (null when no plugin here
 * registers it), whether that plugin is on, whether the agent's groups reach it, and how the plan
 * ended, left out unless it ran.
 */
export const AGENT_CONTENT_RUN_ANSWER = object({
  owner: nullable(NAME),
  type: nullable(NAME),
  on: boolean(),
  allowed: boolean(),
  result: optional(object({
    ok: boolean(),
    edits: number({ min: 0, max: 1_000_000, whole: true }),
    reason: optional(text({ max: 64 })),
    message: optional(text({ max: 500 })),
  })),
});

/**
 * The core's answer as the gateway reads it.
 */
export type AgentContentRunAnswer = Infer<typeof AGENT_CONTENT_RUN_ANSWER>;
