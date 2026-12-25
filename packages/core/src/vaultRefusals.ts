/**
 * @module
 * The two ways the core's side of the vault worker says no by name: a folder the worker would not
 * open, and a request it never answered because it was stopped while the request ran.
 */
import { ProtocolError } from "@notorious/protocol";
import { type ExpectedError, InvalidOperationError } from "@notorious/validation/errors";
import type { VaultProblem } from "@notorious/vault";

/**
 * Why a vault was not opened: a problem the vault worker names, or `key_unreachable`, which the
 * core names itself when the key store holding an encrypted vault's key cannot be reached.
 */
export type VaultRefusalProblem = VaultProblem | "key_unreachable";

/**
 * A vault folder the worker would not open, with the reason by name.
 */
export class VaultRefusal extends InvalidOperationError {
  readonly problem: VaultRefusalProblem;

  constructor(problem: VaultRefusalProblem, message: string) {
    super({ code: "vault.refused", message: message.slice(0, 500), context: { problem } });
    this.name = "VaultRefusal";
    this.problem = problem;
  }
}

/**
 * A request the worker never answered because it was stopped and started again while it ran
 * (ADR-0032, ADR-0601). Whether it did the work is not known, so the caller may try again.
 */
export class VaultRestarted extends InvalidOperationError {
  constructor(options: { cause?: unknown } = {}) {
    super({
      code: "vault.restarted",
      message: "The vault restarted before it answered. Try again.",
      ...options,
    });
    this.name = "VaultRestarted";
  }
}

/**
 * The failures of a call that the worker's supervisor hears of already (a ProtocolError, or
 * VaultRestarted): a call with a fallback passes these over, so they are logged once.
 */
export const VAULT_WORKER_GONE: readonly ExpectedError[] = [ProtocolError, VaultRestarted];
