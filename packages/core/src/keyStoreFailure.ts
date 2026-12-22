/**
 * @module
 * The failure of a key store told by safe facts alone (#1646): what the core raises in place of
 * the store's own error when a key store, the credential store behind it or the credential
 * worker's client refuses to keep, read or delete a key. The store's error is never kept as the
 * cause, and neither its message nor its context is copied: a careless adapter that put the secret
 * it was handed into its error would otherwise leave that secret in the core's memory, in the
 * refusal's cause chain, its wire form, the log and the crash log. What is kept is a fixed
 * sentence, the code `key.store-failed`, the kind of store, the request, and the registered codes
 * of what failed, each checked against the registry, so no text the adapter wrote can pass.
 *
 * ```mermaid
 * flowchart LR
 *   ADAPTER["A store's own error: anything"] --> FACTS["keyStoreFailure: read for safe facts"]
 *   FACTS -->|"registered codes only"| FAILED["failed, origin"]
 *   FACTS -->|"one of Deno.errors"| SYSTEM["system"]
 *   FACTS --> REFUSAL["IOError key.store-failed, no cause"]
 *   ADAPTER -.->|"dropped"| GONE["message, context, cause chain"]
 * ```
 */
import type { KeyStoreKind, SecretKind } from "@notorious/protocol";
import {
  type ErrorCode,
  IOError,
  isErrorCode,
  isNotoriousError,
  MAX_CAUSES_WALKED,
} from "@notorious/validation/errors";

/**
 * What a failure names as its store: one of the model keys' stores (`KeyStoreKind`), or the
 * computer's credential store as the core reaches it through the host (`credentialStore`).
 */
export type SecretStoreName = KeyStoreKind | "credentialStore";

/**
 * The request a store refused.
 */
export type KeyStoreRequest = "put" | "get" | "remove" | "check" | "write" | "discard";

/**
 * The safe facts of one key store's failure: its fixed sentence, the store, the request, and the
 * kind of secret it was for (`model`, `vault` or `storage`).
 */
export interface KeyStoreFacts {
  readonly message: string;
  readonly store: SecretStoreName;
  readonly request: KeyStoreRequest;
  readonly secret?: SecretKind;
}

/**
 * The registered code of `value` when it is a NotoriousError whose code the registry holds, or
 * null. A code is never free text, so it can hold nothing the adapter was handed.
 */
function registeredCode(value: unknown): ErrorCode | null {
  if (!isNotoriousError(value)) return null;
  const code: unknown = value.code;
  return isErrorCode(code) ? code : null;
}

/**
 * The innermost registered code in the cause chain under `value`, walked no further than the
 * errors module walks one, or null when no link below it has one.
 */
function originCode(value: unknown): ErrorCode | null {
  let origin: ErrorCode | null = null;
  let link: unknown = isNotoriousError(value) ? value.cause : undefined;
  for (let walked = 0; walked < MAX_CAUSES_WALKED && isNotoriousError(link); walked += 1) {
    origin = registeredCode(link) ?? origin;
    link = link.cause;
  }
  return origin;
}

/**
 * The name of the `Deno.errors` class `value` is an instance of (`PermissionDenied`, `NotFound`),
 * or null: the class's name from the runtime's own list, never the error's message or name.
 */
function systemName(value: unknown): string | null {
  for (const [name, type] of Object.entries(Deno.errors)) {
    if (value instanceof type) return name;
  }
  return null;
}

/**
 * What failed, as safe facts: the registered code of `caught` (or `system` for one of
 * `Deno.errors`, `unknown` for anything else), the innermost registered code below it, and the
 * system error's class.
 */
interface FailedFacts {
  readonly failed: string;
  readonly origin?: string;
  readonly system?: string;
}

/**
 * The safe facts of `caught`. A failure this module built already is read back for its own facts,
 * each checked again (a code against the registry, a class against `Deno.errors`), so wrapping one
 * keeps what it said and still lets no text through.
 */
function failedFacts(caught: unknown): FailedFacts {
  const failed = registeredCode(caught);
  if (failed === "key.store-failed" && isNotoriousError(caught)) {
    const { failed: inner, origin, system } = caught.context;
    return {
      failed: isErrorCode(inner) || inner === "system" ? inner : "unknown",
      ...(isErrorCode(origin) ? { origin } : {}),
      ...(typeof system === "string" && Object.hasOwn(Deno.errors, system) ? { system } : {}),
    };
  }
  const origin = originCode(caught);
  const system = systemName(caught);
  return {
    failed: failed ?? (system === null ? "unknown" : "system"),
    ...(origin === null || origin === failed ? {} : { origin }),
    ...(system === null ? {} : { system }),
  };
}

/**
 * The refusal of a key store for `caught`, the store's own failure, built from safe facts alone:
 * the fixed sentence `facts.message`, the code `key.store-failed`, the store, the request, the
 * registered code of what failed and of the innermost link below it, and the system error's class.
 * Nothing of `caught` is kept, not as the cause, not its message and not its context.
 */
export function keyStoreFailure(caught: unknown, facts: KeyStoreFacts): IOError {
  return new IOError({
    code: "key.store-failed",
    message: facts.message,
    part: "core",
    context: {
      store: facts.store,
      request: facts.request,
      ...(facts.secret === undefined ? {} : { secret: facts.secret }),
      ...failedFacts(caught),
    },
  });
}
