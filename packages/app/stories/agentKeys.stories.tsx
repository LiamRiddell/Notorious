/**
 * @module
 * Agents added by name in Settings, Agents (#1558, ADR-0361), in both themes
 * (storybook/scripts/interactionTests.ts runs every story in the light and the dark theme, and
 * checks every row of buttons keeps its primary on the right): an empty list with its line; agents
 * as kit AgentRows, one carried over from an earlier version saying it needs a key; Add agent,
 * whose form asks a name, how far it reaches, whether it may write and which command groups it may
 * use, and refuses a send with no name by name; the key shown once with Copy and the MCP
 * configurations, gone from the page once Done is pressed; Change scope with Make a new key; and
 * Revoke, whose question starts on Cancel. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import type { ReactNode } from "react";
import type { AgentPermissions, AgentView } from "@notorious/protocol";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import { drivesSelect } from "../../../storybook/harness/selectPlays.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { AgentKeys } from "../src/agentKeys.tsx";
import type { AgentKeyActions, KeyMade } from "../src/agentKeyActions.ts";
import type { TreeEntry } from "../src/types.ts";

/**
 * What a story draws.
 */
interface AgentKeysArgs {
  readonly screen: "empty" | "listed" | "closed" | "moved";
}

/**
 * The secret every key a story makes carries, which must leave the page with its dialog.
 */
const SECRET = "5ec7e75ec7e75ec7e75ec7e75ec7e75ec7e75ec7e75ec7e75ec7e75ec7e75ec7";

/**
 * A project with two boards, as the vault's tree lists them.
 */
const ENTRIES: readonly TreeEntry[] = [
  entry({ kind: "project", id: "1@1", name: "Japan trip 2027", documentId: null, parent: null }),
  entry({
    kind: "board",
    id: "2@1",
    name: "Itinerary",
    documentId: "01JB8Q00000000000000000BD1",
    parent: "1@1",
  }),
  entry({
    kind: "board",
    id: "3@1",
    name: "Budget",
    documentId: "01JB8Q00000000000000000BD2",
    parent: "1@1",
  }),
];

/**
 * A tree entry with the fields the list does not read left at their defaults.
 */
function entry(
  fields: Pick<TreeEntry, "kind" | "id" | "name" | "documentId" | "parent">,
): TreeEntry {
  return { index: 0, ...fields };
}

/**
 * Two agents: one with a key and the whole vault, one carried over with a project and no key.
 */
const LISTED: readonly AgentView[] = [
  {
    id: "0123456789abcdef",
    name: "Research agent",
    permissions: { reach: "vault", write: true },
    keyed: true,
    mcpMode: "code",
    createdAt: "2026-11-18T09:00:00.000Z",
  },
  {
    id: "fedcba9876543210",
    name: "planner",
    permissions: { reach: "project", project: "1@1", write: false, groups: ["core"] },
    keyed: false,
    mcpMode: "tools",
    createdAt: "2026-10-06",
  },
];

/**
 * The address on the usual port, and the one the endpoint fell back to when another program held it
 * (ADR-0684), which the core sends in its snapshot and with each key it makes.
 */
const USUAL_URL = "http://127.0.0.1:47321/mcp";
const MOVED_URL = "http://127.0.0.1:47330/mcp";

/**
 * The agents whose sessions a story's changes ended, as the core would.
 */
const ENDED: string[] = [];

/**
 * Agent actions over a list in memory, as the core would answer them.
 */
