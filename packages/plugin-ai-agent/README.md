# @notorious/plugin-ai-agent

The AI agent plugin (ADR-0382): the built-in agent a person asks from inside the app, and the models
it asks with. For a person, the agent chat (Ctrl+J) sends a question about the context its chips
name (a request, ADR-0536) and shows the reply, Stop and a failure in one calm line, and Settings,
Agents lists the models they kept as favorites under the providers they set up, each provider with
one key, with Add model, Test, Make default, Rename and Remove (a request, ADR-0207; the provider
commands and the model list are ADR-0539, ADR-0546). The question runs in the core as an agent
session through the same commands, locks and refusals as an outside agent (a request, ADR-0337). It
is the eighth feature moved into a package of its own (ADR-0364); its manifest is the `aiAgent` row
of `@notorious/plugins`, which names this package as its `codePackage` and depends on `agents`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands alone, data only, for the core and its MCP gateway.
- `module.ts`: `AI_AGENT_PAGE`, everything the plugin hands the page.
- `src/aiAgentCommands.ts`: the twelve app commands the core answers: the nine provider and model
  commands (`app.provider.add`, `try`, `test`, `refresh`, `rename`, `remove`, `key.replace`,
  `app.model.favorite` and `app.agent.model.set`, each the person's alone and none an MCP tool),
  `app.keys.unlock`, `app.agent.run` (which takes the chat's earlier messages and answers the code a
  failed turn ended with) and `app.agent.run.stop`.
- `src/aiAgentPage.ts`: how the chat's view commands run, and the page parts.
- `src/aiAgentPart.ts`: the plugin's part of each open board, which registers the board with the
  chat and gives it the board's route to the core (registered commands through the board's host).
- `src/chatSend.ts` (with `routeCommands`: the board's host, else the window's port, so a send works
  on Home, a project and Settings, agent chat step 7, ADR-0537), `src/chatSession.ts`,
  `src/chatErrors.ts`, `src/chatModel.ts`: sending and stopping (`app.chat.send`, `app.chat.stop`),
  the conversation's lines and its one running turn, the words of a failure by its code, and the
  model a question asks (agent chat step 6, ADR-0536).
- `src/messageLog.tsx`, `src/personMessage.tsx`, `src/agentMessage.tsx`: the conversation, over the
  kit's `ChatMessage`, drawn for the rows on screen. The Ask an agent bar and the Thread view are
  gone.
- `src/modelsSection.tsx`, `src/agentModels.tsx`, `src/addModelForm.tsx`: the models section of
  Settings, Agents, the models list with its rows, Remove model's confirmation, and Add model.

- `src/chatContext.ts`, `src/chatContextState.ts`, `src/chatContextSee.ts`,
  `src/chatContextWords.ts`: the chips and the context a message carries, made in one pass, the
  person's choices (follow, remove, pin, add) and the See popover's lines (agent chat step 5,
  ADR-0535).
- `src/chatContextSource.ts`, `src/chatContextSettle.ts`, `src/chatContextHooks.ts`,
  `src/chatContextCommands.ts`, `src/chatContextRun.ts`: where the context is read from, when it may
  change, and the four `app.chat.context.*` commands.
- `src/composer.tsx`, `src/composerField.ts`, `src/contextChips.tsx`, `src/seePopover.tsx`,
  `src/chipPresence.ts`: the composer, the field's limits, the chip row and its "+N" menu, the
  popover and the chips' exit.

## What stays the core's

Outside agents over MCP, their keys and the MCP gateway (the `agents` plugin, ADR-0361); the model
keys, kept by the credential worker and the key store, never in a vault (ADR-0352); the model worker
fenced to one host; the AI provider interface and its adapters; the agent run; and the core's answer
to each app command, with the inputs it reads in `@notorious/commands`. With the plugin off the
registry holds none of its commands, so no model is called and no key is read
(`packages/core/tests/aiAgentOff.test.ts`). The board store keeps whether a model is set up, which
the shared toolbar, prompt box and the chat's composer read; the reader of a vault thread
(`ThreadFeed`) is the app's. See plugins.md, "The AI agent plugin's seam".

The plugin's words are its own (ADR-0401): its English is `words.ts` (`./words`), which the app's
second script carries, said through its words part (`src/aiAgentWords.ts`), which its `PagePlugin`
hands the page, and `tests/aiAgentWords.test.tsx` reads every one in the accented and mirrored
languages.

## The agent chat (agent chat step 4)

The plugin draws the agent chat as one window layer (`PagePlugin.windowLayers`, `src/chatLayer.tsx`)
and a button in the title bar before Search (`titleBarItems`, `src/chatButton.tsx`). The chat rests
as a bar on every board and grows in place into a floating panel, docks as a column at the window's
end, or goes full screen (ADR-0525, agent-chat.md sections 2 to 7).

```mermaid
flowchart LR
  KEYS["Ctrl+J, Escape, Ctrl+Shift+Enter"] --> RUN["runChatCommand"]
  BUTTON["Title bar button, pills"] --> RUN
  HANDLERS["app.chat.* view commands"] --> RUN
  RUN --> STORE["ChatStore + chatShape.ts"]
  STORE --> LAYER["ChatLayer: one host, one composer"]
  LAYER -->|"docked"| STRIP["Board end strip, else the window's"]
  LAYER -->|"bar, panel"| INSET["Bottom inset"]
```

