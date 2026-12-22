/**
 * @module
 * The error a vault's close ends in when some of its saves failed (#1117).
 */
import { IOError } from "@notorious/validation/errors";

/**
 * A vault that could not save everything when it closed. Every flush was still tried, each
 * on its own; `failures` names each one that could not be saved, and the vault's health keeps
 * them (#1117).
 */
export class VaultCloseError extends IOError {
  readonly failures: readonly string[];

  constructor(failures: readonly string[]) {
    super({
      code: "vault.close-unsaved",
      message: `the vault closed with ${failures.length} unsaved: ${failures.join("; ")}`,
      context: { unsaved: failures.length },
    });
    this.name = "VaultCloseError";
    this.failures = failures;
  }
}
