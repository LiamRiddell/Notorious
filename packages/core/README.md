# @notorious/core

The headless core: the app core that keeps vaults, boards, agents and app state; the page bridge
that answers the Core API; the agent endpoint; and the core worker that runs them all off the main
thread (docs/architecture/core.md). The shell host in `apps/desktop` starts the core worker and
keeps only the window, the tray and the native folder dialog.

May depend on: `@notorious/validation`, `@notorious/protocol`, `@notorious/model`,
`@notorious/vault`, `@notorious/commands`, `@notorious/collaboration-server`,
`@notorious/mcp-gateway`, `@notorious/search`, `@notorious/solve-engine` (see engineering.md). It
never imports the shell, the UI or the canvas.
