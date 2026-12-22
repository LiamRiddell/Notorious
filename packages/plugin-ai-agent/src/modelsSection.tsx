/**
 * @module
 * The AI agent plugin's section of Settings, Agents (ADR-0382): the models list (agentModels.tsx)
 * over the app the core last answered, its actions sent as the person's app commands through what
 * Settings hands the section (`AppCommandPort`, ADR-0383). Setting up a provider and trying one
 * carry the key once, in that command's input; nothing the section receives back holds it. The list
 * is the favorites until the model menu replaces it (ADR-0539 steps 12c and 12d). Where Settings
 * has no port, as in a story drawn without a core, every action is refused by name.
 *
 * ```mermaid
 * flowchart LR
 *   APP["App snapshot: models, defaultModel, keyStore"] --> LIST["AgentModels"]
 *   LIST -->|"add, remove, default, rename"| RUN["commands.run: the app answered"]
 *   LIST -->|"test, try"| ANSWER["commands.ask: PROVIDER_TEST"]
 *   LIST -->|"unlock keys"| UNLOCK["commands.run: app.keys.unlock"]
 * ```
 */
import type { ReactNode } from "react";
import { type AgentModelView, type ModelTest } from "@notorious/protocol";
import {
  normalizedAddress,
  PROVIDER_EXISTS_PROBLEM,
  PROVIDER_TEST,
  type ProviderTest,
  type ProviderView,
} from "@notorious/protocol/providers";
import {
  type AppCommandPort,
  BridgeError,
  PageCommandError,
  type SettingsViewProps,
  useAppStore,
} from "@notorious/app/plugin";
import { AgentModels, type AgentModelsProps } from "./agentModels.tsx";
import type { AddModelInput } from "./addModelForm.tsx";
import { translate as say } from "./aiAgentWords.ts";

/**
 * The providers the app last told the page about.
 */
function providersNow(): readonly ProviderView[] {
  return useAppStore.getState().app?.providers ?? [];
}

/**
 * The models the app last told the page about.
 */
function modelsNow(): readonly AgentModelView[] {
  return useAppStore.getState().app?.models ?? [];
}

/**
 * The provider a listed model is under: the one of its kind at its address.
 */
export function providerOfModel(
  model: AgentModelView,
  providers: readonly ProviderView[],
): ProviderView | undefined {
  return providers.find((provider) =>
    provider.kind === model.provider &&
    normalizedAddress(provider.address) === normalizedAddress(model.endpoint)
  );
}

/**
 * A status as a choice in a message: `key-refused` is `keyRefused`, since a message's choices are words.
 */
function statusWord(status: string): string {
  return status.replace(/-([a-z])/g, (_dash, letter: string) => letter.toUpperCase());
}

/**
 * What a provider test says in words: it listed models, or the one reason it did not.
 */
export function providerTestText(test: ProviderTest): ModelTest {
  if (test.ok) return { ok: true, text: say("agentModels.testListed", { count: test.models }) };
  return { ok: false, text: say("agentModels.testStatus", { status: statusWord(test.status) }) };
}

/**
 * Whether the core refused because a provider of that kind and address is already set up, which
 * its refusal says in its `problem`.
 */
function alreadySetUp(failure: unknown): boolean {
  return failure instanceof BridgeError && failure.problem === PROVIDER_EXISTS_PROBLEM;
}

/**
 * Sets up the provider the form describes (one that is already set up is used as it is, its key
 * kept) and keeps the model as a favorite under it. Until the provider setup of agent chat step 12
 * replaces the form, this is how a model is added.
 */
async function addModel(commands: AppCommandPort, input: AddModelInput): Promise<void> {
  const address = input.endpoint;
  const kept = providersNow().find((provider) =>
    provider.kind === input.provider &&
    normalizedAddress(provider.address) === normalizedAddress(address)
  );
  if (kept === undefined) {
    await commands.run("app.provider.add", {
      kind: input.provider,
      address,
      ...(input.key === undefined ? {} : { key: input.key }),
    }).catch((failure: unknown) => {
      if (!alreadySetUp(failure)) throw failure;
    });
  }
  const provider = providersNow().find((one) =>
    one.kind === input.provider && normalizedAddress(one.address) === normalizedAddress(address)
  );
  if (provider === undefined) throw new PageCommandError("app.provider.add: not set up");
  await commands.run("app.model.favorite", { provider: provider.id, model: input.model });
}

