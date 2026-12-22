/**
 * @module
 * The driver for a model the owner names (#1772, ADR-0471, ADR-0413 decision 19). It reads nothing
 * of the owner's app: no app state, no app data folder, no settings. It starts only from an
 * explicit input the owner supplies at the time of the run:
 *
 * - `--model <name>`: the model's id at its provider;
 * - `--endpoint <url>`: the provider's chat completions address;
 * - `--key-entry <Notorious/model/id>`: the one credential store entry the key is read from, named
 *   by the owner, or `--no-key` for a model that needs none.
 *
 * Without all of these (a key source being one of the last two) `readOwnerInput` refuses with a
 * typed error, and nothing is read, opened or sent. The key is read from the named entry alone,
 * through the same credential worker the app uses, and lives in this closure for the run: it is sent
 * to the endpoint in the `authorization` header by the app's own provider adapter, and never
 * printed, logged, kept in a record or written into a report. `leaks` lets the report writer check
 * a text for it without the harness holding it.
 *
 * The provider's own usage fields are read from each reply, so the tokens are the provider's, not
 * an estimate; a provider that reports none is estimated and the report says so.
 */
import {
  callAddress,
  chatCompletionsProvider,
  type Fetcher,
  type ModelCall,
} from "@notorious/core";
import type { SecretPort } from "@notorious/core";
import { SECRET_TARGET } from "@notorious/protocol";
import { check, fieldsOf, number, optional } from "@notorious/validation";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { estimateUsage, type ModelDriver, type ModelTurn, type TokenUsage } from "./modelDriver.ts";

/**
 * What the owner supplies for a run.
 */
export interface OwnerInput {
  readonly model: string;
  readonly endpoint: string;
  /**
   * The credential store entry the key is read from, or null for a model that needs none.
   */
  readonly keyEntry: string | null;
}

/**
 * The value after `flag` in `args`, or undefined.
 */
function flagValue(args: readonly string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  const value = at < 0 ? undefined : args[at + 1];
  return value === undefined || value.startsWith("--") ? undefined : value;
}

/**
 * Reads the owner's explicit input from the command line, or refuses with a typed error that
 * says which flag is missing. Nothing else is read: no environment variable, no file, no setting.
 * The key entry must be a Notorious model entry, so the harness cannot be pointed at another
 * credential.
 */
export function readOwnerInput(args: readonly string[]): OwnerInput {
  const model = flagValue(args, "--model");
  const endpoint = flagValue(args, "--endpoint");
  const keyEntry = flagValue(args, "--key-entry");
  const noKey = args.includes("--no-key");
  const missing = (argument: string) =>
    new ArgumentError({
      message: `the evaluation needs ${argument} from the owner`,
      context: { argument },
    });
  if (model === undefined || model.trim() === "") throw missing("--model");
  if (endpoint === undefined || callAddress(endpoint, endpoint.startsWith("http://")) === null) {
    throw missing("--endpoint (a valid address)");
  }
  if (noKey === (keyEntry !== undefined)) throw missing("exactly one of --key-entry and --no-key");
  if (keyEntry !== undefined) {
    const named = check(SECRET_TARGET, keyEntry);
    if (!named.ok || !keyEntry.startsWith("Notorious/model/")) {
      throw missing("--key-entry as Notorious/model/<id>");
    }
  }
  return { model, endpoint, keyEntry: keyEntry ?? null };
}

/**
 * Opens the driver for the owner's input. The key, when one is named, is read from that one entry
 * of `secrets` and nowhere else; an entry with nothing in it is refused without a word of it.
 */
export async function openOwnerDriver(
  input: OwnerInput,
  secrets: SecretPort,
): Promise<ModelDriver> {
  let key: string | null = null;
  if (input.keyEntry !== null) {
    key = await secrets.get(input.keyEntry);
    if (key === null || !/^[!-~]+$/.test(key)) {
      throw new NotFoundError({
        message: "the named credential entry holds no usable key",
        context: { what: "key" },
      });
    }
  }
  return providerDriver(input.model, input.endpoint, key);
}

/**
 * The part of a chat completions reply that says what a call cost.
 */
const USAGE_REPLY = fieldsOf({
  usage: optional(fieldsOf({
    prompt_tokens: number({ min: 0, max: 1_000_000_000, whole: true }),
    completion_tokens: number({ min: 0, max: 1_000_000_000, whole: true }),
  })),
});

/**
 * What the provider said a call cost, or null when it said nothing readable.
 */
function usageOf(body: unknown): TokenUsage | null {
  const read = check(USAGE_REPLY, body);
  if (!read.ok || read.value.usage === undefined) return null;
  return {
    input: read.value.usage.prompt_tokens,
    output: read.value.usage.completion_tokens,
    estimated: false,
  };
}

/**
 * A driver over the app's own provider adapter. It holds the address and the key and nothing
 * else, and swaps them into each call, since the loop is given neither.
 */
function providerDriver(
  model: string,
  endpoint: string,
  key: string | null,
): ModelDriver {
  return {
    provider: "owner-supplied",
    model,
    leaks: (text) => key !== null && key !== "" && text.includes(key),
    async complete(call: ModelCall): Promise<ModelTurn> {
      let usage: TokenUsage | null = null;
      let reading: Promise<void> = Promise.resolve();
      // The reply is read twice: once by the adapter, and a copy here for the usage fields.
      const fetcher: Fetcher = async (url, request) => {
        const response = await fetch(url, request);
        reading = response.clone().json().then(
          (body: unknown) => {
            usage = usageOf(body);
          },
          (error: unknown) => {
            logFailure(error);
          },
        );
        return response;
      };
      const outcome = await chatCompletionsProvider.complete(
        { ...call, endpoint, model, key },
        fetcher,
      );
      await reading;
      return { outcome, usage: usage ?? estimateUsage(call, outcome) };
    },
  };
}