- `chatShape.ts` is the shape machine and its guards, pure. `chatStore.ts` holds the window's shape,
  the docked width and the draft, and ends a running transition before a new request starts.
- `chatCommands.ts` declares the ten shape commands (`app.chat.toggle`, `open`, `close`, `leave`,
  `expand`, `collapse`, `dock`, `float`, `full_screen`, `resize`); `chatRun.ts` is the one path
  every key, button and pill takes, and `chatHandlers.ts` hands it to the page. Ctrl+J is
  `app.chat.toggle`. Escape and Ctrl+Shift+Enter belong to the chat while the keyboard is inside it,
  which no key scope of the registry says, so the chat's host runs `app.chat.leave` and
  `app.chat.full_screen` for them.
- `chatGeometry.ts` places each shape from the screen frame and the size tokens; `chatMotion.ts`
  runs the transitions of the motion section with `transform`, `opacity` and `clip-path` only, and
  nothing under reduced motion; `chatTransitions.ts` runs and ends them (the old shape kept drawn
  through an exit, the bar fading in after one) with no React in it.
- `chatStrip.ts` and `chatBoards.ts`: docked beside a board the strip is the board's own
  (`reserveEnd`, `releaseEnd`, ADR-0533); on Home and Settings it is the window's port. Each board's
  part registers its host while it lives, and the strip is given back when the chat leaves the
  column, the screen changes kind, or the layer unmounts, so a layer that fails leaves no strip
  behind.
- The composer is one element in every shape: the host changes style and what sits around the
  composer, never the composer's place in the tree. In this step it holds an honest field (a draft,
  no sending); the composer proper, messages and sending are steps 5 and 6. The Ask an agent bar and
  the Thread view still work until step 6 retires them, and the chat's bar gives way while the Ask
  bar is open.
- Escape inside the chat leaves it (`app.chat.leave`): the panel collapses, full screen exits to
  where it came from, and the host carries `data-docked-panel` so the window's own Escape leaves a
  focused pill or button to the chat. In full screen on a narrow screen with no canvas, where
  nothing is left to exit to, Escape does nothing and Ctrl+J closes the chat.
- With the plugin off none of this exists: no command, key, palette row, layer or button
  (`tests/chatCommands.test.ts`, `packages/app/tests/defaultBuildScreen.test.tsx`).

## Steps, Show and the highlight (agent chat step 9)

The steps of a turn are drawn in plain words (ADR-0540, agent-chat.md sections 5.11 and 5.27).

- `stepPhrases.ts` is the table of phrases keyed by the registered tool's name (a map), with the
  counts and kinds the run told and the board drew; any other tool says its own title; a refused or
  failed step says its sentence. Words are `agentChat.step.*` in `words.ts`.
- `stepGroup.tsx` draws the group (open while the turn runs, folded to "N steps" after) and each row
  with its mark, phrase, detail and Show. A hovered, focused or pressed row rings its blocks.
- `stepBoard.ts` reads what the board draws of the blocks (`boardResolver`), rings a row's blocks
  (`outlineStep`) and shows a step (`showStep`: open the board, select, frame, ring). `stepShow.ts`
  is `app.chat.step.show`, which refuses by name what cannot be shown.
- A stopped or failed turn keeps the words and the steps the run told of, above its notice. A chat
  outside a board streams through the window port's `follow`.
- The caret and the shimmer are kit classes (`kitChatStream.ts`, token `opacity-caret-rest`).

## Streaming (agent chat step 8)

A reply streams to the page on the core's `run/<id>` topic (ADR-0538, agent-chat.md section 14.3).
`chatSend.ts` makes a run id and follows the topic through the board's host (`BoardPartHost.follow`)
before it asks `app.agent.run` with `run`.

- `chatStream.ts` folds the topic's events into a `LiveState`: the words as blocks, the steps, the
  model's note. Pure; an event that is old, of another run, in an unknown version or unreadable is
  refused or ignored there.
- `chatLive.ts` has the `LiveStore` (the chat's live reply, apart from the transcript's snapshot)
  and the `StreamApplier`, which publishes the pending state once per animation frame. Its profiler
  mark is `chat.stream.fold`, the budget `deno task benchmark:chat-stream` reads.
- `agentMessage.tsx` draws the live row (`LiveTurnLine`): Thinking until the first words, then the
  blocks under the agent's name, each drawn once and only the last again, with updates in a
  transition.
- A stream that breaks (an event that does not read, a topic the core refuses or never answers)
  never fails the turn: the answer holds the whole reply and replaces the streamed words, with the
  steps closed.

## Approvals and undo (agent chat step 10)

While asking is on, the built-in agent's changing calls wait for the person at the approval card
(`approvalCard.tsx`): Don't allow, Allow once, Allow for this chat. The card is a group with a
heading that never takes the keyboard; each answer settles into one line. The core holds the calls
(`packages/core/src/runApprovals.ts`) and tells the page with `run.approval`; the page answers with
`app.chat.approve` or `app.chat.deny`, which run the app command `app.agent.run.answer`. A turn that
changed blocks ends with the summary (`turnSummary.tsx`): Show, Undo, Redo, partly undone and
unavailable, through `app.chat.turn.undo`, `app.chat.turn.redo` and `app.chat.turn.show`. Ask before
edits is `app.chat.ask`. None of these commands is offered to an agent. See ADR-0541, ADR-0542 and
ADR-0543.
