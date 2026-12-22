/**
 * @module
 * `vault.content.add` for the person and for an agent (#1677, #2121, ADR-0361, ADR-0404 §2): the
 * board must be in the vault the command is for (never one found in another), and the run the core
 * makes vouches for the assets its block names. The person's vouches for every asset of the whole
 * vault, as the person reads it all. An agent's vouches for the new document and for the assets its
 * scope reaches (`agentReach.ts`) and nothing else, so a picture or a row's file of a board outside
 * the scope is refused by the collaboration server as any unvouched pointer is, in the same words
 * whether the asset exists or not.
 */
import type { ContentAddInput } from "@notorious/commands";
import type { RunnerScope } from "@notorious/mcp-gateway";
import type { WriteResultView } from "@notorious/protocol";
import { type AgentReach, agentReachSources } from "./agentReach.ts";
import { reachVouch, type Vouch } from "./agentAddVouch.ts";
import { addContentCommand, type ContentGroups } from "./contentGroups.ts";
import { personGrants } from "./personGrants.ts";
import { editsReached } from "./agentEditAssets.ts";
import { POINTER_REFUSAL } from "@notorious/collaboration-server";
import type { AttachedVault } from "./attachedVault.ts";
import type { ContentCreation } from "./contentCreation.ts";
import type { AgentWho } from "./agentWriter.ts";

/**
 * What an add takes from the core.
 */
export interface AddContentParts {
  /**
   * The vault the command is for: whether it holds a board, its worker, and what an agent's
   * reach reads (its boards and its worker).
   */
  readonly attached: Pick<AttachedVault, "has" | "boardList" | "thread">;
  readonly groups: ContentGroups;
  readonly enabled: (owner: string) => boolean;
  readonly search: AgentReach["search"];
  readonly host: AgentReach["host"];
  /**
   * The refusal for a board that is not in the vault.
   */
  readonly missing: () => Error;
  /**
   * The core's run of a board's commands, with the vouching it is given.
   */
  readonly run: (
    call: Parameters<ContentCreation["run"]>,
    vouch: Vouch,
    who: AgentWho | null,
  ) => Promise<WriteResultView>;
}

/**
 * Adds the block and its new content document: for the person when `scope` is null, else as the
 * agent with that scope (`agent` is its key's id, ADR-0505).
 */
export async function addContentIn(
  parts: AddContentParts,
  input: ContentAddInput,
  scope: RunnerScope | null,
  agent: string | null = null,
): Promise<WriteResultView> {
  if (!parts.attached.has(input.board)) throw parts.missing();
  // The gateway refuses a board outside the scope first; the core holds the line itself, as it now
  // writes as the agent on a connection of its own (ADR-0505).
  const stale = scope?.ticket.check(input.board) ?? null;
  if (stale !== null) return { ok: false, code: "not_allowed", message: stale };
  if (scope !== null && scope.boards !== "all" && !scope.boards.includes(input.board)) {
    return {
      ok: false,
      code: "not_allowed",
      message: "the agent's scope does not name that board",
    };
  }
  const reach = (board: string) =>
    scope === null ? null : agentReachSources({
      board,
      scope: () => scope.boards,
      vault: parts.attached,
      search: parts.search,
      host: parts.host,
    });
  // The edits go into the new document, where no pointer gate reads them: every asset they name is
  // held to the agent's reach before anything is made, the board it adds on counted (no board is
  // excluded from the table).
  const edits = reach("");
  if (edits !== null && !await editsReached(input.edits, edits)) {
    return { ok: false, code: "not_allowed", message: POINTER_REFUSAL };
  }
  const sources = reach(input.board);
  const vouch = sources === null ? personGrants : reachVouch(sources);
  // The agent's own name and thread, from its session: the add is written as the agent (ADR-0505).
  const who = scope === null
    ? null
    : { name: scope.name, thread: scope.thread, agent, ticket: scope.ticket };
  return await addContentCommand(
    parts.groups,
    {
      thread: parts.attached.thread,
      enabled: parts.enabled,
      run: (...call) => parts.run(call, vouch, who),
    },
    input,
    who,
  );
}
