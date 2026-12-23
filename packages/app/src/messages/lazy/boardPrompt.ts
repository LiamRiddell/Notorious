/**
 * @module
 * The English messages of the empty board's prompt box, which draws a few milliseconds after the
 * board does, once the second script has brought them (ADR-0275). The ids and syntax are those of
 * every message (ADR-0272).
 */
export const BOARD_PROMPT_MESSAGES = {
  "boardPrompt.hints":
    "Paste or drop anything onto the board · Pick a tool on the left, or press Escape, then its letter",
  "boardPrompt.more": "More",
  "boardPrompt.templates": "Templates",
  "boardPrompt.templatesDescription": "Place blocks saved from a board",
} as const;
