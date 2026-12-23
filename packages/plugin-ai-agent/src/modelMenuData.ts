/**
 * @module
 * What the model chip and its menu read from the app (ADR-0539, ADR-0548, agent chat step 12d): the
 * agent the chat runs on and the model it was set to, why it is turned off when it is, and the
 * providers with their last good lists as the menu's groups. Everything is derived from the app
 * snapshot the core sent and the lists `app.provider.models` answered; the page holds only names,
 * never a key and never an address, and a name is only ever drawn as text.
 *
 * ```mermaid
 * flowchart LR
 *   SNAP["app snapshot: agents, providers, favorites, recents"] --> CHIP["chipState"]
 *   SNAP --> GROUPS["menuProviders"]
 *   LISTS["app.provider.models: names"] --> GROUPS
 *   CHIP --> VIEW["ModelChip, the composer's line"]
 *   GROUPS --> MENU["menuRows, ModelMenu"]
 * ```
 */
import { BOARD_AGENT_ID } from "@notorious/protocol/providers";
import type {
  AgentDisabled,
  AgentView,
  ModelReference,
  ProviderModelList,
  ProviderView,
} from "@notorious/protocol/providers";
import { modelProviderKind } from "@notorious/protocol";
import type { AppSnapshot } from "@notorious/app/plugin";
import type { AiAgentWordId } from "./aiAgentWords.ts";
import type { MenuChoices, MenuProvider } from "./modelMenuRows.ts";

/**
 * The name a provider is shown by: the person's own label, else its kind's name.
 */
export function providerLabel(provider: ProviderView): string {
  return provider.label ?? modelProviderKind(provider.kind)?.label ?? provider.kind;
}

/**
 * The agent the chat runs on: the built-in one. Undefined from a core that reports no agents.
 */
export function chatAgent(app: AppSnapshot | null | undefined): AgentView | undefined {
  return app?.agents?.find((agent) => agent.id === BOARD_AGENT_ID);
}

/**
 * What the chip shows.
 */
export type ChipState =
  | { readonly kind: "none" }
  | {
    readonly kind: "model";
    readonly name: string;
    readonly provider: string;
  }
  | {
    readonly kind: "off";
    readonly name: string;
    readonly provider: string;
    readonly agent: string;
    readonly service: string | null;
    readonly reason: AgentDisabled;
  };

/**
 * The chip's state, or null for a core that reports no agents (an older core: no chip is drawn). The
 * model's name is the person's nickname for it when they gave one, else the name its provider lists
 * it by.
 */
export function chipState(
  app: AppSnapshot | null | undefined,
): ChipState | null {
  const agent = chatAgent(app);
  if (agent === undefined) return null;
  const model = agent.model;
  if (model === null) return { kind: "none" };
  const nickname = app?.modelFavorites?.find((one) =>
    one.provider === model.provider && one.model === model.model
  )?.name;
  const name = nickname ?? model.model;
  if (agent.disabled === undefined) return { kind: "model", name, provider: model.provider };
  const provider = app?.providers?.find((one) => one.id === model.provider);
  return {
    kind: "off",
    name,
    provider: model.provider,
    agent: agent.name,
    service: provider === undefined ? null : providerLabel(provider),
    reason: agent.disabled,
  };
}

/**
 * The line a turned off agent says, by the reason's code. The catalog's words, with {service},
 * {model}, {agent} and {days} put in.
 */
export const DISABLED_WORDS: ReadonlyMap<string, AiAgentWordId> = new Map<string, AiAgentWordId>([
  ["model.not-listed", "agentChat.error.modelGone"],
  ["provider.credential-missing", "agentChat.error.credentialGone"],
  ["provider.credential-refused", "agentChat.error.credentialRefused"],
  ["provider.not-found", "agentChat.error.providerGone"],
  ["provider.unreachable-for-good", "agentChat.error.unreachableForGood"],
]);

/**
 * The composer's placeholder for a turned off agent, by the reason's code: why it cannot be asked,
 * where "Choose a model to start" would be untrue because a model is chosen. A key the provider
 * refused says so and where to replace it; every other reason says the agent is off.
 */
export function offPlaceholderId(code: string): AiAgentWordId {
  return code === "provider.credential-refused"
    ? "agentChat.bar.keyRefused"
    : "agentChat.bar.agentOff";
}

/**
 * The action a turned off agent offers beside its line: the provider's key or settings when the
 * provider is the problem, else only choosing another model.
 */
export function fixesProvider(reason: AgentDisabled): boolean {
  return reason.code === "provider.credential-missing" ||
    reason.code === "provider.credential-refused" ||
    reason.code === "provider.unreachable-for-good";
}

/**
 * The menu's groups: every provider that is set up, with its last good list when one was read.
 * `lists` holds the answers of `app.provider.models`, by provider.
 */
export function menuProviders(
  app: AppSnapshot | null | undefined,
  lists: ReadonlyMap<string, ProviderModelList>,
): readonly MenuProvider[] {
  return (app?.providers ?? []).map((provider) => {
    const list = lists.get(provider.id);
    return {
      id: provider.id,
      label: providerLabel(provider),
      status: provider.status,
      models: list === undefined ? null : list.models,
      cut: list?.cut ?? false,
      read: list?.read ?? null,
    };
  });
}

/**
 * What the person chose: the favorites with their names, the models used last, and the agent's own.
 */
export function menuChoices(
  app: AppSnapshot | null | undefined,
): MenuChoices {
  const current: ModelReference | null = chatAgent(app)?.model ?? null;
  return {
    favorites: (app?.modelFavorites ?? []).map((one) => ({
      provider: one.provider,
      model: one.model,
      ...(one.name === undefined ? {} : { name: one.name }),
    })),
    recents: app?.modelRecents ?? [],
    current,
  };
}
