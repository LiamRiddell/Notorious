/**
 * @module
 * The context toolbar's Ask an agent item (#107): the bar's one labeled tool, last before More,
 * which opens the agent chat as a floating window. The chat's own selection chip follows the
 * selection, so the item passes no ids. It is shown only while an agent or a model is set up and
 * is absent, not dimmed, otherwise, so a build with neither shows no sign of agents. It runs
 * `app.chat.open`, and it sits on any selection of blocks, locked and held ones included, since a
 * question reads the blocks and changes none. Like Filter and the reaction button it is built
 * here and not declared by a kind, because every kind offers it the same way.
 *
 * ```mermaid
 * flowchart LR
 *   READY{"Agent or model set up?"} -->|"no"| ABSENT["No item on the bar"]
 *   READY -->|"yes"| ITEM["Ask an agent, last before More"]
 *   ITEM -->|"press"| OPEN["app.chat.open { shape: floating }"]
 *   OPEN --> CHAT["Agent chat, floating, selection chip follows the board"]
 * ```
 */
import type { ComposedSection } from "./selectionToolbar.ts";
import type { SceneBlock, ToolbarControl } from "./shared/contract.ts";
import { SECTION_ORDER } from "./shared/sections.ts";

/**
 * The toolbar section's id and its control's.
 */
export const ASK_AGENT_ID = "ask";

/**
 * The item's words: its label on the bar, its tooltip and its accessible name.
 */
export const ASK_AGENT_LABEL = "Ask an agent";

/**
 * The input of the item's command: the chat opens as a floating window.
 */
const ASK_AGENT_INPUT = Object.freeze({ shape: "floating" });

/**
 * The item's control: a labeled button in the assistant color.
 */
const ASK_AGENT_CONTROL: ToolbarControl = Object.freeze({
  id: ASK_AGENT_ID,
  kind: "button",
  label: ASK_AGENT_LABEL,
  icon: "assistant",
  labeled: true,
  action: Object.freeze({ command: "app.chat.open", inputs: () => [ASK_AGENT_INPUT] }),
  state: () => undefined,
  enabled: () => true,
});

/**
 * The toolbar's Ask an agent section for the selected `blocks`, or null when no block is
 * selected or no agent or model is set up (`ready` false). The press opens the chat floating.
 */
export function askAgentSection(
  blocks: readonly SceneBlock[],
  ready: boolean,
): ComposedSection | null {
  if (!ready || blocks.length === 0) return null;
  return {
    id: ASK_AGENT_ID,
    order: SECTION_ORDER.ask,
    priority: 90,
    group: ASK_AGENT_ID,
    controls: [{
      control: ASK_AGENT_CONTROL,
      state: undefined,
      enabled: true,
      does: { command: "app.chat.open", input: ASK_AGENT_INPUT },
    }],
  };
}
