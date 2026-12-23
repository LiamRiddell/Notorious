/**
 * @module
 * Agents added by name in Settings, Agents (#1558, ADR-0361): the form's draft and the permissions
 * it sends, what a row says an agent reaches, the MCP configurations a key goes in, the commands
 * the list runs through the bridge, and the list, the form and the key dialog drawn in both
 * themes. Hostile: prototype words as names, groups and boards, a key or an address with quotes,
 * and an answer from the core that does not fit.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { AgentView, Schema } from "@notorious/protocol";
import { agentKeyActions, NO_AGENT_KEYS } from "../src/agentKeyActions.ts";
import { AgentKeyForm, readReachChoice, revealReason } from "../src/agentKeyForm.tsx";
import { AgentKeys } from "../src/agentKeys.tsx";
import { AgentKeyShown } from "../src/agentKeyShown.tsx";
import {
  draftOf,
  mcpConfigs,
  permissionsOfDraft,
  readModeChoice,
  rowScope,
  rowStatus,
  SERVER_NAME,
} from "../src/agentKeyWords.ts";
import type { TreeEntry } from "../src/types.ts";

const KEY = `notorious_0123456789abcdef_${"a".repeat(64)}`;
const URL = "http://127.0.0.1:47321/mcp";
const BOARD = "01JB8Q00000000000000000BD1";

const ENTRIES: readonly TreeEntry[] = [
  { kind: "project", id: "1@1", name: "Japan trip", parent: null, index: 0, documentId: null },
  { kind: "board", id: "2@1", name: "Itinerary", parent: "1@1", index: 0, documentId: BOARD },
];

const AGENT: AgentView = {
  id: "0123456789abcdef",
  name: "Research agent",
  permissions: { reach: "project", project: "1@1", write: false, groups: ["core"] },
  keyed: true,
  mcpMode: "tools",
  createdAt: "2026-11-18T09:00:00.000Z",
};

/**
 * A bridge that answers each command with what `answer` gives, read against the command's schema
 * as the real bridge reads the core's answer.
 */
class FakeBridge {
  constructor(readonly answer: (name: string, input: unknown) => unknown) {}

  command<Answer>(
    name: string,
    input: Readonly<Record<string, unknown>>,
    schema: Schema<Answer>,
  ): Promise<Answer> {
    return new Promise((resolve) => resolve(schema.read(this.answer(name, input), "answer")));
  }
}

Deno.test("draftOf: a new agent starts with the whole vault and every group, an agent from its own", () => {
  assertEquals(draftOf().reach, "vault");
  assertEquals(draftOf().allGroups, true);
  const draft = draftOf(AGENT);
  assertEquals([draft.reach, draft.project, draft.write, draft.allGroups], [
    "project",
    "1@1",
    false,
    false,
  ]);
  assertEquals(permissionsOfDraft(draft), { ok: true, permissions: AGENT.permissions });
});

Deno.test("permissionsOfDraft: what is missing is named, and nothing unknown is sent", () => {
  const start = draftOf();
  assertEquals(permissionsOfDraft({ ...start, reach: "project" }), {
    ok: false,
    reason: "agentKeys.needProject",
  });
  assertEquals(permissionsOfDraft({ ...start, reach: "boards" }), {
    ok: false,
    reason: "agentKeys.needBoards",
  });
  assertEquals(permissionsOfDraft({ ...start, allGroups: false, groups: [] }), {
    ok: false,
    reason: "agentKeys.needGroups",
  });
  // Boards are sent once each; a group that is no group is never sent.
  const boards = permissionsOfDraft({ ...start, reach: "boards", boards: [BOARD, BOARD] });
  assertEquals(boards.ok && boards.permissions.boards, [BOARD]);
  const groups = permissionsOfDraft({
    ...start,
    allGroups: false,
    groups: ["core", ...PROTOTYPE_WORDS],
  });
  assertEquals(groups.ok && groups.permissions.groups, ["core"]);
});

Deno.test("rowScope: read only, the vault, a project or a board by name, else how many", () => {
  assertEquals(rowScope({ reach: "vault", write: false }, ENTRIES), { scope: "read" });
  assertEquals(rowScope({ reach: "vault", write: true }, ENTRIES), { scope: "vault" });
  assertEquals(rowScope(AGENT.permissions, ENTRIES), {
    scope: "project",
    scopeTarget: "Japan trip",
  });
  assertEquals(rowScope({ reach: "boards", boards: [BOARD], write: true }, ENTRIES), {
    scope: "board",
    scopeTarget: "Itinerary",
  });
  assertEquals(
    rowScope({ reach: "boards", boards: [BOARD, "01JB8Q00000000000000000BD2"], write: true }, []),
    { scope: "board", scopeTarget: "2" },
  );
  // A project the tree no longer has is drawn without a name, never with its id.
  assertEquals(rowScope({ reach: "project", project: "9@9", write: true }, ENTRIES), {
    scope: "project",
  });
});

