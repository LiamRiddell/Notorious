/**
 * @module
 * Which model the chat asks. The chat runs on an agent, and an agent uses the model it was set to
 * and nothing else (ADR-0539 decision 5, ADR-0547): there is no default model and no choice made
 * per question, so a send names no model and the core runs the turn on the agent's. The chat reads
 * the agent each time it sends, so a model chosen in the chat's menu is the next question's. The
 * older `askedModel`, the Ask an agent surfaces' pick among the models Settings lists, stays for
 * them.
 */
import type { AgentModelView } from "@notorious/protocol";
import { useAppStore } from "@notorious/app/plugin";
import { chatAgent, chipState } from "./modelMenuData.ts";

/**
 * The model a question asks: the default the snapshot names when it is listed, else the first;
 * none with no model. An older core names no default, so its first model is asked, as before.
 */
export function askedModel(
  models: readonly AgentModelView[] | undefined,
  chosen: string | null | undefined,
): AgentModelView | undefined {
  const listed = models ?? [];
  return listed.find((model) => model.id === chosen) ?? listed[0];
}

/**
 * The model the chat's question asks now, as the person names it, and whether its agent is turned
 * off; undefined when the agent has no model. A core that reports no agents is asked as it was
 * before: its default model, which it runs.
 */
export function chatModel(): { readonly name: string; readonly off: boolean } | undefined {
  const app = useAppStore.getState().app;
  if (chatAgent(app) === undefined) {
    const legacy = askedModel(app?.models, app?.defaultModel);
    return legacy === undefined ? undefined : { name: legacy.name ?? legacy.model, off: false };
  }
  const chip = chipState(app);
  if (chip === null || chip.kind === "none") return undefined;
  return { name: chip.name, off: chip.kind === "off" };
}
