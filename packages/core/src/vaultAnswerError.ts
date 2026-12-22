/**
 * @module
 * The error for a vault worker's answer that did not read as the request expects.
 */
import { FormatError } from "@notorious/validation/errors";

/**
 * An answer that did not read as the request expects: a bug, so the supervisor restarts the worker.
 */
export class VaultAnswerError extends FormatError {
  constructor(message: string) {
    super({ code: "vault.answered", message });
    this.name = "VaultAnswerError";
  }
}