function memoryActions(start: readonly AgentView[], url = USUAL_URL): AgentKeyActions {
  let agents = [...start];
  // What the core would end: each change of permissions ends the agent's sessions.
  ENDED.length = 0;
  let next = 0;
  const keyFor = (agent: AgentView): KeyMade => ({
    agent,
    key: `notorious_${agent.id}_${SECRET}`,
    url,
  });
  const replace = (id: string, change: (agent: AgentView) => AgentView) => {
    agents = agents.map((agent) => agent.id === id ? change(agent) : agent);
    return expectDefined(agents.find((agent) => agent.id === id), "the agent");
  };
  return {
    list: () => Promise.resolve(agents),
    create: (name: string, permissions: AgentPermissions) => {
      const agent = {
        id: `00000000000000${String(10 + next++)}`,
        name,
        permissions,
        keyed: true,
        mcpMode: "tools" as const,
        createdAt: "2026-11-18T10:00:00.000Z",
      };
      agents = [...agents, agent];
      return Promise.resolve(keyFor(agent));
    },
    rename: (id, name) => Promise.resolve(replace(id, (agent) => ({ ...agent, name }))),
    setPermissions: (id, permissions) => {
      ENDED.push(id);
      return Promise.resolve(replace(id, (agent) => ({ ...agent, permissions })));
    },
    newKey: (id) => Promise.resolve(keyFor(replace(id, (agent) => ({ ...agent, keyed: true })))),
    revoke: (id) => {
      agents = agents.filter((agent) => agent.id !== id);
      return Promise.resolve();
    },
    setMode: (id, mcpMode) => Promise.resolve(replace(id, (agent) => ({ ...agent, mcpMode }))),
  };
}

/**
 * A clipboard that keeps what it was given.
 */
const CLIPBOARD = { writeText: () => Promise.resolve() };

/**
 * Draws a story's screen.
 */
