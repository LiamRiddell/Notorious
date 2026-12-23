/**
 * @module
 * What the model menu's stories stand on (agent chat step 12d): two providers, one with five hundred
 * models and one local, the agent set to a model of the first, and a stand-in core that answers the
 * commands the menu runs, as the real core does: the lists, choosing a model, keeping a favorite and
 * refusing a model that went away. The names are fixtures; the menu draws them as text.
 */
import type { Schema } from "@notorious/validation";
import { check } from "@notorious/validation";
import { BridgeError } from "../../packages/app/src/bridge.ts";
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import type { CoreRoute } from "../../packages/plugin-ai-agent/src/chatLive.ts";
import type { AppSnapshot } from "../../packages/app/src/types.ts";

/**
 * Which agent the story starts with: one set to a model, one with none, one turned off, or one set
 * to a model of a provider that lists forty (more than the menu has rows in view).
 */
export type MenuStart = "ready" | "none" | "off" | "refused" | "forty";

/**
 * The provider with five hundred models.
 */
export const OPEN_ROUTER = `01JB8Q${"0".repeat(16)}PR01`;
/**
 * The local provider.
 */
export const LOCAL_SERVER = `01JB8Q${"0".repeat(16)}PR02`;
/**
 * The model the agent starts set to.
 */
export const CHOSEN = "anthropic/claude-sonnet-4";
/**
 * A model the provider no longer lists, which the core refuses.
 */
export const GONE = "retired/model-1";

/**
 * Five hundred names, the first few readable.
 */
export const OPEN_ROUTER_MODELS: readonly string[] = [
  CHOSEN,
  "openai/gpt-4o",
  "google/gemini-2.5-pro",
  "meta-llama/llama-3.3-70b",
  ...Array.from({ length: 496 }, (_, index) => `vendor-${index}/model-${index}`),
];

/**
 * How many models the provider lists in the story of a list longer than the rows in view.
 */
export const FORTY = 40;

/**
 * The models the first provider lists for a start: five hundred, or forty.
 */
export function listedModels(start: MenuStart | undefined): readonly string[] {
  return start === "forty" ? OPEN_ROUTER_MODELS.slice(0, FORTY) : OPEN_ROUTER_MODELS;
}

/**
 * The local provider's models.
 */
export const LOCAL_MODELS: readonly string[] = ["llama3.2:3b", "qwen2.5:7b", "mistral:7b"];

/**
 * The part of the app's state the menu reads, for a start.
 */
export function menuState(start: MenuStart): Partial<AppSnapshot> {
  // An agent set to a model, to none, or to a model its provider no longer lists.
  const model = start === "none"
    ? null
    : { provider: OPEN_ROUTER, model: start === "off" ? GONE : CHOSEN };
  return {
    providers: [
      {
        id: OPEN_ROUTER,
        kind: "openrouter",
        address: "https://openrouter.ai/api/v1",
        keyed: true,
        keyStart: "sk-or-",
        keyEnd: "4f2c",
        status: start === "refused" ? "key-refused" : "reachable",
        models: listedModels(start).length,
      },
      {
        id: LOCAL_SERVER,
        kind: "ollama",
        address: "http://127.0.0.1:11434/v1",
        keyed: false,
        status: "reachable",
        models: LOCAL_MODELS.length,
      },
    ],
    agents: [{
      id: "board",
      name: "Board agent",
      model,
      ...(start === "off" ? { disabled: { code: "model.not-listed" as const } } : {}),
      ...(start === "refused"
        ? { disabled: { code: "provider.credential-refused" as const } }
        : {}),
    }],
    modelFavorites: [{ provider: OPEN_ROUTER, model: "openai/gpt-4o", name: "GPT-4o" }],
    modelRecents: [{ provider: LOCAL_SERVER, model: "llama3.2:3b" }],
  };
}

/**
 * What the core always sends in the app and the chat stories' small app leaves out, so the app a
 * choice is answered with reads back as the app (`APP_SNAPSHOT`).
 */
const CORE_FIELDS = {
  summaries: {},
  removed: [],
  folderDialog: true,
  approvals: [],
  opening: null,
  health: { saveProblem: null, diskFull: false, skipped: [], reach: "ok" },
  crash: null,
  working: [],
  whatsNew: null,
  update: { state: "none" },
  lostVault: null,
  closeAsked: false,
};

