/**
 * @module
 * The tools the built-in agent's model is offered, and how each call it asks for is answered
 * (#1441, ADR-0337). The model gets two functions in the chat completions tool call shape:
 * `describe_tool`, which answers one tool's description and the JSON Schema of its arguments,
 * and `call_tool`, which runs one tool by name. The tools are the ones the agent's session
 * offers, the same list an MCP client of the same scope reads from `tools/list`; every call goes
 * through the gateway's own `tools/call`, so the registry, the input schemas, the scope, the
 * budget and the locks are those of an MCP agent.
 *
 * Two functions rather than one per command: a session offers about 170 tools whose schemas
 * come to nearly 300,000 characters, more than many providers take in one request (some refuse
 * past 128 tools), and the model reads a one-line catalog of them instead.
 *
 * A call's arguments and a tool's result are data. A result goes back to the model between
 * RESULT and END RESULT lines, a line in it that imitates a marker indented, so a block's text
 * read through a tool cannot speak as the person. A name the model wrote reaches the thread only
 * when it is a tool name; anything else is "a tool it does not have".
 *
 * ```mermaid
 * flowchart LR
 *   CALL["The model's tool call"] --> WHICH{"describe_tool or call_tool?"}
 *   WHICH -->|"describe_tool"| LIST["The session's tools"]
 *   WHICH -->|"call_tool"| OFFERED{"Offered to this session?"}
 *   OFFERED -->|"no"| REFUSE["Refused by name, said in the thread"]
 *   OFFERED -->|"yes"| GATEWAY["Gateway tools/call: registry, scope, budget, locks"]
 *   GATEWAY --> RESULT["RESULT ... END RESULT, back to the model"]
 *   WHICH -->|"anything else"| REFUSE
 * ```
 */
import { messageText } from "@notorious/protocol";
import { checkJson, object, optional, text, unknownValue } from "@notorious/validation";
import type { ModelTool, ModelToolCall } from "./modelProvider.ts";

/**
 * The function that describes one tool.
 */
export const DESCRIBE_TOOL = "describe_tool";

/**
 * The function that runs one tool.
 */
export const CALL_TOOL = "call_tool";

/**
 * The longest result one call hands back to the model, in characters; the rest is cut and said
 * to be.
 */
export const MAX_TOOL_RESULT = 20_000;

/**
 * A tool the agent's session offers, as `tools/list` describes it.
 */
export interface OfferedTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: unknown;
  /**
   * Whether the tool only reads, as its `readOnlyHint` says. A tool that does not say is taken to
   * change something, so the approval hold (ADR-0541) holds it.
   */
  readonly readOnly?: boolean;
}

/**
 * What one tool call came to: the text the model reads, and the sentence the thread is told when
 * the call was refused (null when it was not).
 */
export interface ToolAnswer {
  readonly text: string;
  readonly refusal: string | null;
  /**
   * The ids of the blocks the call made, as the gateway's structured result lists them; absent
   * when it made none or the result does not say.
   */
  readonly created?: readonly string[];
}

/**
 * The two functions the model is offered.
 */
export const RUN_TOOLS: readonly ModelTool[] = Object.freeze([
  {
    name: DESCRIBE_TOOL,
    description: "Answers what one of the tools listed in your instructions does and the JSON " +
      "Schema of its arguments. Call it before you call a tool for the first time.",
    parameters: {
      type: "object",
      properties: { name: { type: "string", description: "The tool's name, as listed" } },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: CALL_TOOL,
    description: "Runs one of the tools listed in your instructions with its arguments, and " +
      "answers its result or why it was refused.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The tool's name, as listed" },
        arguments: { type: "object", description: "The tool's arguments, as its schema says" },
      },
      required: ["name", "arguments"],
      additionalProperties: false,
    },
  },
]);

/**
 * What `describe_tool` takes.
 */
const DESCRIBE_INPUT = object({ name: text({ min: 1, max: 200 }) });

/**
 * What `call_tool` takes. The arguments are any value here; the gateway reads them against the
 * tool's own schema, refusing a field it does not know, `__proto__` among them.
 */
const CALL_INPUT = object({
  name: text({ min: 1, max: 200 }),
  arguments: optional(unknownValue()),
});

/**
 * A tool name the thread may show: a registered tool's shape, or nothing the model could have
 * written to speak to the person.
 */
const SHOWN_NAME = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * A name the model asked for, as the thread says it.
 */
