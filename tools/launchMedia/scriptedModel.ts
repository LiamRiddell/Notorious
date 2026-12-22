/**
 * @module
 * A scripted model for the launch media: an OpenAI-style server on 127.0.0.1 that answers the
 * built-in agent's chat turns with replies written ahead of time, so a recording of the real chat,
 * its real approval card and its real tools is the same every run and needs no key and no network.
 * It is never presented as a commercial model: it lists two models, `scripted-demo` and
 * `scripted-demo-fast`, and both say so by name.
 *
 * A script is a list of turns. A turn names the words the person's last message holds and the
 * replies to give, one for each round the agent asks in (the first round answers the person's
 * message, the next answers the tool results). A reply says some words and may call tools, which
 * the app runs through its own approval card and its own gateway. The server answers only
 * `GET /v1/models` and `POST /v1/chat/completions`, reads a request body of at most 1 MB, and
 * keeps nothing of what it is asked but the tool names the app offered.
 *
 * ```mermaid
 * flowchart LR
 *   Ask["POST /v1/chat/completions"] --> Last["the person's last message"]
 *   Last --> Turn["the turn whose words it holds"]
 *   Turn --> Round["the round: assistant messages since"]
 *   Round --> Reply["words, then tool calls"]
 *   Reply --> Lines["server-sent lines, a word at a time"]
 * ```
 */
import { checkJson, fieldsOf, list, optional, text, unknownValue } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { boundedBody } from "../smoke/standInModel.ts";

/**
 * The models the scripted server lists, in the order the model menu shows them.
 */
export const SCRIPTED_MODELS: readonly string[] = ["scripted-demo", "scripted-demo-fast"];

/**
 * How long the server waits between two words of a reply, in milliseconds.
 */
export const WORD_DELAY_MS = 45;

/**
 * One tool the scripted model calls: the name the app offers it under and its arguments.
 */
export interface ScriptedToolCall {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

/**
 * One reply: the words the model says, then the tools it calls.
 */
export interface ScriptedReply {
  readonly words: string;
  readonly toolCalls: readonly ScriptedToolCall[];
  /**
   * How long the server waits after the words, before the tool calls, in milliseconds. A clip that
   * shows the agent at work over several seconds uses it to pace the calls; none means no wait.
   */
  readonly pauseMs?: number;
}

/**
 * The replies to one kind of message, one for each round the agent asks in.
 */
export interface ScriptedTurn {
  /**
   * Words the person's last message holds, compared without case.
   */
  readonly whenAskedAbout: string;
  readonly rounds: readonly ScriptedReply[];
}

/**
 * The script a server answers with: the turns themselves, or a function that gives them when a
 * request comes, for a script that names a board made after the server started.
 */
export type ScriptSource = readonly ScriptedTurn[] | (() => readonly ScriptedTurn[]);

/**
 * What a message of a request holds that the server reads.
 */
export interface RequestMessage {
  readonly role: string;
  readonly text: string;
}

/**
 * The reply to a message no turn of the script matches.
 */
export const FALLBACK_REPLY: ScriptedReply = {
  words: "This is a scripted demo model, so it only answers the questions written for the demo.",
  toolCalls: [],
};

/**
 * The fields of a chat completion request the server reads.
 */
const REQUEST = fieldsOf({
  stream: optional(unknownValue()),
  messages: optional(list(
    fieldsOf({ role: text({ max: 40 }), content: optional(unknownValue()) }),
    { max: 10_000 },
  )),
  tools: optional(list(
    fieldsOf({ function: optional(fieldsOf({ name: optional(text({ max: 200 })) })) }),
    { max: 1_000 },
  )),
});

/**
 * The words of a message's content: the text itself, or the text parts of a list of parts.
 */
export function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part): string => {
      const words = part instanceof Object ? Reflect.get(part, "text") : undefined;
      return typeof words === "string" ? words : "";
    })
    .join("\n");
}

/**
 * The reply the script gives to `messages`: the turn whose words the last message of the person
 * holds, at the round given by how many assistant messages came after it, the last round again
 * when the agent asks more often than the turn has rounds.
 */
export function chooseReply(
  script: readonly ScriptedTurn[],
  messages: readonly RequestMessage[],
): ScriptedReply {
  const lastPerson = messages.map((message) => message.role).lastIndexOf("user");
  if (lastPerson < 0) return FALLBACK_REPLY;
  const asked = (messages[lastPerson]?.text ?? "").toLowerCase();
  const turn = script.find((each) => asked.includes(each.whenAskedAbout.toLowerCase()));
  if (turn === undefined || turn.rounds.length === 0) return FALLBACK_REPLY;
  const round = messages.slice(lastPerson + 1).filter((message) => message.role === "assistant")
    .length;
  return turn.rounds[Math.min(round, turn.rounds.length - 1)] ?? FALLBACK_REPLY;
}

/**
 * The words of a reply as the pieces a stream sends, each word with the space before it. Blank
 * lines at the start stay, so a reply that follows an earlier one in the same message can begin a
 * new paragraph.
 */
export function wordPieces(words: string): string[] {
  const lead = /^\n+/.exec(words)?.[0] ?? "";
  const pieces = words.slice(lead.length).split(" ").filter((word) => word !== "").map((
    word,
    index,
  ) => index === 0 ? word : ` ${word}`);
  return lead === "" ? pieces : [lead + (pieces[0] ?? ""), ...pieces.slice(1)];
}

/**
 * One server-sent event line carrying `delta`, as an OpenAI-style server writes it.
 */
