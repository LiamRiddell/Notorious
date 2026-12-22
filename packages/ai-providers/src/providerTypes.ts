/**
 * @module
 * The messages, tools and notices we own (ADR-0530, ADR-0532): the conversation goes in as these
 * and a turn comes out as the events of `turnRunner.ts`. Nothing here names the AI SDK, so the
 * model worker and the core import this file and never the library; `sdkAdapter.ts` and
 * `turnRunner.ts` are the two files that turn the SDK's shapes into these.
 */

/**
 * One function the model may ask for: its name, a plain description and a JSON Schema for its input.
 */
export interface ProviderTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

/**
 * A call the model asked for, its input already read as an object that holds no prototype name.
 */
export interface ProviderToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
}

/**
 * One message of the conversation sent to the model.
 */
export type ProviderMessage =
  | { readonly role: "system"; readonly text: string }
  | { readonly role: "user"; readonly text: string }
  | {
    readonly role: "assistant";
    readonly text: string;
    readonly toolCalls: readonly ProviderToolCall[];
  }
  | {
    readonly role: "tool";
    readonly toolCallId: string;
    readonly toolName: string;
    readonly text: string;
  };

/**
 * Something the chat says once in calm words because the model cannot do it: it cannot call tools,
 * it sent no usage, or it did not stream.
 */
export type CapabilityNotice = "no-tools" | "no-streaming-usage" | "no-streaming";

/**
 * The most steps one turn asks the model for (agent-chat.md 13, ADR-0337).
 */
export const MAX_TURN_STEPS = 16;

/**
 * The longest a tool name may be, and the characters it may hold.
 */
export const TOOL_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
