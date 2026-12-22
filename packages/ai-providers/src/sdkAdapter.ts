/**
 * @module
 * The SDK's models for our servers (ADR-0530 decision 1, amended by ADR-0532): `@ai-sdk/openai-compatible`
 * for every OpenAI-style server (hosted, OpenRouter, Ollama, LM Studio, llama.cpp, vLLM) and the message
 * model of `@ai-sdk/anthropic` for Anthropic's own messages API, wrapped by what the SDK does not do for
 * local servers: asking again without tools when a model cannot call them, reading a reply whole when a
 * server does not stream, and saying so once. The wrapper also turns the SDK's errors into ours. The loop
 * that calls this model is `streamText` of the `ai` package, in `turnRunner.ts`.
 *
 * Nothing here reads the environment or the disk, logs, or makes a request except through the
 * `fetch` it is given. The key goes in as the request's header and nowhere else.
 *
 * ```mermaid
 * flowchart LR
 *   Config[SdkProviderConfig] --> Base[LanguageModelV4 of the SDK]
 *   Base --> Capable[CapableModel: the wrapper]
 *   Capable -->|doStream| Parts[SDK stream parts]
 *   Capable -->|doGenerate when the server does not stream| Parts
 *   Capable -->|no tools, no usage, no streaming| Notices[takeNotices]
 *   Capable -->|error| Errors[mapSdkFailure: our typed errors]
 * ```
 */
import { AnthropicMessagesLanguageModel } from "@ai-sdk/anthropic/internal";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  APICallError,
  type LanguageModelV4,
  type LanguageModelV4CallOptions,
  type LanguageModelV4StreamPart,
  type LanguageModelV4StreamResult,
} from "@ai-sdk/provider";
import { isNotoriousError, type NotoriousError } from "@notorious/validation/errors";
import type { CheckedAddress } from "./addressRule.ts";
import {
  BUSY_STATUSES,
  ModelBusyError,
  ModelCanceledError,
  ModelConnectionLostError,
  ModelNotProtocolError,
  ModelRejectedError,
  ModelUnreachableError,
} from "./modelErrors.ts";
import type { CapabilityNotice } from "./providerTypes.ts";

/**
 * The request shapes the adapter speaks.
 */
export type SdkKind = "openai-compatible" | "anthropic";

/**
 * What one model is built from. The `fetcher` is the fenced `fetch`; the key is null for a server
 * that needs none.
 */
export interface SdkProviderConfig {
  readonly kind: SdkKind;
  readonly address: CheckedAddress;
  readonly model: string;
  readonly key: string | null;
  readonly fetcher: typeof fetch;
}

/**
 * Builds the SDK's language model for a config. Anthropic's class is imported from the package's
 * internal entry because its public entry builds a default provider at import, which reads the
 * environment.
 */
function languageModelOf(config: SdkProviderConfig): LanguageModelV4 {
  const { kind, address, model, key, fetcher } = config;
  if (kind === "anthropic") {
    return new AnthropicMessagesLanguageModel(model, {
      provider: "anthropic.messages",
      baseURL: address.base,
      headers: { "x-api-key": key ?? undefined, "anthropic-version": "2023-06-01" },
      fetch: fetcher,
    });
  }
  const provider = createOpenAICompatible({
    name: "notorious",
    baseURL: address.base,
    ...(key === null ? {} : { apiKey: key }),
    fetch: fetcher,
    includeUsage: true,
  });
  return provider(model);
}

/**
 * The first typed error of ours in an error's chain of causes, looking a few levels down.
 */
function typedCause(error: unknown): NotoriousError | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (isNotoriousError(current)) return current;
    current = current.cause;
  }
  return null;
}

/**
 * Our typed error for what the SDK or the `fetch` threw. Our own errors pass through; a status
 * becomes a `ModelRejectedError` that keeps only the number; a malformed reply becomes
 * `ModelNotProtocolError`. The SDK's message, which can hold a server's words, is never kept.
 */
export function mapSdkFailure(error: unknown): unknown {
  if (isNotoriousError(error)) return error;
  // The SDK wraps what a `fetch` threw; an error of ours underneath is the real reason.
  const underneath = typedCause(error);
  if (underneath !== null) return underneath;
  if (APICallError.isInstance(error)) {
    if (error.statusCode === undefined) {
      return new ModelUnreachableError("the model server answered with no status", error);
    }
    // A status that is no error (the SDK's "failed to process successful response") is a reply that
    // stopped part way: the connection dropped while its body was being read.
    if (error.statusCode < 400) return new ModelConnectionLostError();
    return BUSY_STATUSES.has(error.statusCode)
      ? new ModelBusyError(error.statusCode)
      : new ModelRejectedError(error.statusCode);
  }
  if (error instanceof Error && error.name === "AbortError") return new ModelCanceledError();
  if (error instanceof Error && /^AI_/.test(error.name)) {
    return new ModelNotProtocolError("the reply did not read as the protocol");
  }
  // A value that is no error at all holds a server's words; it is replaced, not passed on.
  return error instanceof Error
    ? error
    : new ModelNotProtocolError("the reply held an error of its own");
}

