/**
 * @module
 * What the core vouches for in a person's run (ADR-0404 §2, ADR-0486, #1985). A person reads
 * every asset of their own vault, so the assets a run's commands name that the registry holds and
 * has not trashed are handed to the server as grants with the type the registry sniffed: a picture
 * just stored, a file just attached, a picture picked from the storage view. The server still
 * decides every write (`pointerVerdict`): a kind takes only a type it accepts, and an asset the
 * registry does not hold, a trashed one or one of the wrong type gets no grant or a grant the kind
 * refuses, and the same words of refusal.
 *
 * Only the core's own runs carry grants. An agent's never does: the core strips what it sends
 * (`withoutGrants`) and vouches by its reach instead (`agentReach.ts`).
 */
import type { CommandCall } from "@notorious/protocol";
import { MAX_POINTER_GRANTS, type PointerGrant } from "@notorious/protocol/contentPointer";
import { loggedFallback } from "@notorious/validation/errorReports";
import { namedAssets } from "./namedAssets.ts";
import { readAsset } from "./vaultAssetCalls.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * `grants` and the pictures and files `commands` name (`<id>.<extension>`) that the vault's
 * registry holds and has not trashed, each with its type (a content pointer is vouched as it
 * always was, by the run that made its document); `grants` alone when the board is in no open vault or none names an asset the
 * registry holds. A registry that cannot answer for one asset gives it no grant.
 */
export async function personGrants(
  thread: Pick<VaultThread, "assetRequest"> | null,
  commands: readonly CommandCall[],
  grants: readonly PointerGrant[],
): Promise<readonly PointerGrant[]> {
  if (thread === null) return grants;
  const held = new Set(grants.map((grant) => grant.asset));
  const named = namedAssets(commands.map((call) => call.input), MAX_POINTER_GRANTS, false).filter((
    asset,
  ) => !held.has(asset));
  const found: PointerGrant[] = [...grants];
  for (const asset of named) {
    if (found.length >= MAX_POINTER_GRANTS) break;
    const view = await readAsset(thread, asset).catch((error: unknown) =>
      loggedFallback(error, null, "core")
    );
    if (view !== null && !view.trashed) found.push({ asset, type: view.type });
  }
  return found;
}