/**
 * Removes a model from the list; the provider and its key go with its last model, as a model's
 * key went with it before providers.
 */
async function removeModel(commands: AppCommandPort, id: string): Promise<void> {
  const model = modelsNow().find((one) => one.id === id);
  const provider = model === undefined ? undefined : providerOfModel(model, providersNow());
  if (model === undefined || provider === undefined) {
    throw new PageCommandError("app.model.favorite: not listed");
  }
  await commands.run("app.model.favorite", {
    provider: provider.id,
    model: model.model,
    favorite: false,
  });
  const others = modelsNow().filter((one) =>
    one.id !== id && providerOfModel(one, providersNow())?.id === provider.id
  );
  if (others.length === 0) await commands.run("app.provider.remove", { provider: provider.id });
}

/**
 * The models list's actions, each one app command run through `commands`.
 */
export function modelActions(commands: AppCommandPort): Omit<AgentModelsProps, "models"> {
  return {
    addModel: (input) => addModel(commands, input),
    removeModel: (model) => removeModel(commands, model),
    testModel: async (id) => {
      const model = modelsNow().find((one) => one.id === id);
      const provider = model === undefined ? undefined : providerOfModel(model, providersNow());
      if (provider === undefined) throw new PageCommandError("app.provider.test: not set up");
      const answer = await commands.ask(
        "app.provider.test",
        { provider: provider.id },
        PROVIDER_TEST,
      );
      return providerTestText(answer.test);
    },
    tryModel: async (input) => {
      const answer = await commands.ask("app.provider.try", {
        kind: input.provider,
        address: input.endpoint,
        ...(input.key === undefined ? {} : { key: input.key }),
      }, PROVIDER_TEST);
      return providerTestText(answer.test);
    },
    setDefaultModel: async (id) => {
      const model = modelsNow().find((one) => one.id === id);
      const provider = model === undefined ? undefined : providerOfModel(model, providersNow());
      if (model === undefined || provider === undefined) {
        throw new PageCommandError("app.agent.model.set: not listed");
      }
      await commands.run("app.agent.model.set", { provider: provider.id, model: model.model });
    },
    renameModel: async (id, name) => {
      const model = modelsNow().find((one) => one.id === id);
      const provider = model === undefined ? undefined : providerOfModel(model, providersNow());
      if (model === undefined || provider === undefined) {
        throw new PageCommandError("app.model.favorite: not listed");
      }
      await commands.run("app.model.favorite", {
        provider: provider.id,
        model: model.model,
        ...(name === undefined ? {} : { name }),
      });
    },
    // The passphrase goes to the core once, in this command's input, and is kept nowhere here.
    unlockKeys: (passphrase) => commands.run("app.keys.unlock", { passphrase }),
  };
}

/**
 * Where Settings runs no commands: each is refused by name, and nothing is guessed in its place.
 */
export const NO_COMMANDS: AppCommandPort = Object.freeze({
  run: (command: string) => Promise.reject(new PageCommandError(`${command}: not run here`)),
  ask: (command: string) => Promise.reject(new PageCommandError(`${command}: not run here`)),
});

/**
 * The models section, at the top of Settings, Agents.
 */
export function ModelsSection(props: SettingsViewProps): ReactNode {
  const { app } = props;
  return (
    <AgentModels
      models={app.models ?? []}
      {...(app.defaultModel === undefined ? {} : { defaultModel: app.defaultModel })}
      {...(app.keyStore === undefined ? {} : { keyStore: app.keyStore })}
      {...(app.keysLocked === undefined ? {} : { keysLocked: app.keysLocked })}
      {...(app.keysFileMade === undefined ? {} : { keysFileMade: app.keysFileMade })}
      {...modelActions(props.commands ?? NO_COMMANDS)}
    />
  );
}
