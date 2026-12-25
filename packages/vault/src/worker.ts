/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The vault I/O worker: one vault's tree and the chunks of its open boards, fenced to that
 * vault's folder. It answers the core's pings, the asset registry's messages in assetMessages.ts
 * (ADR-0435), the sync warden's port (syncWarden.ts, ADR-0444) and the vault messages in
 * vaultMessages.ts.
 */
import { serveWorker } from "@notorious/protocol";
import { handleVaultMessage } from "./vaultMessages.ts";
import { VaultWorkerState } from "./vaultWorkerState.ts";
import { handleAssetMessage } from "./assetMessages.ts";
import { handleWardenAttach } from "./syncWarden.ts";

const state = new VaultWorkerState();

serveWorker("vault-io", self, (data, ports) => {
  const post = (reply: unknown) => self.postMessage(reply);
  return handleAssetMessage(() => state.vault(), data, post) ||
    handleWardenAttach(() => state.vault(), data, ports, post) ||
    handleVaultMessage(state, data, ports, post);
});
