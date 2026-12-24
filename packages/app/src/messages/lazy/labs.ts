/**
 * @module
 * The English words of Settings, Labs (ADR-0357): each plugin's title and one line saying what it
 * adds, and the section's own words. The ids are `settings.labs.<plugin>.title` and
 * `.description`; `labsPlugins.ts` maps each plugin to them so a misspelt id does not compile.
 * Part of the second script (ADR-0275), spread into the Settings messages.
 */
export const LABS_MESSAGES = {
  "settings.section.labs": "Labs",
  "settings.page.labsDescription":
    "Features you can turn off. Each one is on in this release; turn one off if you do not want it, and turn it back on any time. What you made with it stays in your vault either way.",
  "settings.labs.heading": "Plugins by what they add",
  "settings.labs.placeholder.title": "The {plugin} plugin is turned off",
  "settings.labs.placeholder.description":
    "This {kind} is kept as it is. Turn {plugin} on in Labs to see and change it.",
  "settings.labs.placeholder.open": "Open Labs",
  "settings.labs.placeholder.somePlugin": "a plugin",
  // A block of a plugin held back until its own release (ADR-0403): no Open Labs, nothing to do.
  "settings.labs.placeholder.unreleasedTitle": "Coming in a later release: {plugin}",
  "settings.labs.placeholder.unreleasedDescription":
    "This {kind} comes from a feature that is not released yet. It is kept as it is.",
  // The refusal of turning such a plugin on, by its code (ADR-0403).
  "error.plugin.unreleased":
    "Coming in a later release. Anything made with {plugin} stays on your boards.",
  // The refusal of a command a feature held back keeps out, by its code (ADR-0421).
  "error.feature.unreleased":
    "That is coming in a later release. Anything made with it stays on your boards.",
  "settings.labs.placeholder.newerTitle": "Made in a newer version of Notorious",
  "settings.labs.placeholder.newerDescription":
    "This block is kept as it is. Update Notorious to see and change it.",
  // The banner of a plugin's data a board left as it was, by the error's code (#1572).
  "error.migration.pluginLeft.title": "Your work is safe",
  "error.migration.pluginLeft.newer":
    "Some {plugin} data on this board was made by a newer version of Notorious. It is kept as it is; update Notorious to use it.",
  "error.migration.pluginLeft.failed":
    "Some {plugin} data on this board could not be brought up to date. It is kept as it is, and there is nothing you need to do.",
  "error.migration.pluginLeft.close": "Close",
  "settings.labs.core.heading": "Always on",
  "settings.labs.core.description": "The basics of Notorious. These have no switch.",
  "settings.labs.group.blocks": "Blocks",
  "settings.labs.group.board": "Board tools",
  "settings.labs.group.together": "Working together",
  "settings.labs.group.intelligence": "Intelligence",
  "settings.labs.group.data": "Storage and export",
  "settings.labs.pinned": "Set by NOTORIOUS_PLUGINS",
  "settings.labs.required": "On while an encrypted vault is open, so it stays readable",
  "settings.labs.needs": "Needs {plugin} on",
  "settings.labs.failed": "Could not start. Your work is safe; turn it off and on to try again.",
  "settings.labs.canvas.title": "Canvas basics",
  "settings.labs.canvas.description": "Pan, zoom, select, move, resize, delete, undo and redo.",
  "settings.labs.notes.title": "Notes and text",
  "settings.labs.notes.description": "Notes and text blocks.",
  "settings.labs.links.title": "Links",
  "settings.labs.links.description": "Link cards with a preview, and links between boards.",
  "settings.labs.search.title": "Search",
  "settings.labs.search.description":
    "Find text on any board, and find boards and projects by name.",
  "settings.labs.markdownExport.title": "Markdown export",
  "settings.labs.markdownExport.description": "Write boards out as Markdown files.",
  "settings.labs.vault.title": "Local vault",
  "settings.labs.vault.description": "Your boards, kept in a folder on this computer.",
  "settings.labs.agents.title": "Agents over MCP",
  "settings.labs.agents.description": "Let agents you allow read and edit your boards.",
  "settings.labs.stickies.title": "Sticky notes",
  "settings.labs.stickies.description": "Colored stickies you write on and stack.",
  "settings.labs.shapes.title": "Shapes",
  "settings.labs.shapes.description": "Basic and flowchart shapes for simple diagrams.",
  "settings.labs.frames.title": "Frames",
  "settings.labs.frames.description":
    "Frames that hold blocks and set the order of a walk through the board.",
  "settings.labs.drawings.title": "Drawing",
  "settings.labs.drawings.description": "The pen, the highlighter and the eraser.",
  "settings.labs.images.title": "Images",
  "settings.labs.images.description": "Pictures dropped, pasted or added, with crop and alt text.",
  "settings.labs.groups.title": "Groups",
  "settings.labs.groups.description": "Gather blocks so they move and lock together.",
  "settings.labs.stamps.title": "Stamps",
  "settings.labs.stamps.description": "Small marks to place anywhere on a board.",
  "settings.labs.tables.title": "Tables",
  "settings.labs.tables.description": "Tables with typed columns, sorting, filters and card views.",
  "settings.labs.diagrams.title": "Mermaid diagrams",
  "settings.labs.diagrams.description": "Diagrams written as text and drawn on the board.",
  "settings.labs.connectors.title": "Connectors and relationships",
  "settings.labs.connectors.description":
    "Lines and arrows between blocks, and reading a board's relationships.",
  "settings.labs.subBoards.title": "Sub boards",
  "settings.labs.subBoards.description": "Make a board inside a board and move between them.",
  "settings.labs.arranging.title": "Align and layout",
  "settings.labs.arranging.description": "Align, distribute, tidy and lay out blocks.",
  "settings.labs.layers.title": "Layers",
  "settings.labs.layers.description": "Hide, lock and reorder sets of blocks.",
  "settings.labs.tags.title": "Tags",
  "settings.labs.tags.description": "Color tags on blocks, with highlighting.",
  "settings.labs.templates.title": "Templates and styles",
  "settings.labs.templates.description": "Save templates, style presets and brand colors.",
  "settings.labs.presentations.title": "Presentations",
  "settings.labs.presentations.description": "Present a board frame by frame.",
  "settings.labs.comments.title": "Comments",
  "settings.labs.comments.description": "Threads of comments pinned to the board.",
  "settings.labs.voting.title": "Dot voting",
  "settings.labs.voting.description": "Vote on blocks with a number of dots.",
  "settings.labs.timers.title": "Timers",
  "settings.labs.timers.description": "A countdown timer on the board.",
  "settings.labs.presence.title": "Presence and reactions",
  "settings.labs.presence.description": "Follow others and bring them to your view.",
  "settings.labs.history.title": "History",
  "settings.labs.history.description":
    "Look at a board as it was and copy blocks from it. You can't restore a whole version yet.",
  "settings.labs.solve.title": "Solve in notes",
  "settings.labs.solve.description": "Notes that work out numbers, units and money as you type.",
  "settings.labs.aiAgent.title": "Built-in agent and models",
  "settings.labs.aiAgent.description":
    "Ask an agent inside the app, with the models and keys you add.",
  "settings.labs.sync.title": "Sync and storage backends",
  "settings.labs.sync.description": "Copy a vault to an S3-compatible bucket or a WebDAV folder.",
  "settings.labs.encryption.title": "Vault encryption",
  "settings.labs.encryption.description": "Encrypt a vault with a key only you hold.",
  "settings.labs.exportExtras.title": "More exports",
  "settings.labs.exportExtras.description": "Export a board as an image, a PDF and other formats.",
} as const;
