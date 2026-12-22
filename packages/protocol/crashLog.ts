/**
 * @module
 * @notorious/protocol/crashLog: the crash log's entry format and what `app.crash.read` answers
 * (#1272, ADR-0322). The core and the shell host write and read the log through it, and the
 * page reads `app.crash.read`'s answer through it. It imports no error registry, so the page's
 * first script carries only its schemas (ADR-0167).
 */
export {
  CRASH_ACTIONS,
  CRASH_ID,
  CRASH_LOG_FORMAT,
  CRASH_WRITERS,
  type CrashAction,
  type CrashCounts,
  type CrashEntry,
  crashEntrySchema,
  type CrashLogEntry,
  type CrashLogRead,
  crashLogReadSchema,
  type CrashWriter,
  MAX_CRASH_ENTRIES,
  MAX_CRASH_ENTRY_BYTES,
  MAX_CRASH_TECHNICAL,
  MAX_CRASHES_ANSWERED,
} from "./src/crashLog.ts";
