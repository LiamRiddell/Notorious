/**
 * @module
 * Makes the demo vault the launch media are recorded in, through the app's own commands: a fresh
 * vault in its own folder, one project, the hero board (loose stickies), a small plan board, the large
 * board (hundreds of stickies in frames) and a provider at the scripted model with the built-in
 * agent set to it. Every run makes a new vault in a new folder under the data folder, so a run
 * never depends on what an earlier run left behind.
 *
 * ```mermaid
 * flowchart TD
 *   Vault["app.vault.create"] --> Project["vault.project.create"]
 *   Project --> Hero["vault.board.create + board.run: hero board"]
 *   Project --> Wall["vault.board.create + board.run: large board"]
 *   Vault --> Provider["app.provider.add + app.provider.test"]
 *   Provider --> Agent["app.agent.model.set + app.provider.refresh"]
 * ```
 */
import { boolean, fieldsOf, list, number, optional, read, text } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { type CoreBridge, waitUntil } from "./coreBridge.ts";
import { heroCommands, wallCommands } from "./demoBoard.ts";
import { landscapeSvg, launchBoardCommands, type StoredPicture } from "./launchBoard.ts";
import { encodeBase64 } from "@std/encoding/base64";
import { SCRIPTED_MODELS } from "./scriptedModel.ts";

/**
 * The name of the demo vault, and of its boards.
 */
export const VAULT_NAME = "Notorious demo";

/**
 * The name of the demo vault's one project.
 */
export const PROJECT_NAME = "Product planning";

/**
 * The name of the board the grouping demo runs on.
 */
export const HERO_BOARD_NAME = "Roadmap ideas";

/**
 * The name of the large board of hundreds of blocks.
 */
export const WALL_BOARD_NAME = "Research wall";

/**
 * The name of the rich board the README's picture shows.
 */
export const PLAN_BOARD_NAME = "Launch plan";

/**
 * What the demo vault holds that the shots need.
 */
export interface DemoVault {
  readonly vault: string;
  readonly heroBoard: string;
  readonly wallBoard: string;
  readonly planBoard: string;
  /**
   * The project the boards are in, so a shot can make more boards beside them.
   */
  readonly project: string;
}

const VAULT_MADE = fieldsOf({ vault: fieldsOf({ id: text({ max: 100 }) }) });
const PROJECT_MADE = fieldsOf({ created: text({ max: 100 }) });
const BOARD_MADE = fieldsOf({ board: text({ max: 100 }) });
const PROVIDERS = fieldsOf({
  providers: optional(list(
    fieldsOf({ id: text({ max: 64 }), address: text({ max: 400 }) }),
    { max: 100 },
  )),
});
const PROVIDER_TEST = fieldsOf({
  test: fieldsOf({ ok: boolean(), models: number({ min: 0, max: 100_000, whole: true }) }),
});

/**
 * The label the scripted provider is added under, and the one earlier runs' providers are found by.
 */
export const PROVIDER_LABEL = "Scripted demo";

const STATE_PROVIDERS = fieldsOf({
  providers: optional(list(
    fieldsOf({ id: text({ max: 64 }), label: optional(text({ max: 200 })) }),
    { max: 100 },
  )),
});

/**
 * Removes the scripted providers an earlier run left, so the app never reaches its limit of twenty.
 */
export async function removeScriptedProviders(bridge: CoreBridge): Promise<void> {
  const state = read(STATE_PROVIDERS, await bridge.request("app.state", {}), "app.state");
  for (const provider of state.providers ?? []) {
    if (provider.label === PROVIDER_LABEL) {
      await bridge.run("app.provider.remove", { provider: provider.id });
    }
  }
}

/**
 * Sets the built-in agent to the first scripted model of the provider `known`, or when none is
 * known yet, first sets up a provider of the kind `local` at the scripted model's address, waits for
 * it to list its models, as Settings, Agents does. Answers the provider's id for the next vault.
 */
export async function setUpScriptedProvider(
  bridge: CoreBridge,
  address: string,
  known: string | null,
): Promise<string> {
  let provider = known;
  if (provider === null) {
    await removeScriptedProviders(bridge);
    const added = read(
      PROVIDERS,
      await bridge.run("app.provider.add", { kind: "local", address, label: PROVIDER_LABEL }),
      "app.provider.add",
    );
    provider = (added.providers ?? []).find((each) => each.address === address)?.id ?? null;
    if (provider === null) {
      throw new InvalidOperationError({ message: "the app did not list the scripted provider" });
    }
    const id = provider;
    await waitUntil("the scripted provider listing its models", async () => {
      const tested = read(
        PROVIDER_TEST,
        await bridge.run("app.provider.test", { provider: id }),
        "app.provider.test",
      );
      return tested.test.ok && tested.test.models >= SCRIPTED_MODELS.length ? true : null;
    });
  }
  await bridge.run("app.agent.model.set", {
    provider,
    model: SCRIPTED_MODELS[0] ?? "scripted-demo",
  });
  // A refresh after the choice makes the core announce it, so the chat sees the agent turned on.
  await bridge.run("app.provider.refresh", { provider });
  return provider;
}

const PICTURE_STORED = fieldsOf({
  asset: text({ max: 100 }),
  width: number({ min: 1, max: 100_000, whole: true }),
  height: number({ min: 1, max: 100_000, whole: true }),
});

/**
 * Stores the landscape picture in the vault, as a person's dropped file is stored, and answers the
 * asset and its size for an image block.
 */
export async function storePicture(bridge: CoreBridge): Promise<StoredPicture> {
  const data = encodeBase64(new TextEncoder().encode(landscapeSvg()));
  return read(PICTURE_STORED, await bridge.run("vault.image.store", { data }), "vault.image.store");
}

/**
 * Makes the demo vault in a new folder under `location` and fills its two boards.
 */
export async function makeDemoVault(
  bridge: CoreBridge,
  location: string,
  address: string,
  provider: { id: string | null },
): Promise<DemoVault> {
  // The vault, its project and its three boards are made through the same commands a person runs.
  const made = read(
    VAULT_MADE,
    await bridge.run("app.vault.create", { name: VAULT_NAME, location }),
    "app.vault.create",
  );
  const project = read(
    PROJECT_MADE,
    await bridge.run("vault.project.create", { name: PROJECT_NAME }),
    "vault.project.create",
  );
  const hero = read(
    BOARD_MADE,
    await bridge.run("vault.board.create", { name: HERO_BOARD_NAME, parent: project.created }),
    "vault.board.create",
  );
  const wall = read(
    BOARD_MADE,
    await bridge.run("vault.board.create", { name: WALL_BOARD_NAME, parent: project.created }),
    "vault.board.create",
  );
  const plan = read(
    BOARD_MADE,
    await bridge.run("vault.board.create", { name: PLAN_BOARD_NAME, parent: project.created }),
    "vault.board.create",
  );
  await bridge.boardRun(hero.board, heroCommands());
  await bridge.boardRun(plan.board, launchBoardCommands(await storePicture(bridge)));
  await bridge.boardRun(wall.board, wallCommands());
  provider.id = await setUpScriptedProvider(bridge, address, provider.id);
  return {
    vault: made.vault.id,
    heroBoard: hero.board,
    wallBoard: wall.board,
    planBoard: plan.board,
    project: project.created,
  };
}
