import type { ErrorPart } from "@notorious/validation/errors";

/**
 * Every kind of thread the core runs, as laid out in docs/architecture/engineering.md.
 */
export const THREAD_ROLES = [
  "core",
  "board",
  "content",
  "vault-io",
  "solve",
  "search",
  "export",
  "dialog",
  "history",
  "rates",
  "model",
  "preview",
  "storage-probe",
  "update",
  "credential",
  "sync",
  "compaction",
] as const;

/**
 * One kind of thread.
 */
export type ThreadRole = (typeof THREAD_ROLES)[number];

/**
 * True when `value` names a thread role.
 */
export function isThreadRole(value: unknown): value is ThreadRole {
  return THREAD_ROLES.some((role) => role === value);
}

/**
 * The part of the app each thread is, as an error names it (ADR-0321): the threads the
 * supervisor restarts by their own part, and the core's helpers as the core.
 */
export const PART_OF_ROLE: Readonly<Record<ThreadRole, ErrorPart>> = {
  "core": "core",
  "board": "board-worker",
  "content": "content-worker",
  "vault-io": "vault-worker",
  "solve": "solve-worker",
  "search": "search-worker",
  "history": "history-worker",
  "export": "core",
  "dialog": "shell",
  "rates": "core",
  "model": "core",
  "preview": "core",
  "storage-probe": "core",
  "update": "core",
  "credential": "shell",
  "sync": "core",
  // The compaction worker answers to the vault worker that starts it for one run (ADR-0414 §6).
  "compaction": "vault-worker",
};