Deno.test("mcpConfigs: each configuration carries the key once, as a header, and reads as written", () => {
  const configs = mcpConfigs(URL, KEY);
  assertEquals(
    configs.claudeCode,
    `claude mcp add --transport http ${SERVER_NAME} ${URL} --header "Authorization: Bearer ${KEY}"`,
  );
  const desktop = JSON.parse(configs.claudeDesktop);
  assertEquals(desktop.mcpServers.notorious.env.NOTORIOUS_AUTH, `Bearer ${KEY}`);
  assertEquals(desktop.mcpServers.notorious.args.slice(0, 2), ["mcp-remote", URL]);
  const http = JSON.parse(configs.http);
  assertEquals(http.mcpServers.notorious, {
    type: "http",
    url: URL,
    headers: { Authorization: `Bearer ${KEY}` },
  });
  // A quote in what is given stays inside its JSON string.
  const odd = JSON.parse(mcpConfigs(`${URL}"x`, KEY).http);
  assertEquals(odd.mcpServers.notorious.url, `${URL}"x`);
});

Deno.test("readReachChoice: only the three reaches, never anything else a control sends", () => {
  assertEquals(readReachChoice("project"), "project");
  for (const value of [...PROTOTYPE_WORDS, "read", "", 7, null]) {
    assertEquals(readReachChoice(value), null);
  }
});

Deno.test("agentKeyActions: each action runs its command with its input, read as the core answers", async () => {
  const sent: [string, unknown][] = [];
  const answers: Record<string, unknown> = {
    "vault.agent.list": { agents: [AGENT] },
    "vault.agent.create": { agent: AGENT, key: KEY, url: URL },
    "vault.agent.rename": { agent: AGENT },
    "vault.agent.permissions": { agent: AGENT },
    "vault.agent.key": { agent: AGENT, key: KEY, url: URL },
    "vault.agent.revoke": { revoked: AGENT.id },
    "app.agent.mcp_mode.set": { agent: { ...AGENT, mcpMode: "code" } },
  };
  const actions = agentKeyActions(
    new FakeBridge((name, input) => {
      sent.push([name, input]);
      return answers[name];
    }),
  );
  assertEquals(await actions.list(), [AGENT]);
  assertEquals((await actions.create("Scout", { reach: "vault", write: true })).key, KEY);
  await actions.rename(AGENT.id, "Scout two");
  await actions.setPermissions(AGENT.id, { reach: "vault", write: false });
  await actions.newKey(AGENT.id);
  await actions.revoke(AGENT.id);
  assertEquals((await actions.setMode(AGENT.id, "code")).mcpMode, "code");
  assertEquals(sent.map(([name]) => name), Object.keys(answers));
  assertEquals(sent.at(-1)?.[1], { agent: AGENT.id, mode: "code" });
  assertEquals(sent[1]?.[1], { name: "Scout", permissions: { reach: "vault", write: true } });
});

Deno.test("agentKeyActions: an answer that does not fit is refused, never taken for a key", async () => {
  const actions = agentKeyActions(new FakeBridge(() => ({ agent: AGENT, key: "x", url: URL })));
  await assertRejects(() => actions.create("Scout", { reach: "vault", write: true }));
  await assertRejects(() => NO_AGENT_KEYS.revoke(AGENT.id));
  assertEquals(await NO_AGENT_KEYS.list(), []);
});

Deno.test("agent keys: the list, the form and the key dialog draw in both themes", async () => {
  await expectPrototypeUntouched(() => {
    for (const theme of ["light", "dark"]) {
      const list = renderToStaticMarkup(
        <div data-theme={theme}>
          <AgentKeys vaultName="My vault" entries={ENTRIES} actions={NO_AGENT_KEYS} />
        </div>,
      );
      assertStringIncludes(list, theme);
      const form = renderToStaticMarkup(
        <AgentKeyForm
          vaultName="My vault"
          entries={ENTRIES}
          onSubmit={() => Promise.resolve()}
          onCancel={() => {}}
        />,
      );
      assert(!form.includes(KEY));
      const shown = renderToStaticMarkup(
        <AgentKeyShown name="__proto__" keyText={KEY} url={URL} mode="code" onDone={() => {}} />,
      );
      assert(!shown.includes("<script"), "nothing drawn runs");
    }
  });
});

Deno.test("draftOf: a new agent starts in Code Mode, an agent from its own mode", () => {
  assertEquals(draftOf().mode, "code");
  assertEquals(draftOf({ ...AGENT, mcpMode: "tools" }).mode, "tools");
});