/**
 * The phrases servers use to say the model cannot call tools: Ollama's "does not support tools",
 * and the same said as "tool calling is not supported", "tools are not supported" or "no function
 * calling". A 400 about a bad tool schema or a bad function name does not match, so it is an honest
 * refusal and the tools stay on.
 */
const NO_TOOLS_PHRASE = new RegExp(
  "(does not|doesn't|do not|cannot|can't|not) (support|supported|use|allow)( the use of)? " +
    "(tools?|tool[ -](calling|use)|function[ -]calling|functions)|" +
    "(tools?|tool[ -](calling|use)|function[ -]calling) (is|are|was) (not |un)supported",
  "i",
);

/**
 * True when a server refused a request because the model cannot call tools: a 400 or 422 whose
 * body says so in one of the known phrases.
 */
function refusesTools(error: unknown): boolean {
  if (!APICallError.isInstance(error)) return false;
  const status = error.statusCode ?? 0;
  return (status === 400 || status === 422) && NO_TOOLS_PHRASE.test(error.responseBody ?? "");
}

/**
 * True for an SDK error that says the reply did not read (not one of ours from the `fetch`, such as
 * a page, and not a status).
 */
function isSdkReadFailure(error: unknown): boolean {
  return !isNotoriousError(error) && !APICallError.isInstance(error) && error instanceof Error &&
    /^AI_/.test(error.name);
}

/**
 * Reads an SDK stream part by part and lets go of it when the reader stops early.
 */
async function* readStream(
  stream: ReadableStream<LanguageModelV4StreamPart>,
): AsyncGenerator<LanguageModelV4StreamPart> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch((error: unknown) => {
      // A stream that already failed cannot be canceled again; its failure was thrown above.
      if (!(error instanceof Error)) throw error;
    });
    reader.releaseLock();
  }
}

/**
 * The parts of a stream that are the model's own words or calls: once one has gone out, a failed
 * stream is a failure and not a server that does not stream.
 */
const CONTENT_PARTS: ReadonlySet<string> = new Set([
  "text-delta",
  "tool-input-start",
  "tool-input-delta",
  "tool-call",
]);

/**
 * True when the SDK's usage carries no token counts at all.
 */
function hasNoUsage(part: Extract<LanguageModelV4StreamPart, { type: "finish" }>): boolean {
  return part.usage.inputTokens.total === undefined &&
    part.usage.outputTokens.total === undefined;
}

/**
 * The SDK's model with what it has learned about its server: whether it takes tools, whether it
 * streams, whether it reports usage. Each of the three is said once, as a notice the turn passes on.
 */
class CapabilityModel implements LanguageModelV4 {
  readonly specificationVersion = "v4";
  readonly provider: string;
  readonly modelId: string;
  readonly supportedUrls: LanguageModelV4["supportedUrls"];
  readonly #base: LanguageModelV4;
  #toolsSupported = true;
  #usageNoticeGiven = false;
  #notices: CapabilityNotice[] = [];

  constructor(base: LanguageModelV4) {
    this.#base = base;
    this.provider = base.provider;
    this.modelId = base.modelId;
    this.supportedUrls = base.supportedUrls;
  }

  /**
   * The notices given since the last call, once each.
   */
  takeNotices(): CapabilityNotice[] {
    const taken = this.#notices;
    this.#notices = [];
    return taken;
  }

  doGenerate(options: LanguageModelV4CallOptions): ReturnType<LanguageModelV4["doGenerate"]> {
    return this.#base.doGenerate(options);
  }

  async doStream(options: LanguageModelV4CallOptions): Promise<LanguageModelV4StreamResult> {
    const offered = this.#toolsSupported ? options : withoutTools(options);
    try {
      return await this.#attempt(offered);
    } catch (error) {
      const hadTools = offered.tools !== undefined && offered.tools.length > 0;
      if (!hadTools || !refusesTools(error)) throw mapSdkFailure(error);
      this.#toolsSupported = false;
      this.#notices.push("no-tools");
      try {
        return await this.#attempt(withoutTools(options));
      } catch (second) {
        throw mapSdkFailure(second);
      }
    }
  }

