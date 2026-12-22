/**
 * @module
 * The English messages of Board details, opened from the board menu, so its words are in the
 * second script and arrive when it opens (ADR-0275). The ids and syntax are those of every
 * message (ADR-0272).
 */
export const BOARD_DETAILS_MESSAGES = {
  "boardDetails.title": "{name} details",
  "boardDetails.untitled": "Untitled board",
  "boardDetails.close": "Close",
  "boardDetails.project": "Project",
  "boardDetails.noProject": "No project",
  "boardDetails.created": "Created",
  "boardDetails.lastEdited": "Last edited",
  "boardDetails.notEdited": "Not edited yet",
  "boardDetails.holds": "Holds",
  "boardDetails.holdsCounts":
    "{blocks, number} {blocks, plural, one {block} other {blocks}}, {notes, number} {notes, plural, one {note} other {notes}}",
  "boardDetails.notCounted": "Not counted yet",
  "boardDetails.location": "Location",
  "boardDetails.notKnown": "Not known",
} as const;
