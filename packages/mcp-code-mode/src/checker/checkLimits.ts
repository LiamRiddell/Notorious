/**
 * @module
 * The limits both sides of the semantic checker hold to (ADR-0626): the loader, which runs in the
 * core, and the checker's child process. They are kept apart from the child's own modules, because
 * those load TypeScript and empty `process.env` as they are imported, which only the child may do.
 */
import { MAX_SCRIPT_CHARACTERS } from "../runTypes.ts";

/**
 * The most errors one check answers; the rest are counted.
 */
export const MAX_CHECK_ERRORS = 10;

/**
 * The longest line the checker child reads, in bytes: a script and its declarations at four bytes a
 * character, and an envelope. The declarations are the session's, built by the core.
 */
export const MAX_CHECK_REQUEST_BYTES = 4 * (MAX_SCRIPT_CHARACTERS + 1_000_000) + 4_096;
