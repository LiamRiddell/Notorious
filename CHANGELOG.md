# Changelog

All notable changes to Notorious are listed here, newest first. 0.35.3 is the first public release.

## 0.35.3 (2026-12-21)

### Added

- Downloads for macOS and Linux. A version tag makes a release with four downloads, each with a SHA-256 file: Windows (zip), Linux (tar.gz), and macOS for Apple silicon and for Intel (zip of `notorious.app`). They are marked a prerelease while the version is below 1.0.
- An installer beside every archive: a per person setup for Windows, a disk image for each Mac architecture, and a .deb and an AppImage for Linux.
- A project website with the product video, a download page with the checksum and the SmartScreen steps, a blog and a privacy page, in the app's light and dark themes.
- A Code of Conduct, bug report and feature request forms, and a project status page that says what works, what is held back and what is not yet proven.

### Changed

- The README opens with the demo board, a short paragraph and four short feature blocks, and keeps the architecture and build steps under "For developers".
- Command and parameter descriptions, the export dialog and the generated references describe what Notorious does in their own words and no longer name other products.
- The Windows setup shows the Notorious clover and app icon in its wizard, and Apps and features links to the project page, its issues and its releases.
- The launch FAQ says what leaves the machine: the update check, on by default and off in Settings, and exchange rates and link previews, both off until turned on.

### Fixed

- Board, Export as, Markdown opens the export dialog on Markdown, and JSON Canvas on JSON Canvas. Both rows used to open it on JSON Canvas. With nothing selected they export the whole board.
- The chat's model menu lists the provider's models when the chat is open on a board. It showed "This provider lists no models" there, although it worked on Home.
- Choosing a model in the chat's model menu changes the model chip, and the next turn runs on that model. Marking a model as a favorite and refreshing a provider's list had the same gap.
- The Show button of a turn in the agent chat selects, frames and rings the blocks the turn changed or made. A turn with no blocks to show says so in the board's status line.
- After the chat's Undo of a turn on a board, the turn row says the board is as it was before the turn and offers Redo.
- Choosing Ollama or any OpenAI-compatible service in Settings, Agents, Add model no longer drops the page into its error screen. The Add agent form shows its two switches with their words, and Settings, Labs lists only what the alpha ships.
- The board's Undo in the tool rail is the person's own and never takes an agent's turn, which the Undo on the turn's summary row takes.
