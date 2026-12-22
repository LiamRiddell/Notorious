/**
 * @module
 * The stdio shim, for MCP clients that only start a program and talk to it over standard
 * input and output. It forwards each line it reads (one JSON-RPC message) to the gateway's
 * HTTP endpoint, writes each response back as one line, and once the session has started,
 * forwards the session's notifications from the event stream as lines too.
 *
 * It holds no state of its own beyond the session id, so the agent is the same writer,
 * with the same scope and locks, as it would be over HTTP.
 */
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * What the shim needs: where the endpoint is, the access token if one is set, and the
 * streams to read and write (standard input and output when run as a program).
 */
export interface ShimOptions {
  readonly url: string;
  readonly token: string | null;
  readonly input: ReadableStream<Uint8Array>;
  readonly output: WritableStream<Uint8Array>;
}

/**
 * Splits a stream of bytes into lines of text.
 */
async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of stream) {
    buffered += decoder.decode(chunk, { stream: true });
    let end = buffered.indexOf("\n");
    while (end !== -1) {
      yield buffered.slice(0, end).replace(/\r$/, "");
      buffered = buffered.slice(end + 1);
      end = buffered.indexOf("\n");
    }
  }
  if (buffered.trim() !== "") yield buffered;
}

/**
 * Reads the `data:` lines of server-sent events, one message per event.
 */
async function* events(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let data: string[] = [];
  for await (const line of lines(stream)) {
    if (line === "") {
      if (data.length > 0) yield data.join("\n");
      data = [];
    } else if (line.startsWith("data:")) {
      data.push(line.slice(5).trimStart());
    }
  }
}

/**
 * Runs the shim until its input ends, then ends the session.
 */
export async function runShim(options: ShimOptions): Promise<void> {
  const writer = options.output.getWriter();
  const encoder = new TextEncoder();
  const write = (text: string) => writer.write(encoder.encode(`${text}\n`));
  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    ...(options.token === null ? {} : { authorization: `Bearer ${options.token}` }),
    ...(session === null ? {} : { "mcp-session-id": session }),
    ...extra,
  });
  let session: string | null = null;
  const listening = new AbortController();

  // Forwards the session's notifications until the shim ends.
  const listen = async () => {
    const response = await fetch(options.url, {
      headers: headers({ accept: "text/event-stream" }),
      signal: listening.signal,
    });
    if (!response.ok || response.body === null) return;
    for await (const message of events(response.body)) await write(message);
  };

  for await (const line of lines(options.input)) {
    if (line.trim() === "") continue;
    const response = await fetch(options.url, {
      method: "POST",
      headers: headers({
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      }),
      body: line,
    });
    const started = response.headers.get("mcp-session-id");
    if (session === null && started !== null) {
      session = started;
      // Listening ends by abort once the input ends; any other end of it is logged.
      listen().catch((error) => loggedFallback(error, undefined, "process", DOMException));
    }
    const text = await response.text();
    // A notification is answered with 202 and no body; anything else goes back as one line.
    if (response.status === 202 || text === "") continue;
    await write(
      response.headers.get("content-type")?.includes("json") ? text : JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32603,
          message: `the gateway answered ${response.status}: ${text.slice(0, 200)}`,
        },
      }),
    );
  }
  listening.abort();
  if (session !== null) {
    await fetch(options.url, { method: "DELETE", headers: headers() }).then((response) =>
      response.body?.cancel()
    );
  }
  await writer.close();
}