  /**
   * One request; its stream is guarded so a server that did not stream is read whole.
   */
  async #attempt(options: LanguageModelV4CallOptions): Promise<LanguageModelV4StreamResult> {
    const result = await this.#base.doStream(options);
    return { ...result, stream: ReadableStream.from(this.#guarded(result.stream, options)) };
  }

  /**
   * The stream's parts, with usage noticed and a reply that did not read as a stream, before any word
   * of it, asked for again without streaming.
   */
  async *#guarded(
    source: ReadableStream<LanguageModelV4StreamPart>,
    options: LanguageModelV4CallOptions,
  ): AsyncGenerator<LanguageModelV4StreamPart> {
    let sawContent = false;
    try {
      for await (const part of readStream(source)) {
        if (part.type === "error") throw typedStreamError(part.error);
        if (CONTENT_PARTS.has(part.type)) sawContent = true;
        if (part.type === "finish") this.#noteUsage(part);
        yield part;
        if (part.type === "finish") return;
      }
    } catch (error) {
      // Only a reply that did not read as a stream, before any word of it, is asked for again.
      if (sawContent || !isSdkReadFailure(error)) throw mapSdkFailure(error);
    }
    yield* this.#generated(options);
  }

  /**
   * A server that did not stream (its reply was one JSON body, so the stream held nothing): the same
   * request without streaming, given back as the parts a stream would have held.
   */
  async *#generated(
    options: LanguageModelV4CallOptions,
  ): AsyncGenerator<LanguageModelV4StreamPart> {
    // The reply is read whole, then given back as the parts a stream would have held.
    let result: Awaited<ReturnType<LanguageModelV4["doGenerate"]>>;
    try {
      result = await this.#base.doGenerate(options);
    } catch (error) {
      throw mapSdkFailure(error);
    }
    this.#notices.push("no-streaming");
    yield { type: "stream-start", warnings: result.warnings };
    let index = 0;
    for (const part of result.content) {
      if (part.type === "text" && part.text !== "") {
        const id = `text-${index}`;
        index += 1;
        yield { type: "text-start", id };
        yield { type: "text-delta", id, delta: part.text };
        yield { type: "text-end", id };
      }
      if (part.type === "tool-call") yield part;
    }
    const finish = {
      type: "finish" as const,
      finishReason: result.finishReason,
      usage: result.usage,
    };
    this.#noteUsage(finish);
    yield finish;
  }

  #noteUsage(part: Extract<LanguageModelV4StreamPart, { type: "finish" }>): void {
    if (this.#usageNoticeGiven || !hasNoUsage(part)) return;
    this.#usageNoticeGiven = true;
    this.#notices.push("no-streaming-usage");
  }
}

/**
 * The call options with no tools offered.
 */
function withoutTools(options: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
  const { tools: _tools, toolChoice: _choice, ...rest } = options;
  return rest;
}

/**
 * The words an OpenAI-style server gives as the code of an in-stream error when it is busy or limiting
 * requests (OpenAI, OpenRouter and its upstream providers): only the code is read, never the message.
 */
const BUSY_CODE_WORDS =
  /^(rate_limit|server_error|overloaded|service_unavailable|timeout|engine_overloaded)/i;

/**
 * The status that stands for a busy server when a stream's in-band error object names one by its
 * `code`, a number or one of the known words; null for any other error object. The object's message
 * is never read.
 */
function busyStatusOf(error: unknown): number | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const { code } = error;
  if (typeof code === "number") return BUSY_STATUSES.has(code) ? code : null;
  if (typeof code !== "string" || !BUSY_CODE_WORDS.test(code)) return null;
  return /^rate_limit/i.test(code) ? 429 : 503;
}

/**
 * A server's own error object is its words, not ours: only a real error travels on, and an object
 * that says the server is busy is that, not a reply that failed to read.
 */
function typedStreamError(error: unknown): Error {
  if (error instanceof Error) return error;
  const busy = busyStatusOf(error);
  return busy === null
    ? new ModelNotProtocolError("the stream carried an error of its own")
    : new ModelBusyError(busy);
}

/**
 * A model built for one config, with the notices it has to give.
 */
export interface CapableModel {
  /**
   * The SDK's language model, as `streamText` takes it.
   */
  readonly model: LanguageModelV4;
  /**
   * The capability notices given since the last call, once each per model.
   */
  takeNotices(): CapabilityNotice[];
}

/**
 * The `CapableModel` for a config.
 */
export function createSdkModel(config: SdkProviderConfig): CapableModel {
  const capable = new CapabilityModel(languageModelOf(config));
  return { model: capable, takeNotices: () => capable.takeNotices() };
}
