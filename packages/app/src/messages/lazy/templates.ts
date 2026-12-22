/**
 * @module
 * The English messages of the dialogs about templates and style presets: the list of templates,
 * Save as template and Save style as preset. Each is opened by choice, so its words are in the
 * second script and arrive when it opens (ADR-0275). The ids and syntax are those of every message
 * (ADR-0272).
 */
export const TEMPLATES_MESSAGES = {
  "presetDialog.title": "Save style as preset",
  "presetDialog.description": "Everyone in this vault can apply it from More.",
  "presetDialog.save": "Save preset",
  "presetDialog.cancel": "Cancel",
  "presetDialog.name": "Name",
  "presetDialog.saved": "Saved {name} as a preset",
  "templates.blocks": "{n, plural, one {# block} other {# blocks}}",
} as const;
