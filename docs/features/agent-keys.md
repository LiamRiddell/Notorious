# Adding an agent

An agent is any app that uses tools over MCP: a coding agent, a desktop assistant, a script of your own. Before an agent can read or change anything in a vault, you add it: you give it a name, choose what it can do, and Notorious gives you a key to put in the agent's MCP settings. Nothing is asked when an agent connects; a connection without a key you made is refused (ADR-0361).

```mermaid
flowchart LR
  ADD["Settings, Agents: Add agent<br/>name, reach, write, commands"] --> KEY["The key, shown once<br/>Copy"]
  KEY --> CONFIG["The agent's MCP settings<br/>Authorization: Bearer key"]
  CONFIG --> CONNECT["The agent connects to<br/>http://127.0.0.1:47321/mcp"]
  CONNECT -->|"key checked"| WORK["It works under its name,<br/>within what you chose"]
  CONNECT -->|"no key, a wrong key, a revoked one"| REFUSED["Refused, with the reason"]
```

## Add an agent

1. Open the vault the agent will work in, then **Settings**, **Agents**.
2. Press **Add agent**.
3. Give it a **name**, such as "Research agent". It is shown beside its changes and its cursor. Two agents in one vault can't share a name, whatever the case or look-alike letters, and no agent can take the built-in agent's name.
4. Choose **what it can reach**:
   - **The whole vault**: every board, and also your chats with the built-in agent wherever that agent changed a board, what you asked and what it answered. An agent with one project or chosen boards cannot read those chats.
   - **One project**: the boards in that project and in the projects inside it, as they are each time the agent connects.
   - **Chosen boards**: only the boards you tick.
5. Choose whether **it can change what it reaches**. Off, it can only read.
6. Choose **the commands it can use**: every command, including features you turn on later in Labs, or only the groups you tick (the basics, adding and changing agents, and each feature by its name in Labs).
7. Press **Add agent**.

Notorious shows the agent's **key**, which starts with `notorious_`. Copy it now: Notorious keeps only a fingerprint of the key and can't show it again. The same dialog has the MCP settings for the common clients, ready to copy, with the key already in them. Press **Done** when you have it; the key leaves the screen.

Keep the key as you would a password. Anyone with it can do what you allowed the agent to do, while Notorious is running on this computer.

## Put the key in your agent's MCP settings

Notorious serves agents at `http://127.0.0.1:47321/mcp` while it runs, on this computer only. If another program on this computer is using port 47321, Notorious opens the address on another port and says so: Settings, Agents, the key's dialog and the last step of the first run all show the address really in use, and the commands below carry it. An agent you set up earlier on 47321 then needs the new address. Notorious tries 47321 again at each start and goes back to it when it is free. An agent sends its key on every request as the header `Authorization: Bearer <key>`. Below, replace `<key>` with the key you copied.

### Claude Code

Run this in a terminal:

```sh
claude mcp add --transport http notorious http://127.0.0.1:47321/mcp --header "Authorization: Bearer <key>"
```

Then run `claude mcp get notorious`, which says Connected (tested with Claude Code 2.1.332). Without `--header`, Claude Code reports "Dynamic Client Registration rejected (HTTP 404)" and not a missing key; add the header and run the command again.

Or put the server in a project's `.mcp.json`, with the key in the environment so the shared file holds no key (Claude Code fills `${NOTORIOUS_KEY}` from the environment, as its documentation says):

```json
{
  "mcpServers": {
    "notorious": {
      "type": "http",
      "url": "http://127.0.0.1:47321/mcp",
      "headers": { "Authorization": "Bearer ${NOTORIOUS_KEY}" }
    }
  }
}
```

Claude Code asks you to approve a server from a project's `.mcp.json` before it uses it; until you do, `claude mcp get notorious` says "Pending approval". Run `claude` in that folder and approve it.

### Claude Desktop

Claude Desktop starts local MCP servers as programs, so it reaches Notorious through `mcp-remote`, a small bridge that adds the header. It needs Node.js. Add this to `claude_desktop_config.json` (Settings, Developer, Edit Config) and restart Claude Desktop:

```json
{
  "mcpServers": {
    "notorious": {
      "command": "npx",
      "args": ["mcp-remote", "http://127.0.0.1:47321/mcp", "--header", "Authorization:${NOTORIOUS_AUTH}"],
      "env": { "NOTORIOUS_AUTH": "Bearer <key>" }
    }
  }
}
```

The key goes in `env`, not in `args`, so the argument holds no space, which some systems split.

### Other programs