export function chunkLine(
  model: string,
  delta: Readonly<Record<string, unknown>>,
  finish: string | null,
): string {
  const chunk = {
    id: "chatcmpl-scripted",
    object: "chat.completion.chunk",
    created: 1_764_720_000,
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

/**
 * The line that starts one tool call: its id, its name and all of its arguments as JSON text. The
 * id is `call_<index>` in the first answer of a server and carries the answer's `serial` after
 * that, because the agent runs a call once for each id it sees, so a turn of many rounds with one
 * call each needs an id of its own for every call.
 */
export function toolCallLine(
  model: string,
  index: number,
  call: ScriptedToolCall,
  serial = 0,
): string {
  const delta = {
    tool_calls: [{
      index,
      id: serial === 0 ? `call_${index}` : `call_${serial}_${index}`,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    }],
  };
  return chunkLine(model, delta, null);
}

/**
 * The lines that close a stream: the finish, the usage, then `[DONE]`.
 */
export function closingLines(model: string, finish: "stop" | "tool_calls"): string {
  const usage = {
    id: "chatcmpl-scripted",
    object: "chat.completion.chunk",
    created: 1_764_720_000,
    model,
    choices: [],
    usage: { prompt_tokens: 20, completion_tokens: 80, total_tokens: 100 },
  };
  return `${chunkLine(model, {}, finish)}data: ${JSON.stringify(usage)}\n\ndata: [DONE]\n\n`;
}

/**
 * The body of `GET /v1/models`.
 */
export function modelListBody(): string {
  return JSON.stringify({
    object: "list",
    data: SCRIPTED_MODELS.map((id) => ({ id, object: "model" })),
  });
}

/**
 * The body of a reply to a request that did not ask to stream.
 */
export function completionBody(model: string, reply: ScriptedReply): string {
  return JSON.stringify({
    id: "chatcmpl-scripted",
    object: "chat.completion",
    created: 1_764_720_000,
    model,
    choices: [{
      index: 0,
      finish_reason: "stop",
      message: { role: "assistant", content: reply.words },
    }],
    usage: { prompt_tokens: 20, completion_tokens: 80, total_tokens: 100 },
  });
}

/**
 * What a running scripted server offers its caller.
 */
export interface ScriptedServer {
  /**
   * `http://127.0.0.1:<port>/v1`, the address a provider is set up with.
   */
  readonly address: string;
  /**
   * The tool names the app offered in its last request.
   */
  readonly offeredTools: () => readonly string[];
  /**
   * Stops the server, ending a reply that is still being sent.
   */
  close(): Promise<void>;
}

/**
 * Waits `ms` milliseconds, or less when `closed` aborts.
 */
function pause(ms: number, closed: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    closed.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/**
 * The streamed answer: the words a piece at a time, then each tool call, then the close.
 */
function streamAnswer(
  reply: ScriptedReply,
  model: string,
  stopped: AbortSignal,
  serial: number,
): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(
        encoder.encode(chunkLine(model, { role: "assistant", content: "" }, null)),
      );
      for (const piece of wordPieces(reply.words)) {
        if (stopped.aborted) return controller.close();
        controller.enqueue(encoder.encode(chunkLine(model, { content: piece }, null)));
        await pause(WORD_DELAY_MS, stopped);
      }
      if (reply.pauseMs !== undefined) await pause(reply.pauseMs, stopped);
      reply.toolCalls.forEach((call, index) => {
        controller.enqueue(encoder.encode(toolCallLine(model, index, call, serial)));
      });
      const finish = reply.toolCalls.length > 0 ? "tool_calls" : "stop";
      controller.enqueue(encoder.encode(closingLines(model, finish)));
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/**
 * Starts the scripted server on a free port of 127.0.0.1, answering as `script` says. A server that
 * cannot start throws an `InvalidOperationError`.
 */
export function startScriptedModel(script: ScriptSource): ScriptedServer {
  const stopped = new AbortController();
  let offered: readonly string[] = [];
  let answers = 0;
  // One handler answers both routes: the model list and the chat completion.
  const handle = async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/v1/models") {
      return new Response(modelListBody(), { headers: { "content-type": "application/json" } });
    }
    if (request.method !== "POST" || path !== "/v1/chat/completions") {
      return new Response("not found", { status: 404 });
    }
    const body = await boundedBody(request);
    if (body === null) return new Response("too large", { status: 413 });
    const read = checkJson(REQUEST, body);
    if (!read.ok) return new Response("not a chat request", { status: 400 });
    // The reply is chosen from what the person asked last and how many replies followed it.
    const messages = (read.value.messages ?? []).map((message) => ({
      role: message.role,
      text: contentText(message.content),
    }));
    offered = (read.value.tools ?? []).flatMap((tool) => tool.function?.name ?? []);
    const reply = chooseReply(typeof script === "function" ? script() : script, messages);
    const model = SCRIPTED_MODELS[0] ?? "scripted-demo";
    if (read.value.stream !== true) {
      return new Response(completionBody(model, reply), {
        headers: { "content-type": "application/json" },
      });
    }
    answers += 1;
    return streamAnswer(reply, model, stopped.signal, answers - 1);
  };
  try {
    const server = Deno.serve(
      { hostname: "127.0.0.1", port: 0, signal: stopped.signal, onListen: () => {} },
      handle,
    );
    return {
      address: `http://127.0.0.1:${server.addr.port}/v1`,
      offeredTools: () => offered,
      async close() {
        stopped.abort();
        await server.finished;
      },
    };
  } catch (error) {
    throw new InvalidOperationError({
      message: "the scripted model server could not start",
      cause: error,
    });
  }
}
