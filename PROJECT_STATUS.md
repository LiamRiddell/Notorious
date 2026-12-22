# Project status

Notorious is in a public alpha. This page says plainly what works, what is held back on purpose and
what has not been proven, so nobody has to guess.

The alpha is one thing: an agentic whiteboard. A person and an AI agent work on the same infinite
canvas, through the same commands, on files the person owns.

## What works

- **The board.** Notes and text, stickies, the nine basic shapes, lines and connectors, frames, pen
  drawings with shape recognition, images, groups, link cards, board links and sub boards, comments, and
  the cursors and follow mode of the people on the board. Pan, zoom, select, drag, resize, undo and redo,
  and search.
- **Vaults and boards as files.** A vault is a folder you choose. Each vault is opened by its own
  worker, fenced to that folder. Every edit goes through the collaboration server, even on your own
  machine.
- **The agent chat.** Beside the board, with streaming replies, steps that point at the blocks they
  touched, approvals before edits (allow once, allow for this chat, decline), an Edit automatically
  choice, and undo of a whole turn as one step. You supply the provider and the model: your own key, or a
  local server such as Ollama or LM Studio.
- **Outside agents over MCP.** Every action is a registered command and also an MCP tool. Claude Code,
  Claude Desktop or any MCP client connects with an agent key you create, with the permissions you name.
- **Export.** Markdown, CSV and JSON Canvas, PNG, JPG and SVG pictures, and PDF, for a board, a selection,
  a frame or an area. A whole vault exports as JSON Canvas files. Export is never a paid feature.
- **Fast on large boards.** Pan and zoom stay smooth on boards of thousands of blocks, and every change is
  measured against the performance budgets in [benchmarks/budgets.json](benchmarks/budgets.json) before it
  merges.
- **Windows, macOS and Linux.** Each has an installer and an archive: a setup for Windows, a disk image
  for each kind of Mac, and a .deb and an AppImage for Linux. The Windows setup was
  installed and started by hand on Windows 11, and both Linux packages under WSL.

## What is held back

Some features in the code are held back until they are good enough to ship. Held back is not deleted:
everything you already made is kept, drawn, exported and synced as it was stored. The controls for a
held feature are gone, and an agent that asks for one is told it is held back until a later release.
They return one release at a time, each when it is ready.

## What is not proven

- **The built in chat with a real model.** Claude Code has built real boards over MCP: it researched a topic,
  sorted notes and drew a flow from code. The chat inside the app has only been tested with a scripted model, so
  no cloud model, Ollama or LM Studio server has been through it. Expect the first real runs to find things.
- **Screen reader support.** The pieces are in place and tested, but nobody has listened to the chat or
  the board with a screen reader yet.
- **Performance in the packaged app on a quiet machine.** The readings come from the author's machine and
  mostly from test harnesses. Not every block kind has a large board scenario.
- **Undo of a turn for every kind of edit.** It is proven for edits to blocks, not yet for every other
  kind of change a turn can make.
- **The Windows Credential Manager path for provider keys.** It is tested against a memory store and an
  encrypted file only.
- **A security review of Code Mode.** An agent's script runs in an isolate, and a large set of hostile
  scripts is tried against it, but an independent review is still to come.
- **A Mac.** The release workflow builds the macOS disk images, and an automated check has started the app on a hosted Mac, but no person has used it on a Mac yet.
- **A signed build.** Downloads are unsigned, so Windows SmartScreen and macOS Gatekeeper warn on first
  launch.
