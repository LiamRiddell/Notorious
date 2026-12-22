/**
 * @module
 * Grow-only data version keys and which of them to believe (ADR-0404 §2, §4 and §8, ADR-0406 §5,
 * #1717). A plugin's data version is kept as keys holding `true`, one for each version reached: in
 * a board's `meta` as `plugin.<id>.v.<n>`, in a content document's `meta` as `v.<n>`. The version
 * is the highest key believed, so a merge never takes it backward (one key overwritten by the last
 * writer was proven to).
 *
 * Any replica can write a key, so a key is believed only when three things hold: the peer that
 * wrote it last is one the vault's device ledger admits (`VersionWitness.admits`), that peer made
 * a step commit of the owning plugin reaching that version (its commit message names the step),
 * and the version is no higher than any ledger device reports running
 * (`VersionWitness.highestReported`). A forged `v.999`, from a stranger, from a ledger device that
 * made no such step, or above every device's version, is left out and named in `ignored`.
 *
 * Until the device ledger of vault format 3 lands (#1750) a process reads with `ANY_WITNESS`,
 * which admits every peer and caps nothing; the step commit is still required.
 */
import type { LoroDoc, PeerID } from "loro-crdt";

/**
 * What the vault's device ledger says of the peers and versions it knows (ADR-0404 §4).
 */
export interface VersionWitness {
  /**
   * Whether the peer is bound to an admitted, unrevoked device.
   */
  admits(peer: string): boolean;
  /**
   * The highest data version of `plugin` any admitted device's ledger record reports running.
   */
  highestReported(plugin: string): number;
}

/**
 * The witness while no ledger is known: every peer admitted, no version capped.
 */
export const ANY_WITNESS: VersionWitness = Object.freeze({
  admits: () => true,
  highestReported: () => Number.MAX_SAFE_INTEGER,
});

/**
 * Whether commit message `message`, `<prefix>:<from>-><to>`, is a step commit reaching `version`:
 * a chain from 1 to 3 writes the keys of versions 2 and 3 under one commit.
 */
export function stepReaches(message: string, prefix: string, version: number): boolean {
  if (!message.startsWith(prefix)) return false;
  const found = /:([0-9]{1,9})->([0-9]{1,9})$/.exec(message);
  return found !== null && Number(found[1]) < version && version <= Number(found[2]);
}

/**
 * The versions a set of keys holds, and the keys left out as not believed.
 */
export interface BelievedVersions {
  readonly versions: readonly number[];
  readonly ignored: readonly { readonly key: string; readonly why: string }[];
}

/**
 * Whether `peer` made a commit whose message is a step reaching `version`, as `stepMessage`
 * recognizes it.
 */
function madeStep(
  loro: LoroDoc,
  peer: PeerID,
  version: number,
  isStep: (message: string, version: number) => boolean,
): boolean {
  const changes = loro.getAllChanges().get(peer) ?? [];
  return changes.some((change) =>
    typeof change.message === "string" && isStep(change.message, version)
  );
}

/**
 * The versions the version keys of map `map` (keys matching `pattern`, the version its first
 * group) hold and are believed, lowest first, with the keys left out and why.
 */
export function believedVersions(
  loro: LoroDoc,
  map: string,
  pattern: RegExp,
  plugin: string,
  isStep: (message: string, version: number) => boolean,
  witness: VersionWitness,
): BelievedVersions {
  const meta = loro.getMap(map);
  const versions: number[] = [];
  const ignored: { key: string; why: string }[] = [];
  for (const key of meta.keys()) {
    const found = pattern.exec(key);
    if (found === null || meta.get(key) !== true) continue;
    const version = Number(found[1]);
    // Version 1 is where every document starts: its creator writes it with the document.
    if (version === 1) {
      versions.push(version);
      continue;
    }
    const peer = meta.getLastEditor(key);
    const why = peer === undefined || !witness.admits(peer)
      ? "written by a device the ledger does not admit"
      : version > witness.highestReported(plugin)
      ? "above every version a ledger device runs"
      : madeStep(loro, peer, version, isStep)
      ? null
      : "written by no step commit of its plugin";
    if (why === null) versions.push(version);
    else ignored.push({ key: key.slice(0, 64), why });
  }
  return { versions: versions.sort((left, right) => left - right), ignored };
}
