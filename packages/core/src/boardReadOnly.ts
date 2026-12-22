/**
 * @module
 * Why a board cannot be written and what a write to it is told (#237, ADR-0109, ADR-0304,
 * ADR-0308), for the person and for agents alike.
 */

/**
 * Why a board can't be written (#237, ADR-0109, ADR-0304, ADR-0308): another device migrated the
 * board (`newer_format`) or the vault's tree (`newer_vault`) to a schema newer than this build
 * reads, Windows refuses the vault's folder, or the folder can't be reached (moved, or its drive
 * gone). The name is the stable reason; agents see it as a `not_allowed` refusal with its message.
 */
export type BoardReadOnly = "newer_format" | "newer_vault" | "folder_read_only" | "vault_moved";

/**
 * The refusal a write to a read-only board gets, naming why, for the person and agents alike.
 */
export const READ_ONLY_MESSAGES: Readonly<Record<BoardReadOnly, string>> = Object.freeze({
  newer_format:
    "This board was updated by a newer version of Notorious. Update the app to edit it.",
  newer_vault:
    "Update Notorious to open this vault. A newer version updated it; this one only reads it.",
  folder_read_only: "This board is read-only: Windows isn't letting Notorious write to its vault",
  vault_moved: "This board is read-only: its vault can't be reached (moved, or its drive gone)",
});
