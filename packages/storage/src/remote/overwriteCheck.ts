/**
 * @module
 * The first check every remote adapter makes when it opens (#1447, ADR-0333): does the backend
 * refuse to replace a file it was asked to create only if absent? Vault files are written once
 * and never changed, and a sync relies on a create of a name already taken failing, so a backend
 * that quietly overwrites (an old server that ignores `If-None-Match: *`, a gateway that drops
 * the header) would let two devices' files replace each other. The check writes a probe file
 * under a name no vault takes (it starts with a dot), creates it a second time, and refuses the
 * backend by name if the second create succeeds. Nothing of the vault has been sent by then.
 */
import { randomHex } from "@notorious/common";
import { NotSupportedError } from "@notorious/validation/errors";
import { StorageFailedError } from "../storageErrors.ts";

/**
 * How a create of the probe ended: made, or refused because the name was taken.
 */
export type ProbeOutcome = "created" | "refused";

/**
 * The two operations the check needs from an adapter, on its probe file.
 */
export interface OverwriteProbe {
  /**
   * Creates the probe file with `bytes`, only if absent, answering whether it was made.
   */
  readonly create: (bytes: Uint8Array<ArrayBuffer>) => Promise<ProbeOutcome>;
  /**
   * Removes the probe file.
   */
  readonly remove: () => Promise<void>;
}

/**
 * A backend that replaced a file it was asked to create only if absent, refused before any vault
 * file is sent to it.
 */
export class StorageOverwritesError extends NotSupportedError {
  /**
   * The kind of backend: `s3` or `webdav`.
   */
  readonly backend: string;

  constructor(backend: string) {
    super({
      code: "storage.overwrites",
      message: `the ${backend} storage replaced a file it was asked to create only if absent ` +
        "(If-None-Match: *), so a vault is never kept there",
      context: { backend },
    });
    this.name = "StorageOverwritesError";
    this.backend = backend;
  }
}

/**
 * A name for the probe file no vault takes, since it starts with a dot, and no two checks share.
 */
export function probeName(): string {
  return `.notorious-probe-${randomHex(12)}`;
}

const ENCODER = new TextEncoder();

/**
 * Creates the probe twice and throws `StorageOverwritesError` when the second create succeeds;
 * the probe is removed either way. A backend that cannot make the probe at all fails with its
 * own error from `probe.create`.
 */
export async function checkRefusesOverwrite(backend: string, probe: OverwriteProbe): Promise<void> {
  if ((await probe.create(ENCODER.encode("first"))) !== "created") {
    throw new StorageFailedError(
      "failed",
      `the ${backend} storage refused to create a new probe file as if it were already there`,
    );
  }
  const second = await probe.create(ENCODER.encode("second"));
  await probe.remove();
  if (second === "created") throw new StorageOverwritesError(backend);
}
