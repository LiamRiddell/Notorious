/**
 * @module
 * What this device ran of each plugin last session (#1717, ADR-0408): the release and data version
 * of each plugin package, kept in app state as one JSON text under `plugins.ran`. A plugin whose
 * package is newer than the one last run was updated since: its migration steps wait for the next
 * session, so a bad step never migrates a vault the moment an update lands, and the person has a
 * session to go back. A package older than the one last run is a downgrade: it is named in the
 * log, its steps wait too, and the kept record stays at the newer one, so going back and forth
 * never lowers it.
 */
import {
  declarationOf,
  type LastRan,
  PLUGINS,
  releaseBefore,
  releaseParts,
} from "@notorious/plugins";
import { checkJson, dictionary, fieldsOf, number, text } from "@notorious/validation";

/**
 * The longest record kept, in characters.
 */
export const MAX_RAN_TEXT = 8_192;

/**
 * The record as kept: each plugin's last release and data version, by id.
 */
const RAN = dictionary(
  fieldsOf({
    release: text({ max: 20 }),
    version: number({ min: 1, max: 1_000_000, whole: true }),
  }),
  { max: 64 },
);

/**
 * What a session start found.
 */
export interface PluginSession {
  /**
   * The plugins updated or downgraded since the last session, whose steps wait.
   */
  readonly deferred: ReadonlySet<string>;
  /**
   * The plugins whose package is older than the one last run.
   */
  readonly downgraded: readonly string[];
  /**
   * The record to keep for the next session.
   */
  readonly kept: string;
}

/**
 * The record kept last session, by plugin id; nothing for a value that does not read.
 */
function lastRanOf(stored: unknown): ReadonlyMap<string, LastRan> {
  if (typeof stored !== "string" || stored.length > MAX_RAN_TEXT) return new Map();
  const read = checkJson(RAN, stored);
  if (!read.ok) return new Map();
  return new Map(
    Object.entries(read.value).filter(([, ran]) => releaseParts(ran.release) !== null),
  );
}

/**
 * Reads the record kept last session against the plugin packages this process joined.
 */
export function sessionOf(stored: unknown): PluginSession {
  const last = lastRanOf(stored);
  const deferred = new Set<string>();
  const downgraded: string[] = [];
  const kept: Record<string, LastRan> = {};
  for (const manifest of PLUGINS) {
    const declared = declarationOf(manifest.id);
    if (declared === undefined) continue;
    const now = { release: declared.release, version: declared.version };
    const before = last.get(manifest.id);
    const older = before !== undefined &&
      (releaseBefore(now.release, before.release) || now.version < before.version);
    const newer = before !== undefined && !older &&
      (releaseBefore(before.release, now.release) || before.version < now.version);
    if (older) downgraded.push(manifest.id);
    if (older || newer) deferred.add(manifest.id);
    kept[manifest.id] = older && before !== undefined ? before : now;
  }
  return { deferred, downgraded, kept: JSON.stringify(kept) };
}
