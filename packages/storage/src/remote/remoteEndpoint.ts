/**
 * @module
 * The address of a remote storage backend, checked before anything is sent to it (#1447,
 * ADR-0333). The rules are the protocol's (`readRemoteEndpoint`, #1424), so the Settings form and
 * the core refuse what the adapters refuse: `https` only (plain `http` only to this machine), no
 * user name or password, no query or fragment, and a plain ASCII host that does not imitate a
 * known provider's domain. Here a refusal is thrown as a `StorageEndpointError`, which never
 * repeats the address, since it may hold a secret.
 */
import { type EndpointProblem, type EndpointRules, readRemoteEndpoint } from "@notorious/protocol";
import { ArgumentError } from "@notorious/validation/errors";

export {
  type EndpointProblem,
  type EndpointRules,
  hostSkeleton,
  imitatesProvider,
  KNOWN_PROVIDER_DOMAINS,
  MAX_ENDPOINT_LENGTH,
} from "@notorious/protocol";

/**
 * An endpoint refused before anything was sent to it, with the reason.
 */
export class StorageEndpointError extends ArgumentError {
  readonly problem: EndpointProblem;

  constructor(problem: EndpointProblem, message: string) {
    super({ code: "storage.endpoint-refused", message, context: { problem } });
    this.name = "StorageEndpointError";
    this.problem = problem;
  }
}

/**
 * A checked endpoint: its address, with a path that ends in `/`, and whether it is this machine.
 */
export interface RemoteEndpoint {
  /**
   * The address, with no credentials, query or fragment, its path ending in `/`.
   */
  readonly url: URL;
  /**
   * True for `localhost`, `127.0.0.1` and `[::1]`, the only hosts reached over plain `http`.
   */
  readonly loopback: boolean;
}

/**
 * Checks an endpoint a person gave and answers it, its path ending in `/`. Throws a
 * `StorageEndpointError` naming the problem otherwise, never repeating the address.
 */
export function parseRemoteEndpoint(text: unknown, rules: EndpointRules): RemoteEndpoint {
  const read = readRemoteEndpoint(text, rules);
  if ("problem" in read) throw new StorageEndpointError(read.problem, read.message);
  return read;
}
