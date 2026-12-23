/**
 * @module
 * The English messages of the command palette, opened by a key press, so its words are in the
 * second script and arrive when it opens (ADR-0275). The ids and syntax are those of every
 * message (ADR-0272).
 */
export const PALETTE_MESSAGES = {
  "palette.title": "Command palette",
  "palette.placeholder": "Type a command",
  "palette.search": "Search commands",
  "palette.commands": "Commands",
  "palette.keyEscape": "Esc",
  "palette.noMatch": "No commands match",
  "palette.empty":
    "This searches commands, not the text in your notes. Some commands wait for a board or a selection.",
  "palette.clear": "Clear search",
  "palette.settings": "Settings",
  "palette.settingsHelp": "Opens Settings: preferences, agents and the vault.",
  "palette.recipeTitle": "Run recipe: {name}",
  "palette.recipeSaved":
    "Saved by {author}, who could {scope}. It runs with your own access, not theirs: every board of this vault, with changes.",
  "palette.recipeRan": "Ran recipe: {name}",
  "palette.scopeAllWrite": "change every board",
  "palette.scopeAllRead": "only read every board",
  "palette.scopeSomeWrite": "{count, plural, one {change # board} other {change # boards}}",
  "palette.scopeSomeRead": "{count, plural, one {only read # board} other {only read # boards}}",
} as const;
