/**
 * @module
 * Settings, Labs (ADR-0357): the public build's plugins, off but for the core, a plugin turned on
 * with its dependent waiting, one a developer's environment value pins, a switch pressed, and a
 * plugin held back as unreleased left out (ADR-0403). Each
 * story runs in light and dark like every story (storybook/scripts/interactionTests.ts). Story
 * files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { PLUGIN_IDS } from "@notorious/plugins";
import { SettingsScreen } from "../src/settingsScreen.tsx";
import type { AppSnapshot } from "../src/types.ts";

/**
 * What a Labs story is given: the plugins on, and the ones a developer pins.
 */
interface LabsArgs {
  readonly on: readonly string[];
  readonly pinned: readonly string[];
  readonly required?: readonly string[];
  readonly unreleased?: readonly string[];
}

/**
 * The plugins as the core tells the page: every id, on when `on` lists it or it is core.
 */
function pluginsFor(args: LabsArgs): AppSnapshot["plugins"] {
  const core = ["canvas", "notes", "links", "search", "markdownExport", "vault", "agents"];
  return {
    enabled: Object.fromEntries(
      PLUGIN_IDS.map((id) => [id, core.includes(id) || args.on.includes(id)]),
    ),
    pinned: [...args.pinned],
    required: [...(args.required ?? [])],
    ...(args.unreleased === undefined ? {} : { unreleased: [...args.unreleased] }),
  };
}

/**
 * Every setting a plugin switch changes goes here, so a story can read what was asked.
 */
const asked: string[] = [];

const meta: StoryMeta<LabsArgs> = {
  title: "App/Settings, Labs",
  render: (args) => (
    <SettingsScreen
      section="labs"
      app={{
        vault: null,
        entries: [],
        recent: [],
        defaultLocation: "C:\\Vaults",
        person: "Sam",
        preferences: { launch: "last", theme: "system", language: "auto" },
        agentEndpoint: null,
        version: "0.16.0",
        plugins: pluginsFor(args),
      }}
      actions={{
        setPreference: () => {},
        setPlugin: (id, value) => void asked.push(`${id} ${value}`),
        agentKeys: NO_AGENT_KEYS,
        forgetVault: () => {},
        setRetention: () => Promise.resolve(),
        choose: () => {},
        back: () => {},
      }}
    />
  ),
  args: { on: [], pinned: [] },
};

export default meta;

/**
 * Every switch Labs draws, once the page's messages are in.
 */
async function drawnSwitches(context: PlayContext<LabsArgs>): Promise<HTMLElement[]> {
  const find = () => [...context.canvasElement.querySelectorAll<HTMLElement>('[role="switch"]')];
  for (let tries = 0; tries < 40 && find().length === 0; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return find();
}

/**
 * The switches by their accessible names. The kit's switch draws no text of its own; its name is
 * its `aria-label`, so reading the text would give every switch the same empty name (#1567).
 */
async function switches(context: PlayContext<LabsArgs>): Promise<Map<string, HTMLElement>> {
  const drawn = await drawnSwitches(context);
  return new Map(drawn.map((element) => [element.getAttribute("aria-label") ?? "", element]));
}

/**
 * The public build: every optional plugin off, and the core plugins listed with no switch.
 */
export const PublicBuild: Story<LabsArgs> = {
  name: "The public build, every optional plugin off",
  play: async (context) => {
    const drawn = await drawnSwitches(context);
    expectEqual(drawn.length, 26, "26 optional plugins have a switch");
    const found = await switches(context);
    expectTrue(found.size === 26, `every switch has its own name, found ${found.size} names`);
    expectTrue(!found.has("") && !found.has("Toggle"), "no switch goes unnamed");
    expectTrue(found.has("Tables") && found.has("Timers"), "a switch is named for its plugin");
    for (const [name, element] of found) {
      expectEqual(element.getAttribute("aria-checked"), "false", `${name} is off`);
    }
    const text = context.canvasElement.textContent ?? "";
    expectTrue(text.includes("Always on"), "the core plugins are listed apart");
    expectTrue(text.includes("Agents over MCP"), "agents are part of the core");
  },
};

/**
 * Tables on: its switch reads on, and a plugin that needs another says so.
 */
export const TablesOnPresentationsWaiting: Story<LabsArgs> = {
  name: "Tables on, presentations waiting for frames",
  args: { on: ["tables", "presentations"] },
  play: async (context) => {
    const found = await switches(context);
    expectEqual(found.get("Tables")?.getAttribute("aria-checked"), "true", "tables are on");
    const text = context.canvasElement.textContent ?? "";
    expectTrue(text.includes("Needs Frames on"), "presentations name what they wait for");
  },
};

/**
 * A plugin a developer's environment value sets is locked, and says why.
 */
export const PinnedByEnvironment: Story<LabsArgs> = {
  name: "A plugin the environment pins is locked",
  args: { on: ["shapes"], pinned: ["shapes"] },
  play: async (context) => {
    const found = await switches(context);
    expectTrue(found.get("Shapes")?.hasAttribute("disabled") === true, "the switch is locked");
    expectTrue(
      (context.canvasElement.textContent ?? "").includes("Set by NOTORIOUS_PLUGINS"),
      "it says who set it",
    );
  },
};

/**
 * Pressing a switch asks the core to turn the plugin on.
 */
export const TurnOnATable: Story<LabsArgs> = {
  name: "Pressing a switch asks for the plugin",
  play: async (context) => {
    asked.length = 0;
    const found = await switches(context);
    found.get("Timers")?.click();
    expectEqual(asked.join(","), "timers on", "the switch asked for timers, on");
  },
};

/**
 * An encrypted vault open: the encryption switch is locked on, and says why (ADR-0362).
 */
export const EncryptionLockedOn: Story<LabsArgs> = {
  name: "Encryption locked on while an encrypted vault is open",
  args: { required: ["encryption"] },
  play: async (context) => {
    const found = await switches(context);
    const encryption = found.get("Vault encryption");
    expectEqual(encryption?.getAttribute("aria-checked"), "true", "encryption is on");
    expectTrue(encryption?.hasAttribute("disabled") === true, "the switch is locked");
    expectTrue(
      (context.canvasElement.textContent ?? "").includes("On while an encrypted vault is open"),
      "it says why",
    );
  },
};

/**
 * The stamps held back until their own release (ADR-0403): Labs does not list them, so nothing
 * there turns them on, and the rest of the blocks are listed as before.
 */
export const UnreleasedLeftOut: Story<LabsArgs> = {
  name: "A plugin not released yet is not listed",
  args: { unreleased: ["stamps"] },
  play: async (context) => {
    const found = await switches(context);
    expectEqual(found.size, 25, "25 optional plugins have a switch");
    expectTrue(!found.has("Stamps"), "the stamps have no switch");
    expectTrue(found.has("Tables") && found.has("Images"), "the other blocks are listed");
    expectTrue(
      !(context.canvasElement.textContent ?? "").includes("Stamps"),
      "nor any word of them",
    );
  },
};
