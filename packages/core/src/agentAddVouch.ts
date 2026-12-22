/**
 * @module
 * What the core vouches for in a run it makes for an agent's `vault.content.add` (#1677, ADR-0404
 * §2, ADR-0435): the new document, and the registry assets the block names that a block on
 * another board of the agent's scope shows now (`agentReach.ts`), and nothing else. The run is the
 * core's own, so the person's vouching (`personGrants`) would take every asset of the whole vault
 * that the agent's block names, a picture or a row's file of a board outside its scope among them.
 * An asset the scope does not reach gets no grant, so the collaboration server refuses the pointer
 * as it refuses any unvouched one, in the same words whether the asset exists or not.
 */
import type { CommandCall } from "@notorious/protocol";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import { reachGrants, type ReachSources } from "./agentReach.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * What vouches for the assets a core run names: given the vault's thread, the commands and the
 * grants the run already carries, the grants the server is handed.
 */
export type Vouch = (
  thread: Pick<VaultThread, "assetRequest"> | null,
  commands: readonly CommandCall[],
  grants: readonly PointerGrant[],
) => Promise<readonly PointerGrant[]>;

/**
 * The vouching for an agent's run: `grants` as they are, and one grant for each other asset the
 * commands name that `sources` reach (the boards of the agent's scope, each checked against its
 * board's index and the registry's type of a live asset).
 */
export function reachVouch(sources: ReachSources): Vouch {
  return async (_thread, commands, grants) => {
    const held = new Set(grants.map((grant) => grant.asset));
    const reached = await reachGrants({ type: "run", commands }, sources);
    return [...grants, ...reached.filter((grant) => !held.has(grant.asset))];
  };
}
