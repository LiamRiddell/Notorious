/**
 * @module
 * What the scripted model says in the launch media. The built-in agent offers its model two tools,
 * `describe_tool` and `call_tool`, and runs a registered tool by the name a `call_tool` call gives,
 * so every change here is a `call_tool` call naming a registered board tool, the same tools an MCP
 * agent uses. The agent's own approval card holds the changes until the person answers it.
 *
 * Two turns are written. The grouping turn sorts the twelve loose ideas into three framed themes
 * (the commands in `groupingCommands`). The themes turn is a short answer with no tools, for the
 * model menu clip.
 *
 * ```mermaid
 * flowchart LR
 *   Group["Group these ideas into themes"] --> Words["a sentence, then call_tool calls"]
 *   Words --> Card["the approval card"]
 *   Card --> Say["a closing sentence"]
 *   Themes["What are the themes on this board?"] --> Answer["one answer, no tools"]
 * ```
 */
import { type BoardCall, groupingCommands, THEMES } from "./demoBoard.ts";
import { launchTurn } from "./launchBoard.ts";
import type { ScriptedToolCall, ScriptedTurn } from "./scriptedModel.ts";

/**
 * The words the person types to ask for the grouping.
 */
export const GROUP_QUESTION = "Group these ideas into themes";

/**
 * The words the person types in the model menu clip.
 */
export const THEMES_QUESTION = "What are the themes?";

/**
 * The `call_tool` call that runs the registered tool of `call` on `board`: the tool's name is the
 * command's with underscores, and its arguments are the command's input with the board added.
 */
export function toolCallFor(board: string, call: BoardCall): ScriptedToolCall {
  return {
    name: "call_tool",
    arguments: { name: call.command.replaceAll(".", "_"), arguments: { board, ...call.input } },
  };
}

/**
 * The tool calls of the grouping turn on `board`: the frames as three `board_block_add` calls, then
 * every move and reparent as one `board_batch`, which the board takes whole or not at all. One batch
 * keeps the turn quick to run, so the clips show the result and not a long wait.
 */
export function groupingToolCalls(board: string): ScriptedToolCall[] {
  const commands = groupingCommands();
  const frames = commands.slice(0, THEMES.length).map((call) => toolCallFor(board, call));
  const rest = commands.slice(THEMES.length);
  const batch: ScriptedToolCall = {
    name: "call_tool",
    arguments: {
      name: "board_batch",
      arguments: { board, commands: rest, note: "Sort the ideas into their themes" },
    },
  };
  return [...frames, batch];
}

/**
 * The script for the demo on `board`: the grouping turn and the question about the themes.
 */
export function mediaScript(board: string, launchBoard: string): ScriptedTurn[] {
  // The first turn that matches the last question wins, so the launch turn comes first.
  return [
    launchTurn(launchBoard),
    {
      whenAskedAbout: "group",
      rounds: [
        {
          words: "I will sort the twelve ideas into three themes and give each theme a frame.",
          toolCalls: groupingToolCalls(board),
        },
        {
          words:
            "\n\nDone. The ideas now sit in three frames: Get started, Work together and Ship faster.",
          toolCalls: [],
        },
      ],
    },
    {
      whenAskedAbout: "what are the themes",
      rounds: [{
        words:
          "The board holds three themes: Get started, Work together and Ship faster. Each has four ideas.",
        toolCalls: [],
      }],
    },
  ];
}
