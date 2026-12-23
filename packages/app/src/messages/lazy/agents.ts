/**
 * @module
 * The English messages of the places an agent's access is decided: the dialog an agent causes
 * when it asks to reach more, the models in Settings, Agents, and the agents added there by name
 * with their keys. Both are rarely open, so
 * their words are in the second script and arrive when they open (ADR-0275). The ids and syntax
 * are those of every message (ADR-0272).
 */
export const AGENTS_MESSAGES = {
  "agentApproval.title": "{name} wants to work in {vault}",
  "agentApproval.titleMore": "{name} wants to reach more of {vault}",
  "agentApproval.description":
    "It can't read or change anything until you allow it. You can change this later in Settings, Agents.",
  "agentApproval.descriptionMore": "{now} Nothing changes unless you allow more.",
  "agentApproval.lasting":
    "Your answer lasts for this connection only and is not remembered. To take it back sooner, revoke the agent in Settings, Agents, which ends its connection at once.",
  "agentApproval.allow": "Allow",
  "agentApproval.deny": "Don't allow",
  "agentApproval.close": "Close",
  "agentApproval.expiredTitle": "This request expired",
  "agentApproval.expiredBody": "{name} was told it wasn't allowed. It can ask again.",
  "agentApproval.reasonTitle": "It says why",
  "agentApproval.reach": "What it can reach",
  "agentApproval.reach.board": "This board",
  "agentApproval.reach.boardDescription":
    "It can read and change {name}, the board that is open, and no other board",
  "agentApproval.reach.project": "This project",
  "agentApproval.reach.projectDescription": "It can read and change every board in {name}",
  "agentApproval.reach.vault": "The whole vault",
  "agentApproval.reach.vaultDescription":
    "It can read and change everything in {name}, every project and board",
  "agentApproval.reach.read": "Read only",
  "agentApproval.reach.readDescription": "It can read everything in {name} and change nothing",
  "agentApproval.now.read": "It can read {vault} but not change anything.",
  "agentApproval.now.board": "It can change one board.",
  "agentApproval.now.project": "It can change the boards of one project.",
  "agentApproval.now.vault": "It can change everything in {vault}.",
  "agentModels.providerLabel":
    "{kind, select, openrouter {OpenRouter} openai {OpenAI} anthropic {Anthropic} hosted {Any OpenAI-compatible service} ollama {Ollama} lmstudio {LM Studio} local {A model on this computer} other {{kind}}}",
  "agentModels.providerHint":
    "{kind, select, openrouter {Many models through one account. Paste your OpenRouter key.} openai {Your OpenAI account. Paste your OpenAI key.} anthropic {Your Anthropic account. Paste your Anthropic key.} hosted {A service you have an account with. Use its address and your own key.} ollama {Ollama on this computer or network. It needs no key.} lmstudio {LM Studio on this computer or network. It needs no key.} local {A model you run yourself. It needs no key unless you set one.} other {{kind}}}",
  "agentModels.modelFallback": "Model",
  "agentModels.addRefused": "Notorious could not add the model.",
  "agentKeys.intro":
    "Add each agent you want to work in this vault. Give it a name and choose what it can do, and Notorious gives you a key to put in the agent's MCP settings.",
  "agentKeys.listLabel": "Agents",
  "agentKeys.empty": "No agent yet. Add one to let it work in this vault.",
  "agentKeys.add": "Add agent",
  "agentKeys.needsKey": "Needs a key: Change scope, then Make a new key",
  "agentKeys.refused": "Notorious could not change the agent.",
  "agentKeys.formTitle": "Add an agent",
  "agentKeys.editTitle": "Change what {name} can do",
  "agentKeys.formDescription":
    "It can do only what you choose here. You can change this later, and revoke it at any time.",
  "agentKeys.name": "Name",
  "agentKeys.nameDescription": "Shown beside its changes and its cursor.",
  "agentKeys.namePlaceholder": "Research agent",
  "agentKeys.reach": "What it can reach",
  "agentKeys.reach.vault": "The whole vault",
  "agentKeys.reach.vaultDescription": "Every board in {vault}",
  "agentKeys.reach.project": "One project",
  "agentKeys.reach.projectDescription": "The boards in a project, and in the projects inside it",
  "agentKeys.reach.boards": "Chosen boards",
  "agentKeys.reach.boardsDescription": "Only the boards you pick",
  "agentKeys.project": "Project",
  "agentKeys.chooseProject": "Choose a project",
  "agentKeys.write": "Can make changes",
  "agentKeys.writeDescription": "It can change what it reaches. Off, it can only read.",
  "agentKeys.mode": "How its tools are offered",
  "agentKeys.mode.tools": "One tool per command",
  "agentKeys.mode.toolsDescription": "Each command it may use is a tool of its own",
  "agentKeys.mode.code": "Code Mode",
  "agentKeys.mode.codeDescription":
    "It writes one script against the commands it may use, and the script runs as one change. New agents start this way",
  "agentKeys.mode.row": "Code Mode",
  "agentKeys.groups": "Commands it can use",
  "agentKeys.groups.all": "Every command",
  "agentKeys.groups.allDescription": "Including features you turn on later.",
  "agentKeys.group.core": "The basics: blocks, notes, links and search",
  "agentKeys.group.agents": "Adding and changing agents",
  "agentKeys.create": "Add agent",
  "agentKeys.save": "Save",
  "agentKeys.cancel": "Cancel",
  "agentKeys.newKey": "Make a new key",
  "agentKeys.needName": "Give the agent a name.",
  "agentKeys.needProject": "Choose a project.",
  "agentKeys.needBoards": "Choose at least one board.",
  "agentKeys.needGroups": "Choose at least one group of commands.",
  "agentKeys.keyTitle": "The key for {name}",
  "agentKeys.keyDescription":
    "Copy it now. Notorious keeps only a fingerprint of it and can't show it again. If you lose it, make a new key.",
  "agentKeys.closedKey":
    "This key is made and will work once the address shows. Copy it now: it can't be shown again, and if you lose it you can make a new key.",
  "agentKeys.keyLabel": "Key",
  "agentKeys.copy": "Copy",
  "agentKeys.copied": "Copied",
  "agentKeys.copyFailed": "Couldn't copy. Select the text and copy it yourself.",
  "agentKeys.config": "Then put it in your agent's MCP settings:",
  "agentKeys.config.claudeCode": "Claude Code: run this in a terminal",
  "agentKeys.config.claudeDesktop": "Claude Desktop: add this to claude_desktop_config.json",
  "agentKeys.config.http": "Any client that connects over HTTP",
  "agentKeys.config.mode.tools":
    "It's offered one tool per command. You can change that in Change scope, and its settings stay the same.",
  "agentKeys.config.mode.code":
    "It's in Code Mode: it's offered notorious_run to run scripts, and the API to search. You can change that in Change scope, and its settings stay the same.",
  "agentKeys.done": "Done",
  "agentKeys.revoke": "Revoke",
  "agentKeys.revokeTitle": "Revoke {name}?",
  "agentKeys.revokeDescription":
    "Its key stops working at once and it is disconnected. What it changed stays on your boards.",
} as const;
