/**
 * @module
 * The English messages of the small fields and pickers that open over a board or a dialog by
 * choice: Link to, the question before a site opens, Alt text, the cursor chat box, a project's
 * icon and the emoji picker. They are in the second script and arrive when one opens (ADR-0275).
 * The ids and syntax are those of every message (ADR-0272).
 */
export const FIELDS_MESSAGES = {
  "fields.link.label": "Link",
  "fields.link.placeholder": "Paste a web page, email address or block link",
  "fields.link.refused": "Use a web page, an email address or a block link",
  "fields.link.askTitle": "Open this link?",
  "fields.link.askDescription":
    "It opens in your browser. Notorious asks once for each site; this one is {site}.",
  "fields.link.open": "Open",
  "fields.link.cancel": "Cancel",
  "fields.altText.label": "Alt text",
  "fields.altText.placeholder": "Describe the image for people who can't see it",
  "fields.altText.theirs": "Someone else changed this alt text to:",
  "fields.altText.theirsEmpty": "Someone else removed this alt text",
  "fields.altText.useTheirs": "Use theirs",
  "fields.altText.keepMine": "Keep mine",
  "fields.icon.change": "Change icon",
  "fields.emoji.search": "Search emoji",
  "fields.emoji.none": "No emoji found",
  "linkPicker.all": "All boards",
  "linkPicker.noProject": "Boards in no project",
} as const;
