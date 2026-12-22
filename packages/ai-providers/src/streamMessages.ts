/**
 * @module
 * The messages a turn's history and tools are made of, as the shell host sends them to the stream
 * worker and as the core worker sends them to the shell host (ADR-0536). One definition, read by
 * both ends, so the core, the host and the worker refuse the same input. It imports nothing that
 * loads the AI SDK, so the core worker can import it.
 */
import {
  dictionary,
  list,
  literal,
  object,
  text,
  unknownValue,
  variant,
} from "@notorious/validation";
import { MAX_TOOL_INPUT_CHARACTERS } from "./toolInput.ts";

/**
 * The most characters one message of the history holds: 100 messages of 200,000 characters at most,
 * so one start message holds some 20 MB, not 200.
 */
export const MAX_STREAM_TEXT = 200_000;

/**
 * The most messages a turn's history holds.
 */
export const MAX_STREAM_MESSAGES = 100;

/**
 * The most tools a turn offers.
 */
export const MAX_STREAM_TOOLS = 16;

/**
 * One message of a turn's history: the system's words, the person's, the model's (with the calls it
 * asked for) and a tool's result.
 */
export const STREAM_MESSAGE = variant("role", [
  object({ role: literal("system"), text: text({ max: MAX_STREAM_TEXT }) }),
  object({ role: literal("user"), text: text({ max: MAX_STREAM_TEXT }) }),
  object({
    role: literal("assistant"),
    text: text({ max: MAX_STREAM_TEXT }),
    calls: list(
      object({
        id: text({ min: 1, max: 128 }),
        name: text({ min: 1, max: 64 }),
        arguments: text({ max: MAX_TOOL_INPUT_CHARACTERS }),
      }),
      { max: 16 },
    ),
  }),
  object({
    role: literal("tool"),
    callId: text({ min: 1, max: 128 }),
    name: text({ min: 1, max: 64 }),
    text: text({ max: MAX_STREAM_TEXT }),
  }),
]);

/**
 * One tool the turn offers: its name, what it does and the JSON Schema of its input.
 */
export const STREAM_TOOL = object({
  name: text({ min: 1, max: 64 }),
  description: text({ max: 10_000 }),
  parameters: dictionary(unknownValue(), { max: 64 }),
});
