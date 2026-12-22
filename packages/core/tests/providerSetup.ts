/**
 * @module
 * Setting up a model for a test through the commands a person's page runs (ADR-0539): a provider
 * with its credential, then the model as a favorite, and the built-in agent set to it, since a turn
 * runs on the agent's model and nothing else (ADR-0547). A test that needs a model to ask calls this
 * and learns only its favorite id, so how a model is set up lives in one place.
 */
import { assert } from "@std/assert";
import type { AppCore } from "../src/appCore.ts";

/**
 * What a test says about the model it needs: the kind of provider, its address and the model.
 */
export interface TestModel {
  readonly provider: string;
  readonly model: string;
  readonly endpoint: string;
  readonly key?: string;
}

/**
 * Sets up the provider (kept as it is when one of that kind and address exists) and keeps the model
 * as a favorite under it, and sets the built-in agent to it. Answers the favorite's id.
 */
export async function setUpModel(core: AppCore, input: TestModel): Promise<string> {
  const exists = (await core.snapshot()).providers.some((one) =>
    one.kind === input.provider && one.address === input.endpoint
  );
  if (!exists) {
    await core.runCommand("app.provider.add", {
      kind: input.provider,
      address: input.endpoint,
      ...(input.key === undefined ? {} : { key: input.key }),
    });
  }
  const providers = (await core.snapshot()).providers;
  const provider = providers.find((one) =>
    one.kind === input.provider && one.address === input.endpoint
  );
  assert(provider !== undefined, "the provider was set up");
  await core.runCommand("app.model.favorite", { provider: provider.id, model: input.model });
  await core.runCommand("app.agent.model.set", { provider: provider.id, model: input.model });
  const model = (await core.snapshot()).models.find((one) =>
    one.model === input.model && one.endpoint === input.endpoint
  );
  assert(model !== undefined, "the model is listed");
  return model.id;
}
