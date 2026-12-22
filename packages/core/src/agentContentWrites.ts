/**
 * @module
 * The core's half of an agent's plugin command on a pointed block's content (#1668, ADR-0406):
 * the gateway reads the block as the agent and hands the core its kind and the asset its pointer
 * names, the plan the command comes to and its input, never a document the agent named. The core
 * resolves the content's type from the kind and the plugin that owns it, refuses a plugin that is
 * off (its plans are its own code) and an owner outside the agent's groups, each before anything
 * opens; then it opens the document for the board, takes an edit token for the agent as its own
 * writer, runs the plan inside the document's actor and lets the token go. The change is the
 * agent's, kept before the answer, and the agent's own undo takes it back.
 *
 * ```mermaid
 * flowchart TD
 *   ASK["kind, asset, plan, input, groups"] --> TYPE{"a type a plugin here owns, on?"}
 *   TYPE -->|"no"| NONE["owner null or on false: nothing opened"]
 *   TYPE -->|"yes"| GROUP{"owner in the groups?"}
 *   GROUP -->|"no"| REFUSED["allowed false, nothing opened"]
 *   GROUP -->|"yes"| RUN["open, token for the agent, content.run, release"]
 * ```
 */
import {
  AGENT_CONTENT_RUN_INPUT,
  type AgentContentRunAnswer,
  type AgentContentRunInput,
} from "@notorious/commands";
import { acceptedContent } from "@notorious/model";
import type { WriteTicket } from "@notorious/mcp-gateway";
import { agentContentWriter } from "./agentContentWriter.ts";
import { contentPluginOf } from "./contentPointers.ts";
import type { ContentPool } from "./contentPool.ts";
import type { ContentViews } from "./contentViews.ts";
import type { ContentWrite } from "./contentActivity.ts";
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * The parts a plan is run through: the views that open a document for a board, and the pool that
 * grants a token and runs the plan on it.
 */
export interface AgentContentRuns {
  readonly views: Pick<ContentViews, "openFor">;
  readonly pool: () => Promise<Pick<ContentPool, "grant" | "run" | "revokeEditing">>;
  /**
   * Whether the plugin `owner` is on.
   */
  readonly enabled: (owner: string) => boolean;
  /**
   * Told of each write that made an edit, so the boards that show the document hear of it
   * (`contentActivity.ts`); a failure here is logged and never fails the write.
   */
  readonly written?: (write: ContentWrite) => Promise<unknown>;
}

/**
 * Whether `groups` reach `owner`: every group when null.
 */
function reaches(groups: AgentContentRunInput["groups"], owner: string): boolean {
  return groups === null || groups.includes(owner);
}

/**
 * Runs the plan `input` names for agent `agent` (its id, or null for an agent with none) and
 * answers how it ended. `input` is read again here. The session's `ticket` is asked at the door,
 * before the token is granted and before the plan writes; a session that ended, moved thread or no
 * longer reaches the board is refused `not_allowed` with nothing written, and the session's thread
 * move waits for the call (ADR-0505).
 */
export async function agentContentRun(
  runs: AgentContentRuns,
  input: unknown,
  agent: string | null,
  ticket: WriteTicket | null = null,
): Promise<AgentContentRunAnswer> {
  const asked = AGENT_CONTENT_RUN_INPUT.read(input, "input");
  // A kind names the types it accepts; the first is the one it makes (a table's dataset).
  const type = acceptedContent(asked.kind)[0];
  const plugin = type === undefined ? null : contentPluginOf(type, () => true);
  if (type === undefined || plugin === null) {
    return { owner: null, type: null, on: false, allowed: true };
  }
  const on = runs.enabled(plugin.owner);
  if (!on || !reaches(asked.groups, plugin.owner)) {
    return { owner: plugin.owner, type, on, allowed: false };
  }
  // A session that may no longer land the write is refused where it is asked, `token` being the
  // reason the gateway tells an agent as not allowed.
  const stale = (): AgentContentRunAnswer | null => {
    const why = ticket?.check(asked.board) ?? null;
    if (why === null) return null;
    return {
      owner: plugin.owner,
      type,
      on,
      allowed: true,
      result: { ok: false, edits: 0, reason: "token", message: why },
    };
  };
  const early = stale();
  if (early !== null) return early;
  const pointer = { document: asked.asset, type };
  await runs.views.openFor(asked.board, pointer);
  const beforeGrant = stale();
  if (beforeGrant !== null) return beforeGrant;
  const pool = await runs.pool();
  const writer = agentContentWriter(agent, asked.by);
  const token = await pool.grant(asked.asset, asked.board, writer, asked.block);
  try {
    const beforeWrite = stale();
    if (beforeWrite !== null) return beforeWrite;
    const answer = await pool.run(token, asked.asset, plugin.owner, asked.plan, asked.input);
    if (answer.ok && answer.edits > 0 && runs.written !== undefined) {
      const { board, block, asset, plan, by } = asked;
      await runs.written({ board, block, asset, plan, by, edits: answer.edits }).catch((error) =>
        loggedFallback(error, undefined, "core")
      );
    }
    const result = answer.ok
      ? { ok: true, edits: answer.edits }
      : { ok: false, edits: 0, reason: reasonOf(answer.error), message: answer.error.message };
    return { owner: plugin.owner, type, on, allowed: true, result };
  } finally {
    await pool.revokeEditing(asked.asset, asked.board, asked.block);
  }
}

/**
 * The name a refusal goes by: the edit set's reason, or `token`.
 */
function reasonOf(error: object): string {
  const reason: unknown = Reflect.get(error, "reason");
  return typeof reason === "string" ? reason : "token";
}