/**
 * The preferences the core always sends, under the ones the story set.
 */
const CORE_PREFERENCES = {
  launch: "last",
  theme: "system",
  close: "tray",
  singleKeys: "on",
  exchangeRates: "off",
  minimap: "shown",
  navigation: "auto",
  wheel: "pans",
  cursors: "shown",
  alignment: "on",
  bringing: "follow",
  toolbar: "always",
  grid: "dots",
  spelling: "on",
  proximity: "off",
  smartDrawing: "off",
  linkPreviews: "off",
  updates: "on",
  language: "auto",
  motion: "system",
  contrast: "off",
  precise: "off",
};

/**
 * The app as the core answers with it: the story's app with every field the core fills.
 */
function coreAnswer(app: AppSnapshot): Record<string, unknown> {
  return { ...CORE_FIELDS, ...app, preferences: { ...CORE_PREFERENCES, ...app.preferences } };
}

/**
 * Reads `value` against `schema`, which the stand-in's answers always fit.
 */
function read<Answer>(schema: Schema<Answer>, value: unknown): Answer {
  const result = check(schema, value);
  if (!result.ok) throw new BridgeError("The stand-in answered something unreadable.");
  return result.value;
}

/**
 * The stand-in core over `inner`: the menu's commands are answered here, every other command goes on
 * to `inner`. Choosing `GONE` is refused as the core refuses a model the provider stopped listing.
 */
export function menuCore(inner: CoreRoute, start?: MenuStart): CoreRoute {
  return {
    ...(inner.follow === undefined ? {} : { follow: inner.follow }),
    command: async <Answer>(
      name: string,
      input: Readonly<Record<string, unknown>>,
      schema: Schema<Answer>,
    ): Promise<Answer> => {
      if (name === "app.provider.models") {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return read(schema, {
          lists: [
            { provider: OPEN_ROUTER, read: Date.now(), cut: false, models: listedModels(start) },
            { provider: LOCAL_SERVER, read: Date.now(), cut: false, models: LOCAL_MODELS },
          ],
        });
      }
      if (name === "app.agent.model.set") return chooseModel(schema, input);
      if (name === "app.model.favorite") return keepFavorite(schema, input);
      if (name === "app.provider.refresh") return read(schema, coreAnswer(requireApp()));
      return await inner.command(name, input, schema);
    },
  };
}

/**
 * The app the story holds.
 */
function requireApp(): AppSnapshot {
  const app = useAppStore.getState().app;
  if (app === null) throw new BridgeError("No app.");
  return app;
}

function chooseModel<Answer>(
  schema: Schema<Answer>,
  input: Readonly<Record<string, unknown>>,
): Answer {
  const provider = String(input["provider"]);
  const model = String(input["model"]);
  if (model === GONE) {
    throw new BridgeError("The provider no longer lists that model.", "model.not-listed");
  }
  const app = useAppStore.getState().app;
  if (app === null) throw new BridgeError("No app.");
  const agents = (app.agents ?? []).map((agent) => ({ ...agent, model: { provider, model } }));
  const chosen = {
    ...app,
    agents: agents.map(({ disabled: _off, ...rest }) => rest),
    modelRecents: [{ provider, model }, ...(app.modelRecents ?? [])].slice(0, 8),
  };
  useAppStore.setState({ app: chosen });
  // The core answers with the app as it now is, and the page shows that answer (#3852).
  return read(schema, coreAnswer(chosen));
}

/**
 * Keeps a model as a favorite, or lets it go, in the app's state, as the core does.
 */
function keepFavorite<Answer>(
  schema: Schema<Answer>,
  input: Readonly<Record<string, unknown>>,
): Answer {
  const app = useAppStore.getState().app;
  if (app === null) throw new BridgeError("No app.");
  const provider = String(input["provider"]);
  const model = String(input["model"]);
  const others = (app.modelFavorites ?? []).filter((one) =>
    one.provider !== provider || one.model !== model
  );
  const favorites = input["favorite"] === false ? others : [...others, { provider, model }];
  const kept = { ...app, modelFavorites: favorites };
  useAppStore.setState({ app: kept });
  return read(schema, coreAnswer(kept));
}