function AgentKeysStory(props: AgentKeysArgs): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ padding: 24 }}>
      <AgentKeys
        vaultName="My vault"
        entries={ENTRIES}
        actions={memoryActions(
          props.screen === "listed" ? LISTED : [],
          props.screen === "moved" ? MOVED_URL : USUAL_URL,
        )}
        clipboard={CLIPBOARD}
        {...(props.screen === "closed" ? { endpoint: null } : {})}
        {...(props.screen === "moved" ? { endpoint: MOVED_URL, endpointMoved: true } : {})}
      />
    </div>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<AgentKeysArgs> = {
  title: "App/Settings agents",
  render: (args) => <AgentKeysStory {...args} />,
  args: { screen: "empty" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The whole page's text, dialogs included, which draw outside the story's element.
 */
function pageText(context: PlayContext<AgentKeysArgs>): string {
  return context.canvasElement.ownerDocument.body.textContent ?? "";
}

/**
 * Waits until `holds` is true, failing after two seconds with what was waited for.
 */
async function until(holds: () => boolean, what: string): Promise<void> {
  const started = performance.now();
  while (!holds()) {
    expectTrue(performance.now() - started < 2_000, `waited for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/**
 * The button whose words are `label`, the last one drawn when several are.
 */
function button(page: Document, label: string): HTMLButtonElement | undefined {
  return [...page.querySelectorAll<HTMLButtonElement>("button")]
    .filter((candidate) => candidate.textContent?.trim() === label).at(-1);
}

/**
 * Types into a field the way a person does, so the form hears it.
 */
function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * No agent yet: the list says so, and Add agent is there.
 */
export const NoAgents: Story<AgentKeysArgs> = {
  name: "No agent yet",
  args: { screen: "empty" },
  play: async (context) => {
    await until(() => pageText(context).includes("No agent yet"), "the empty line");
    expectTrue(button(context.canvasElement.ownerDocument, "Add agent") !== undefined, "Add agent");
  },
};

/**
 * Two agents as kit AgentRows: one reaching the vault, one carried over that needs a key, and no
 * key on the page.
 */
export const Listed: Story<AgentKeysArgs> = {
  name: "Two agents, one needing a key",
  args: { screen: "listed" },
  play: async (context) => {
    await until(() => pageText(context).includes("Research agent"), "the rows");
    expectTrue(pageText(context).includes("planner"), "the carried-over agent");
    expectTrue(pageText(context).includes("Needs a key"), "it says it needs a key");
    expectTrue(pageText(context).includes("Code Mode"), "the agent in Code Mode says so");
    expectTrue(pageText(context).includes("Japan trip 2027"), "its project by name");
    expectTrue(!pageText(context).includes("notorious_"), "no key anywhere");
  },
};

/**
 * The Add agent form's two switches each have the words beside them and an accessible name: a
 * switch with no label drawn was two bare toggles, and a person could not tell what either did.
 */
export const SwitchesAreLabeled: Story<AgentKeysArgs> = {
  name: "Every switch in Add agent is labeled",
  args: { screen: "empty" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await until(() => button(page, "Add agent") !== undefined, "Add agent");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("What it can reach"), "the form");
    const switches = [...page.querySelectorAll<HTMLElement>("[role='dialog'] [role='switch']")];
    expectTrue(switches.length === 2, "the form has two switches");
    const wanted = ["Can make changes", "Every command"];
    for (const [index, toggle] of switches.entries()) {
      const name = toggle.getAttribute("aria-label") ?? toggle.textContent ?? "";
      expectTrue(name.trim() === wanted[index], `switch ${index} is named ${wanted[index]}`);
      const labelled = toggle.closest("[data-slot='field']")?.querySelector("label")?.textContent ??
        "";
      expectTrue(labelled.includes(wanted[index] ?? "?"), `${wanted[index]} is drawn beside it`);
    }
    expectTrue(pageText(context).includes("It can change what it reaches"), "its line");
  },
};

/**
 * Add agent: a send with no name is refused by name; with one, the key is shown once with the
 * configurations to paste, and is on the page nowhere once Done is pressed.
 */
export const AddFlow: Story<AgentKeysArgs> = {
  name: "Add an agent, its key shown once",
  args: { screen: "empty" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await until(() => button(page, "Add agent") !== undefined, "Add agent");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("What it can reach"), "the form");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("Give the agent a name."), "the missing name");
    const name = expectDefined(
      page.querySelector<HTMLInputElement>("[role='dialog'] input") ?? undefined,
      "the name field",
    );
    typeInto(name, "Writer");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("The key for Writer"), "the key dialog");
    const html = page.documentElement.outerHTML;
    expectTrue(html.includes(SECRET), "the key is shown");
    expectTrue(html.includes("claude mcp add --transport http notorious"), "Claude Code's line");
    expectTrue(html.includes("mcp-remote"), "Claude Desktop's entry");
    button(page, "Done")?.click();
    await until(() => !pageText(context).includes("The key for Writer"), "the dialog to close");
    expectTrue(!page.documentElement.outerHTML.includes(SECRET), "the key has left the page");
    expectTrue(pageText(context).includes("Writer"), "the agent is listed");
  },
};

/**
 * With the agent endpoint not open the key dialog says so in the Settings words, shows the key once
 * and offers no command.
 */
export const KeyWithEndpointClosed: Story<AgentKeysArgs> = {
  name: "The key dialog when the agent endpoint is not open",
  args: { screen: "closed" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await until(() => button(page, "Add agent") !== undefined, "Add agent");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("What it can reach"), "the form");
    const name = expectDefined(
      page.querySelector<HTMLInputElement>("[role='dialog'] input") ?? undefined,
      "the name field",
    );
    typeInto(name, "Writer");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("The key for Writer"), "the key dialog");
    const html = page.documentElement.outerHTML;
    expectTrue(html.includes(SECRET), "the key is shown");
    expectTrue(pageText(context).includes("Agents can't connect right now"), "the warning");
    expectTrue(!html.includes("claude mcp add"), "no command that cannot work");
    expectTrue(!html.includes("mcp-remote"), "no configuration that cannot work");
    button(page, "Done")?.click();
    await until(() => !pageText(context).includes("The key for Writer"), "the dialog to close");
  },
};

/**
 * With the endpoint on a port other than the usual one (another program holds it) the key dialog's
 * commands carry the address really in use and a calm line says an agent set up earlier needs it
 * (ADR-0684).
 */
export const KeyWithEndpointMoved: Story<AgentKeysArgs> = {
  name: "The key dialog when the agent endpoint is on another port",
  args: { screen: "moved" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await until(() => button(page, "Add agent") !== undefined, "Add agent");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("What it can reach"), "the form");
    const name = expectDefined(
      page.querySelector<HTMLInputElement>("[role='dialog'] input") ?? undefined,
      "the name field",
    );
    typeInto(name, "Writer");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("The key for Writer"), "the key dialog");
    const html = page.documentElement.outerHTML;
    expectTrue(html.includes("47330"), "the commands carry the address in use");
    expectTrue(!html.includes("47321"), "and never the usual one");
    expectTrue(pageText(context).includes("Another program is using the usual port"), "the line");
    expectTrue(pageText(context).includes("needs this new address"), "and who needs the address");
    expectTrue(!pageText(context).includes("can't connect"), "it is not a warning");
    expectTrue(html.includes("claude mcp add"), "the commands are still offered");
    // The dialog stays open, so the picture shows the line above the commands.
  },
};

/**
 * Change scope on the carried-over agent offers Make a new key, which shows its first key.
 */
export const MakeKey: Story<AgentKeysArgs> = {
  name: "Make a key for a carried-over agent",
  args: { screen: "listed" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await until(() => pageText(context).includes("planner"), "the rows");
    const change = [...page.querySelectorAll<HTMLButtonElement>("button")]
      .filter((candidate) => candidate.getAttribute("aria-label")?.includes("planner") === true)
      .find((candidate) => candidate.textContent?.includes("Change scope") === true);
    expectDefined(change, "Change scope for planner").click();
    await until(() => button(page, "Make a new key") !== undefined, "the form");
    button(page, "Make a new key")?.click();
    await until(() => pageText(context).includes("The key for planner"), "the key dialog");
  },
};

/**
 * Revoke asks first, and its question starts on Cancel.
 */
export const Revoke: Story<AgentKeysArgs> = {
  name: "Revoke asks first",
  args: { screen: "listed" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await until(() => pageText(context).includes("Research agent"), "the rows");
    const revoke = [...page.querySelectorAll<HTMLButtonElement>("button")]
      .find((candidate) => candidate.getAttribute("aria-label") === "Revoke Research agent");
    expectDefined(revoke, "Revoke for Research agent").click();
    await until(() => pageText(context).includes("Revoke Research agent?"), "the question");
    await until(() => page.activeElement?.textContent?.trim() === "Cancel", "focus on Cancel");
    button(page, "Revoke")?.click();
    await until(() => !pageText(context).includes("Research agent"), "the agent to go");
  },
};

/**
 * Change scope sets the mode: planner goes to Code Mode, its row says so, and its sessions are
 * kept, since no permission changed.
 */
export const ChangeMode: Story<AgentKeysArgs> = {
  name: "Move an agent to Code Mode, its sessions kept",
  args: { screen: "listed" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await until(() => pageText(context).includes("planner"), "the rows");
    const change = [...page.querySelectorAll<HTMLButtonElement>("button")]
      .filter((candidate) => candidate.getAttribute("aria-label")?.includes("planner") === true)
      .find((candidate) => candidate.textContent?.includes("Change scope") === true);
    expectDefined(change, "Change scope for planner").click();
    await until(() => pageText(context).includes("How its tools are offered"), "the mode field");
    const code = page.querySelector<HTMLInputElement>("input[type='radio'][value='code']");
    expectDefined(code ?? undefined, "the Code Mode choice").click();
    button(page, "Save")?.click();
    await until(
      () => !pageText(context).includes("How its tools are offered"),
      "the form to close",
    );
    await until(() => (pageText(context).match(/Code Mode/g) ?? []).length >= 2, "planner's row");
    expectTrue(ENDED.length === 0, "no session ended for a mode");
  },
};

/**
 * In the Add agent form, One project reaches a Select of projects that opens by a press and by the
 * keyboard and chooses the project, shown as its value (the kit's Select keeps no open state, so
 * the form must wire it, #3005).
 */
export const ChooseProject: Story<AgentKeysArgs> = {
  name: "The project list opens by a press and by the keyboard, and chooses a project",
  args: { screen: "empty" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await until(() => button(page, "Add agent") !== undefined, "Add agent");
    button(page, "Add agent")?.click();
    await until(() => pageText(context).includes("What it can reach"), "the form");
    // The choice is a radio with its words in a label beside it: pressing the words chooses it.
    const one = [...page.querySelectorAll<HTMLElement>("[role='dialog'] label, [role='radio']")]
      .find((choice) => choice.textContent?.includes("One project"));
    expectTrue(one !== undefined, "the One project choice");
    one?.click();
    await drivesSelect(page, "Project", "Japan trip 2027", "[role='dialog']");
    await until(
      () =>
        page.querySelector("[role='combobox'][aria-label='Project']")?.textContent?.includes(
          "Japan trip 2027",
        ) === true,
      "the chosen project shown as the value",
    );
  },
};
