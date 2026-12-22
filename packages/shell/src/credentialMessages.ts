/**
 * @module
 * The credential worker's messages (#1439, ADR-0207 addendum). The shell host sends
 * `credential.write` with a name and a secret, `credential.read` with a name, and
 * `credential.remove` with a name; the worker asks Credential Manager (win32Credentials.ts) and
 * answers `credential.reply` with `{ secret }` for a read (null when nothing is kept) and
 * `{ done: true }` for the others. Every field is read before Windows is asked, so a name that is
 * not one of Notorious's, or a secret too long to keep, never reaches it. No refusal and no
 * failure repeats a secret: each is a fixed sentence.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Host as Shell host
 *   participant Worker as Credential worker
 *   participant Windows as Credential Manager
 *   Host->>Worker: credential.read (name)
 *   Worker->>Worker: the name read through SECRET_TARGET
 *   Worker->>Windows: CredReadW
 *   Windows-->>Worker: the record, or not found
 *   Worker-->>Host: credential.reply { secret } or a fixed refusal
 * ```
 */
import {
  type ErrorReply,
  errorReply,
  MAX_SECRET_LENGTH,
  MESSAGE_ID,
  SECRET_TARGET,
  SECRET_TEXT,
} from "@notorious/protocol";
import {
  check,
  type InferReadonly,
  literal,
  nullable,
  object,
  ownField,
  union,
} from "@notorious/validation";
import { NotoriousError } from "@notorious/validation/errors";
import type { CredentialCalls } from "./win32Credentials.ts";

/**
 * What a `credential.read` answers: the secret kept, or null when none is.
 */
export const CREDENTIAL_READ_ANSWER = object({ secret: nullable(SECRET_TEXT) });

/**
 * What a `credential.write` or a `credential.remove` answers once Windows has done it.
 */
export const CREDENTIAL_DONE_ANSWER = object({ done: literal(true) });

/**
 * The credential worker's answer to a request, by the request's id.
 */
export const CREDENTIAL_REPLY = object({
  type: literal("credential.reply"),
  id: MESSAGE_ID,
  value: union([CREDENTIAL_READ_ANSWER, CREDENTIAL_DONE_ANSWER]),
});

/**
 * The credential worker's answer to a request.
 */
export type CredentialReply = InferReadonly<typeof CREDENTIAL_REPLY>;

/**
 * Everything the credential worker posts for a request: its answer, or a refusal naming why.
 */
export type CredentialPost = CredentialReply | ErrorReply;

/**
 * The refusal of a name that is not one Notorious keeps secrets under.
 */
export const NOT_A_TARGET = "credential: the name is not one Notorious keeps a secret under";

/**
 * The refusal of a secret that cannot be kept. It never repeats the secret.
 */
export const NOT_A_SECRET =
  `credential: a secret is 1 to ${MAX_SECRET_LENGTH} well-formed characters`;

/**
 * What a failure the store did not word itself is answered with, on any system. It names no
 * credential and no secret.
 */
export const CREDENTIAL_STORE_FAILED = "The credential store could not keep the secret.";

/**
 * The refusal where the computer's credential store cannot be reached from this thread.
 */
export const CREDENTIALS_UNAVAILABLE = "The credential store is not available here.";

/**
 * The message types the credential worker takes.
 */
const CREDENTIAL_TYPES: ReadonlySet<unknown> = new Set([
  "credential.write",
  "credential.read",
  "credential.remove",
]);

/**
 * Reads a request's fields and answers what asking Windows runs, or the refusal of a field.
 */
function credentialRun(
  type: unknown,
  data: unknown,
  calls: CredentialCalls,
): (() => Answer) | string {
  const target = check(SECRET_TARGET, ownField(data, "target"));
  if (!target.ok) return NOT_A_TARGET;
  if (type === "credential.read") {
    return () => then(calls.read(target.value), (secret) => ({ secret }));
  }
  if (type === "credential.remove") {
    return () => then(calls.remove(target.value), () => DONE);
  }
  const secret = check(SECRET_TEXT, ownField(data, "secret"));
  if (!secret.ok) return NOT_A_SECRET;
  return () => then(calls.write(target.value, secret.value), () => DONE);
}

/**
 * What a call answers: at once for the system's own libraries, or later for a program.
 */
type Answer = CredentialReply["value"] | Promise<CredentialReply["value"]>;

/**
 * The answer of a request that changed something.
 */
const DONE = { done: true } as const;

/**
 * `next` of a call's result, whether the call answered at once or later.
 */
function then<Result, Next>(
  result: Result | Promise<Result>,
  next: (result: Result) => Next,
): Next | Promise<Next> {
  return result instanceof Promise ? result.then(next) : next(result);
}

/**
 * The refusal a failure is answered with: an error of ours says its own fixed sentence and goes
 * with it, its system's number in its context; anything else says CREDENTIAL_STORE_FAILED alone,
 * since its message could hold what it was handed.
 */
function failureReply(id: number, error: unknown): ErrorReply {
  if (error instanceof NotoriousError && error.message !== "") {
    return errorReply(id, "handler_failed", error.message, error);
  }
  return errorReply(id, "handler_failed", CREDENTIAL_STORE_FAILED);
}

/**
 * Takes `credential.write`, `credential.read` and `credential.remove`, asks Credential Manager
 * through `calls` and posts the answer; `calls` is null where it cannot be reached, and every
 * request is then refused by name. Answers false for any other message, so the protocol's own
 * handling sees it.
 */
export function handleCredentialMessage(
  data: unknown,
  post: (reply: CredentialPost) => void,
  calls: CredentialCalls | null,
): boolean {
  const type = ownField(data, "type");
  if (!CREDENTIAL_TYPES.has(type)) return false;
  const read = check(MESSAGE_ID, ownField(data, "id"));
  if (!read.ok) {
    post(errorReply(null, "invalid_message", `${String(type)} needs an id`));
    return true;
  }
  const id = read.value;
  if (calls === null) {
    post(errorReply(id, "handler_failed", CREDENTIALS_UNAVAILABLE));
    return true;
  }
  // Every field is read before Windows is asked anything.
  const run = credentialRun(type, data, calls);
  if (typeof run === "string") {
    post(errorReply(id, "invalid_message", run));
    return true;
  }
  try {
    const answer = run();
    if (answer instanceof Promise) {
      answer.then(
        (value) => post({ type: "credential.reply", id, value }),
        (error: unknown) => post(failureReply(id, error)),
      );
    } else {
      post({ type: "credential.reply", id, value: answer });
    }
  } catch (error) {
    post(failureReply(id, error));
  }
  return true;
}
