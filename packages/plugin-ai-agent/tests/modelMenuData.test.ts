/**
 * @module
 * What the model chip and menu read from the app (agent chat step 12c and 12d): the chip's state for an
 * agent with a model, with none and turned off, the nickname that replaces a model's name, a core that
 * reports no agents (no chip), a provider whose name is another script, and the groups the menu draws.
 */
import { assertEquals } from "@std/assert";
import type { AppSnapshot } from "@notorious/app/plugin";
import {
  chipState,
  DISABLED_WORDS,
  menuChoices,
  menuProviders,
  offPlaceholderId,
  providerLabel,
} from "../src/modelMenuData.ts";

const OPEN = "01JABCDEFGHJKMNPQRSTVWXYZ0";

function app(patch: Partial<AppSnapshot>): AppSnapshot {
  // Only the fields the chip reads are present; the rest of the snapshot is not its business.
  return Object.assign(Object.create(null), patch);
}

const PROVIDER = {
  id: OPEN,
  kind: "openrouter",
  address: "https://openrouter.ai/api/v1",
  keyed: true,
  status: "reachable",
} as const;

Deno.test("chip: an agent with a model shows its name, or the person's nickname for it", () => {
  const agents = [{ id: "board", name: "Board agent", model: { provider: OPEN, model: "gpt-x" } }];
  assertEquals(chipState(app({ agents, providers: [PROVIDER] })), {
    kind: "model",
    name: "gpt-x",
    provider: OPEN,
  });
  const named = chipState(
    app({
      agents,
      providers: [PROVIDER],
      modelFavorites: [{ provider: OPEN, model: "gpt-x", name: "Mine" }],
    }),
  );
  assertEquals(named?.kind === "model" && named.name, "Mine");
});

Deno.test("chip: no model asks to choose, no agents draws no chip, and an off agent names its reason and its service", () => {
  // No model, no agents, then an agent turned off with a provider that has a name, and one that has none.
  assertEquals(chipState(app({ agents: [{ id: "board", name: "Board agent", model: null }] })), {
    kind: "none",
  });
  assertEquals(chipState(app({})), null);
  assertEquals(chipState(null), null);
  const off = chipState(app({
    agents: [{
      id: "board",
      name: "Board agent",
      model: { provider: OPEN, model: "gpt-x" },
      disabled: { code: "model.not-listed" },
    }],
    providers: [{ ...PROVIDER, label: "Work" }],
  }));
  assertEquals(off?.kind === "off" && [off.service, off.reason.code], ["Work", "model.not-listed"]);
  const gone = chipState(app({
    agents: [{
      id: "board",
      name: "Board agent",
      model: { provider: OPEN, model: "m" },
      disabled: { code: "provider.not-found" },
    }],
    providers: [],
  }));
  assertEquals(gone?.kind === "off" && gone.service, null, "a removed provider has no name to say");
});

Deno.test("chip: every reason the core can send has words", () => {
  for (
    const code of [
      "model.not-listed",
      "provider.credential-missing",
      "provider.credential-refused",
      "provider.not-found",
      "provider.unreachable-for-good",
    ]
  ) {
    assertEquals(DISABLED_WORDS.has(code), true, code);
  }
  assertEquals(DISABLED_WORDS.has("__proto__"), false);
});

Deno.test("menu data: groups carry each provider's list, a provider with none yet has none, and names stay text", () => {
  const view = app({
    providers: [PROVIDER, {
      ...PROVIDER,
      id: "01JABCDEFGHJKMNPQRSTVWXYZ1",
      label: "<b>x</b>\u202e",
    }],
  });
  const groups = menuProviders(
    view,
    new Map([[OPEN, { provider: OPEN, read: 5, cut: true, models: ["a"] }]]),
  );
  assertEquals(groups[0]?.models, ["a"]);
  assertEquals(groups[0]?.cut, true);
  assertEquals(groups[1]?.models, null);
  assertEquals(providerLabel(PROVIDER), "OpenRouter");
  assertEquals(groups[1]?.label, "<b>x</b>\u202e");
});

Deno.test("menu data: choices come from the snapshot and an older core has none", () => {
  assertEquals(menuChoices(app({})), { favorites: [], recents: [], current: null });
  assertEquals(
    menuChoices(app({
      agents: [{ id: "board", name: "Board agent", model: { provider: OPEN, model: "a" } }],
      modelFavorites: [{ provider: OPEN, model: "b" }],
      modelRecents: [{ provider: OPEN, model: "c" }],
    })),
    {
      favorites: [{ provider: OPEN, model: "b" }],
      recents: [{ provider: OPEN, model: "c" }],
      current: { provider: OPEN, model: "a" },
    },
  );
});

Deno.test("placeholder: a refused key says so, every other reason says the agent is off, and no code is read as a property", () => {
  assertEquals(offPlaceholderId("provider.credential-refused"), "agentChat.bar.keyRefused");
  assertEquals(offPlaceholderId("provider.credential-missing"), "agentChat.bar.agentOff");
  assertEquals(offPlaceholderId("model.not-listed"), "agentChat.bar.agentOff");
  assertEquals(offPlaceholderId("__proto__"), "agentChat.bar.agentOff");
});