Setup for Codex CLI, Gemini CLI, Cursor, VS Code, Windsurf and Zed is on the site's [Connect other agents over MCP](../../site/source/pages/docs/mcp.html) page, each marked as tested by us or as following that program's own documentation, with what was run. On 22 December 2026: Codex CLI 0.139.0 wrote its entry from `codex mcp add notorious --url http://127.0.0.1:47321/mcp --bearer-token-env-var NOTORIOUS_KEY` and listed the server with a bearer token; Gemini CLI 0.74.1 connected (`gemini mcp list`), without listing or calling tools; `mcp-remote` 0.19.0 answered `initialize` and `tools/list` through the Claude Desktop entry above. The others follow their documentation.

The key dialog has three ready-made settings: the Claude Code command, the Claude Desktop entry and one general `mcpServers` entry (the shape Claude Code reads in `.mcp.json`). Other programs name the fields differently; the site page gives each.

**Tool limits.** An agent that may use every command is offered 17 tools in Code Mode (about 17,500 characters of description; 7 for an agent limited to one board, 5 for a read-only agent) and about 185 with one tool per command (about 356,000 characters). Cursor (40 in the versions the site page read about), Windsurf (100) and VS Code (128 in one chat request) cap the tools they take, so leave agents for those programs in Code Mode, the default. Exporting a board as a picture, a PDF or an SVG is answered only while Notorious shows that board in a window.

### Any other client

- **Over HTTP** (Streamable HTTP, MCP versions 2025-03-26 to 2025-11-25): the address `http://127.0.0.1:47321/mcp` and the header `Authorization: Bearer <key>`. The entry above for `.mcp.json` is the shape most clients take.
- **Over standard input and output**, for a client that only starts a program: from a checkout of the Notorious source, run `deno task mcp:stdio` with the key in the `NOTORIOUS_MCP_TOKEN` environment variable (and `NOTORIOUS_MCP_PORT` when the port is not 47321). The shim passes each message to the HTTP endpoint with the key. A client without Deno can use a bridge such as `mcp-remote`, as Claude Desktop does.

## Change or revoke an agent

Each agent is a row in Settings, Agents, saying what it reaches.

- **Rename** it by double-clicking its name, or pressing F2 or Enter on it.
- **Change scope** changes what it can reach, whether it can change things, and the commands it can use. It also has **Make a new key**, for a key that was lost or shared: the old key stops working at once.
- **How its tools are offered** is also in Change scope: **One tool per command**, where each command it may use is a tool of its own, or **Code Mode**, where it writes one TypeScript script against the commands it may use and the script runs as one change and one undo step. A row in Code Mode says so. New agents start in Code Mode; agents added before that keep one tool per command, and you can change either at any time.
- **Revoke** removes the agent. It asks first. The key stops working at once, and the agent is told its key was revoked if it tries again. What it changed stays on your boards.

Renaming, changing scope, a new key and revoking all disconnect the agent straight away, letting go of anything it was holding, so the change holds from its next request. It connects again with its key when it is ready.

Changing only how its tools are offered keeps the agent connected: its client is told to list its tools again and gets the new ones at once. The server's name and address stay the same, so nothing in its MCP settings changes.

## An agent asking for more

A connected agent that needs more than you allowed can ask, with a reason. Notorious shows "**Research agent** wants to reach more of **My vault**", naming what it can reach now and offering only what reaches further. **Allow** gives it that for as long as it stays connected; nothing is remembered, and it never gives the agent more commands. To give an agent more for good, use Change scope.

## Agents that add agents

An agent whose reach is the whole vault and which may use the "adding and changing agents" commands can add, change and revoke agents itself, through the same commands Settings uses (`vault.agent.create` and the rest). It can never give an agent more than it may do itself: no board it can't reach, no changes when it can only read, and no command it can't use.

## Agents from an earlier version

An earlier version asked when an agent first connected and remembered the answer by the name the agent reported. Those agents are listed with what they could reach and **Needs a key**. Open **Change scope**, press **Make a new key**, and put the key in that agent's MCP settings. Until then, it can't connect.

## When an agent is refused

The agent is told why, in plain words. What each reason means:

| Reason | What happened | What to do |
| --- | --- | --- |
| `missing_key` | The agent sent no key | Add the agent in Settings, Agents and put its key in its MCP settings |
| `malformed_key` | What it sent is not a Notorious key, often a key cut short when it was copied | Copy the key again, or make a new key |
| `unknown_key` | No agent has that key: it was replaced with a new key, or it is wrong | Copy the newest key, or make a new key |
| `revoked_key` | The agent was revoked | Add the agent again |
| `vault_unavailable` | The vault the agent works in is not on this computer, or could not be opened | Open the vault in Notorious and connect again |

A program that cannot reach the address at all says `ECONNREFUSED` or that it cannot connect: Notorious is not running, or the port is not the one Settings, Agents shows. A request for more access waits up to two minutes for your answer (Codex gives a tool 60 seconds by default, so raise `tool_timeout_sec` for it).

Notorious must be running for any agent to connect. Only programs on this computer can reach the address; a web page can't.