Deno.test("rowStatus: a key needed and Code Mode are each said when they hold", () => {
  const words = { needsKey: "Needs a key", code: "Code Mode" };
  assertEquals(rowStatus(AGENT, words), undefined);
  assertEquals(rowStatus({ ...AGENT, mcpMode: "code" }, words), "Code Mode");
  assertEquals(rowStatus({ ...AGENT, keyed: false }, words), "Needs a key");
  assertEquals(
    rowStatus({ ...AGENT, keyed: false, mcpMode: "code" }, words),
    "Needs a key · Code Mode",
  );
});

Deno.test("readModeChoice: only the two modes, never anything else a control sends", () => {
  assertEquals(readModeChoice("tools"), "tools");
  assertEquals(readModeChoice("code"), "code");
  for (const value of ["hybrid", "CODE", "", null, 1, ...PROTOTYPE_WORDS]) {
    assertEquals(readModeChoice(value), null, String(value));
  }
});

Deno.test("agent keys: the key dialog names the mode the client will be offered", () => {
  const code = renderToStaticMarkup(
    <AgentKeyShown name="Scout" keyText={KEY} url={URL} mode="code" onDone={() => {}} />,
  );
  const tools = renderToStaticMarkup(
    <AgentKeyShown name="Scout" keyText={KEY} url={URL} mode="tools" onDone={() => {}} />,
  );
  assert(code !== tools, "each mode says its own words");
  assertStringIncludes(code, "notorious_run");
  assert(!tools.includes("notorious_run"), "a key in tools mode is not told of Code Mode's tools");
});

Deno.test("agent keys: with the endpoint not open the dialog says so as Settings does and offers no command", () => {
  const closed = renderToStaticMarkup(
    <AgentKeyShown
      name="Scout"
      keyText={KEY}
      url={URL}
      mode="code"
      endpointOpen={false}
      onDone={() => {}}
    />,
  );
  assertStringIncludes(closed, "Agents can&#x27;t connect right now");
  assertStringIncludes(closed, "another app is using its port");
  assertStringIncludes(closed, KEY, "the key is still shown once");
  for (const command of ["claude mcp add", "mcp-remote", "47321", "Authorization"]) {
    assert(!closed.includes(command), `no ${command} while nothing answers`);
  }
  // Open, or not told, is the dialog as it was.
  const open = renderToStaticMarkup(
    <AgentKeyShown name="Scout" keyText={KEY} url={URL} mode="code" onDone={() => {}} />,
  );
  assertStringIncludes(open, "claude mcp add");
  assert(!open.includes("can&#x27;t connect"), "an open endpoint says nothing of it");
});

Deno.test("agent keys: on a port other than the usual one the dialog's commands carry the address in use and a calm line says an earlier agent needs it (ADR-0684)", () => {
  const moved = "http://127.0.0.1:47330/mcp";
  const shown = renderToStaticMarkup(
    <AgentKeyShown
      name="Scout"
      keyText={KEY}
      url={moved}
      mode="code"
      endpointMoved
      onDone={() => {}}
    />,
  );
  assertStringIncludes(shown, "Another program is using the usual port");
  assertStringIncludes(shown, "needs this new address");
  assertStringIncludes(shown, "claude mcp add", "the commands are still offered");
  assertStringIncludes(shown, "47330", "the commands carry the address really in use");
  assert(!shown.includes("47321"), "no constant address is shown");
  assert(!shown.includes("can&#x27;t connect"), "it is not a warning");
  // On the usual port, or not told, the dialog says nothing of it.
  for (const quiet of [false, undefined]) {
    const usual = renderToStaticMarkup(
      <AgentKeyShown
        name="Scout"
        keyText={KEY}
        url={URL}
        mode="code"
        {...(quiet === undefined ? {} : { endpointMoved: quiet })}
        onDone={() => {}}
      />,
    );
    assert(!usual.includes("usual port"), "an endpoint on its usual port says nothing");
  }
  // With no endpoint open the closed notice is the one thing said.
  const closed = renderToStaticMarkup(
    <AgentKeyShown
      name="Scout"
      keyText={KEY}
      url={moved}
      mode="code"
      endpointOpen={false}
      endpointMoved
      onDone={() => {}}
    />,
  );
  assert(!closed.includes("usual port"), "a closed endpoint has no moved address to tell of");
});

Deno.test("revealReason: a refusal under a long form is scrolled into view, and nothing throws without a node", () => {
  const seen: unknown[] = [];
  revealReason({
    scrollIntoView: (options?: boolean | ScrollIntoViewOptions) => void seen.push(options),
  });
  assertEquals(seen, [{ block: "nearest" }]);
  // No node (the line left the page) and a node of an environment that cannot scroll do nothing.
  revealReason(null);
  revealReason({});
});
