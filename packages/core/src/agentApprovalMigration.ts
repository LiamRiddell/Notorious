/**
 * @module
 * Carrying the approvals of ADR-0026 over to agents added by name (ADR-0361, #1558). An earlier
 * version remembered, for each vault under `agentGrants.v<vault>`, what the person let an agent
 * reach, keyed by the agent's reported name folded to lower case. The first time the agent key
 * store is read with nothing kept under `agentKeys`, each such approval becomes an agent of that
 * vault, named as it was kept, with the same reach and no key: Settings lists it as needing one,
 * and nothing connects as it until the person makes a key. The old settings are cleared once the
 * agents are kept.
 *
 * - Read only: the whole vault, without writes.
 * - The whole vault: every board, with writes.
 * - A board or a project: that board, or that project, with writes.
 *
 * ```mermaid
 * flowchart LR
 *   GRANTS[("agentGrants.v vault: name, reach, target, grantedAt")] --> READ["readGrants, each vault this device knows"]
 *   READ --> PERMISSIONS["permissionsOfReach"]
 *   PERMISSIONS --> CARRIED["agents with no key yet"]
 *   CARRIED --> KEYS[("agentKeys, version 1")]
 *   KEYS --> CLEAR["agentGrants cleared"]
 * ```
 */
import type { AppState } from "@notorious/vault";
import { grantsKey, readGrants } from "./agentApprovals.ts";
import { permissionsOfReach } from "./agentPermissions.ts";
import { AgentKeyStore, type CarriedAgent, type LegacyApprovals } from "./agentKeyStore.ts";

/**
 * What the carry-over reads and clears in the app state.
 */
export type LegacyState = Pick<AppState, "listVaults" | "getSetting" | "setSetting">;

/**
 * The approvals an earlier version remembered in `state`, for each vault this device knows, as
 * agents to carry over, oldest first; and the way to clear them.
 */
export function legacyApprovals(state: () => LegacyState): LegacyApprovals {
  return {
    read: async () => {
      const carried: CarriedAgent[] = [];
      for (const vault of await state().listVaults()) {
        const grants = readGrants(await state().getSetting(grantsKey(vault.id)));
        for (const [name, grant] of Object.entries(grants)) {
          carried.push({
            vault: vault.id,
            name,
            permissions: permissionsOfReach(grant.reach, grant.target),
            at: grant.grantedAt,
          });
        }
      }
      return carried.sort((older, newer) => older.at.localeCompare(newer.at));
    },
    clear: async () => {
      for (const vault of await state().listVaults()) {
        await state().setSetting(grantsKey(vault.id), null);
      }
    },
  };
}

/**
 * The core's agent key store over the app state `state` answers when it is first used, for a
 * core whose app state is given after the store is made, carrying over the approvals an earlier
 * version remembered.
 */
export function agentKeyStoreOver(state: () => LegacyState): AgentKeyStore {
  return new AgentKeyStore({
    getSetting: (key) => state().getSetting(key),
    setSetting: (key, value) => state().setSetting(key, value),
  }, { legacy: legacyApprovals(state) });
}