export function shownTool(name: string): string {
  return SHOWN_NAME.test(name) ? name : "a tool it does not have";
}

/**
 * The catalog the instructions list: one line per tool, its name and title.
 */
export function toolCatalog(tools: readonly OfferedTool[]): string {
  return tools.map((tool) => `- ${tool.name}: ${messageText(tool.title, 120)}`).join("\n");
}

/**
 * Text between a pair of markers, `label` naming what it is: hidden characters out, cut to `max`
 * and said to be, and a line that imitates either marker indented so the text cannot close
 * itself early.
 */
export function fenced(marker: string, label: string, body: string, max: number): string {
  const cleaned = messageText(body, max + 1);
  const cut = cleaned.length > max;
  const pattern = new RegExp(`^\\s*(END )?${marker}\\b`, "i");
  const shown = (cut ? cleaned.slice(0, max) : cleaned)
    .split("\n")
    .map((line) => pattern.test(line) ? `  ${line}` : line)
    .join("\n");
  const name = label.replace(/[^a-z0-9_-]/gi, "").slice(0, 64);
  return `${marker} ${name}\n${shown}${cut ? "\n(cut)" : ""}\nEND ${marker}`;
}

/**
 * A tool's result as the model reads it.
 */
export function resultBlock(tool: string, answer: string): string {
  return fenced("RESULT", tool, answer, MAX_TOOL_RESULT);
}

/**
 * A refusal: what the model reads, and the one sentence the thread is told.
 */
export function refusal(tool: string, why: string): ToolAnswer {
  const reason = messageText(why, 300).replace(/[.\s]+$/, "");
  return {
    text: `Refused: ${reason}.`,
    refusal: `The agent was refused ${shownTool(tool)}: ${reason}.`,
  };
}

/**
 * The refusal of a tool the session does not offer, an app command or a key read among them.
 */
function notOffered(tool: string): ToolAnswer {
  return {
    text: `Refused: ${shownTool(tool)} is not one of your tools.`,
    refusal: `The agent asked for ${shownTool(tool)}, which it may not use.`,
  };
}

/**
 * Answers `describe_tool`: the tool's name, description and argument schema as JSON.
 */
function describe(tools: readonly OfferedTool[], call: ModelToolCall): ToolAnswer {
  const read = checkJson(DESCRIBE_INPUT, call.arguments, "arguments");
  if (!read.ok) return refusal(DESCRIBE_TOOL, `${read.problem.path} ${read.problem.message}`);
  const tool = tools.find((offered) => offered.name === read.value.name);
  if (tool === undefined) return notOffered(read.value.name);
  const { name, description, inputSchema } = tool;
  return { text: JSON.stringify({ name, description, inputSchema }), refusal: null };
}

/**
 * Runs one tool by name through the session, the gateway's `tools/call`.
 */
export type RunTool = (name: string, args: unknown) => Promise<ToolAnswer>;

/**
 * The registered tool a `call_tool` call names and the arguments it gives it, or null for any
 * other call or one that does not read; the chat's steps say what the call is about from it.
 */
export function toolCallOf(
  tools: readonly OfferedTool[],
  call: ModelToolCall,
): { readonly tool: OfferedTool; readonly arguments: unknown } | null {
  if (call.name !== CALL_TOOL) return null;
  const read = checkJson(CALL_INPUT, call.arguments, "arguments");
  if (!read.ok) return null;
  const { name } = read.value;
  const tool = tools.find((offered) => offered.name === name);
  return tool === undefined ? null : { tool, arguments: read.value.arguments ?? {} };
}

/**
 * Answers one tool call the model asked for: a description, a tool run through the session, or a
 * refusal by name for anything the session does not offer.
 */
export async function answerCall(
  tools: readonly OfferedTool[],
  call: ModelToolCall,
  run: RunTool,
): Promise<ToolAnswer> {
  if (call.name === DESCRIBE_TOOL) return describe(tools, call);
  if (call.name !== CALL_TOOL) return notOffered(call.name);
  const read = checkJson(CALL_INPUT, call.arguments, "arguments");
  if (!read.ok) return refusal(CALL_TOOL, `${read.problem.path} ${read.problem.message}`);
  const { name } = read.value;
  if (!tools.some((tool) => tool.name === name)) return notOffered(name);
  return await run(name, read.value.arguments ?? {});
}
