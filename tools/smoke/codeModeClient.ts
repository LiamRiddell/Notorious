/**
 * @module
 * A small MCP client for the Code Mode smoke run (#2476): it starts a session with an agent's key
 * on the gateway's Streamable HTTP endpoint, runs scripts with `notorious_run`, cancels a run by
 * its request id, and ends the session. It sends the key only to the gateway on this machine
 * (`checkGatewayUrl`), reads every reply through `readReply` and `runOutcome`, and gives up on a
 * request that is not answered in time with a `TimeoutError`, so a gateway that hangs stops the
 * run instead of holding it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Smoke run
 *   participant Gateway as Gateway on 127.0.0.1
 *   Run->>Gateway: initialize
 *   Gateway-->>Run: Mcp-Session-Id
 *   Run->>Gateway: notifications/initialized
 *   Run->>Gateway: tools/call notorious_run
 *   Gateway-->>Run: structured answer
 *   Run->>Gateway: cancel notification, or DELETE
 * ```
 */
import { read, text } from "@notorious/validation";
import { IOError, TimeoutError } from "@notorious/validation/errors";
import {
  cancelNotification,
  checkGatewayUrl,
  jsonRpcNotification,
  jsonRpcRequest,
  MCP_PROTOCOL_VERSION,
  readReply,
  type RunOutcome,
  runOutcome,
  runRequest,
} from "./codeModeProtocol.ts";

/**
 * How long a request that is not a script's run may take to be answered.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

/**
 * The function that sends a request: `fetch`, or a stand-in in a test.
 */
export type Fetcher = (address: string, options: RequestInit) => Promise<Response>;

/**
 * A run's outcome and how long the request took from its send to its answer.
 */
export interface TimedOutcome extends RunOutcome {
  /**
   * Milliseconds from the send to the answer.
   */
  readonly elapsedMs: number;
}

/**
 * One MCP session on the gateway, for the agent whose key opened it.
 */
export class McpSession {
  readonly #address: string;
  readonly #key: string;
  readonly #sessionId: string;
  readonly #fetcher: Fetcher;

  private constructor(address: string, key: string, sessionId: string, fetcher: Fetcher) {
    this.#address = address;
    this.#key = key;
    this.#sessionId = sessionId;
    this.#fetcher = fetcher;
  }

  /**
   * Opens a session at `address` with `key`: initialize, then the initialized notification. Throws
   * an `ArgumentError` for an address that is not the local gateway and an `IOError` when the
   * gateway refuses or answers no session.
   */
  static async open(
    address: string,
    key: string,
    fetcher: Fetcher = fetch,
    timeoutMs: number = REQUEST_TIMEOUT_MS,
  ): Promise<McpSession> {
    const url = checkGatewayUrl(address).href;
    const body = jsonRpcRequest(1, "initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "notorious-code-mode-smoke", version: "1" },
    });
    const response = await send(fetcher, url, key, null, body, timeoutMs);
    const sessionId = response.headers.get("mcp-session-id");
    if (response.status !== 200 || sessionId === null) {
      throw new IOError({ message: `the gateway refused to start a session (${response.status})` });
    }
    const session = new McpSession(url, key, read(text({ min: 1, max: 200 }), sessionId), fetcher);
    await session.#notify(jsonRpcNotification("notifications/initialized"), timeoutMs);
    return session;
  }

  /**
   * Runs `script` as request `requestId`, and answers how it ended and how long it took. A request
   * not answered within `timeoutMs` throws a `TimeoutError`.
   */
  async run(script: string, requestId: number, timeoutMs: number): Promise<TimedOutcome> {
    const started = performance.now();
    const response = await send(
      this.#fetcher,
      this.#address,
      this.#key,
      this.#sessionId,
      runRequest(requestId, script),
      timeoutMs,
    );
    const outcome = runOutcome(readReply(await response.text()));
    return { ...outcome, elapsedMs: performance.now() - started };
  }

  /**
   * Tells the gateway to cancel request `requestId`, as an MCP client does.
   */
  async cancel(requestId: number): Promise<void> {
    await this.#notify(cancelNotification(requestId), REQUEST_TIMEOUT_MS);
  }

  /**
   * Ends the session. A gateway that is already gone is not an error here: the session is over.
   */
  async close(): Promise<void> {
    try {
      const response = await this.#fetcher(this.#address, {
        method: "DELETE",
        headers: headers(this.#key, this.#sessionId),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      await response.body?.cancel();
    } catch (error) {
      // The app may have ended already; only a refusal to connect or a timeout is expected.
      if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
    }
  }

  async #notify(body: string, timeoutMs: number): Promise<void> {
    const response = await send(
      this.#fetcher,
      this.#address,
      this.#key,
      this.#sessionId,
      body,
      timeoutMs,
    );
    await response.body?.cancel();
    if (response.status !== 202 && response.status !== 200) {
      throw new IOError({ message: `the gateway answered a notification with ${response.status}` });
    }
  }
}

/**
 * The headers of every request: the key, the session once there is one, and the types.
 */
function headers(key: string, sessionId: string | null): Record<string, string> {
  return {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${key}`,
    ...(sessionId === null ? {} : { "mcp-session-id": sessionId }),
  };
}

/**
 * Posts `body`, and throws a `TimeoutError` when the gateway does not answer in `timeoutMs`.
 */
async function send(
  fetcher: Fetcher,
  url: string,
  key: string,
  sessionId: string | null,
  body: string,
  timeoutMs: number,
): Promise<Response> {
  try {
    return await fetcher(url, {
      method: "POST",
      headers: headers(key, sessionId),
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    // The abort signal's own timeout is the one failure given a name here.
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new TimeoutError({ message: `the gateway did not answer within ${timeoutMs} ms` });
    }
    throw error;
  }
}
