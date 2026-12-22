/**
 * @module
 * The typed errors of the AI provider interface (ADR-0530, ADR-0321). Each is a domain class over
 * the closest standard one, with a code registered once in its class's table in
 * `@notorious/validation/errors`. The message is plain English for the log; it never holds a key,
 * an address's credentials, a server's own words or text from a vault, only safe facts (a status,
 * a count, a limit) in the context. The words a person sees come from the catalog by the code.
 */
import {
  ArgumentError,
  CanceledError,
  FormatError,
  IOError,
  LimitExceededError,
  NotSupportedError,
  TimeoutError,
  UnauthorizedError,
} from "@notorious/validation/errors";

/**
 * A model address the rules refuse: not a web address, a sign-in or a query in it, plain `http`
 * beyond this computer's private addresses, or a name that looks like another.
 */
export class ModelAddressError extends ArgumentError {
  constructor(message: string) {
    super({ code: "model.address-refused", message });
    this.name = "ModelAddressError";
  }
}

/**
 * A request the interface refuses before sending it: a tool named with a prototype name, a tool
 * input that is not an object, or one too deep or too long.
 */
export class ModelRequestError extends ArgumentError {
  constructor(message: string, context?: Readonly<Record<string, number>>) {
    super({
      code: "model.request-refused",
      message,
      ...(context === undefined ? {} : { context }),
    });
    this.name = "ModelRequestError";
  }
}

/**
 * A call that tried to leave its fence: another host, another port, another scheme or a redirect.
 */
export class ModelFencedError extends UnauthorizedError {
  constructor(message: string) {
    super({ code: "model.fenced", message });
    this.name = "ModelFencedError";
  }
}

/**
 * A server that answered with something that is not the protocol: a page, or a stream that is
 * not well formed.
 */
export class ModelNotProtocolError extends FormatError {
  constructor(message: string) {
    super({ code: "model.not-protocol", message });
    this.name = "ModelNotProtocolError";
  }
}

/**
 * A server that could not be reached: nothing is listening, or the name did not resolve.
 */
export class ModelUnreachableError extends IOError {
  constructor(message: string, cause?: unknown) {
    super({ code: "model.unreachable", message, ...(cause === undefined ? {} : { cause }) });
    this.name = "ModelUnreachableError";
  }
}

/**
 * A server that answered with an error status; the status is the only fact kept.
 */
export class ModelRejectedError extends IOError {
  readonly status: number;

  constructor(status: number) {
    super({
      code: "model.rejected",
      message: "the model server refused the call",
      context: { status },
    });
    this.name = "ModelRejectedError";
    this.status = status;
  }
}

/**
 * A server that is busy, is limiting this key's requests, or had trouble of its own: asking again a
 * moment later may work, and nothing about the key or the model's name is wrong. The status is the
 * only fact kept.
 */
export class ModelBusyError extends IOError {
  readonly status: number;

  constructor(status: number) {
    super({
      code: "model.busy",
      message: "the model server is busy or limiting requests",
      context: { status },
    });
    this.name = "ModelBusyError";
    this.status = status;
  }
}

/**
 * A connection that dropped after the server had begun to answer: the reply stopped part way. What
 * arrived is kept; nothing else is known, and the same question may be asked again. It takes no cause:
 * the client library's error quotes what the server sent, which can hold the person's key.
 */
export class ModelConnectionLostError extends IOError {
  constructor() {
    super({
      code: "model.connection-lost",
      message: "the connection to the model server dropped during its answer",
    });
    this.name = "ModelConnectionLostError";
  }
}

/**
 * The statuses that say a server is busy or in trouble, not that the call was wrong: too many
 * requests, a server error, a bad or unavailable gateway, a gateway timeout and Anthropic's overload.
 */
export const BUSY_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504, 529]);

/**
 * A reply past its size limit, cut where it was.
 */
export class ModelTooLargeError extends LimitExceededError {
  constructor(limit: number) {
    super({
      code: "model.too-large",
      message: "the reply was longer than the limit",
      context: { limit },
    });
    this.name = "ModelTooLargeError";
  }
}

/**
 * A server that sent nothing for longer than its limit.
 */
export class ModelStalledError extends TimeoutError {
  constructor(limitMilliseconds: number, firstToken: boolean) {
    super({
      code: "model.stalled",
      message: firstToken ? "no first token arrived in time" : "the stream went quiet",
      context: { limitMilliseconds },
    });
    this.name = "ModelStalledError";
  }
}

/**
 * A model that cannot call tools, asked to.
 */
export class ModelToolsUnsupportedError extends NotSupportedError {
  constructor() {
    super({ code: "model.tools-unsupported", message: "the model cannot call tools" });
    this.name = "ModelToolsUnsupportedError";
  }
}

/**
 * A turn the person stopped.
 */
export class ModelCanceledError extends CanceledError {
  constructor() {
    super({ code: "model.canceled", message: "the turn was stopped" });
    this.name = "ModelCanceledError";
  }
}
