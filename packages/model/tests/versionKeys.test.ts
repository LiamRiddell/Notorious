/**
 * Grow-only data version keys and which to believe (#1717, ADR-0404 §2, §4 and §8): a board's
 * `plugin.<id>.v.<n>` keys and a content document's `v.<n>` keys only grow, two devices that
 * migrate to versions 2 and 3 at once end at 3, and a key is believed only from a step commit of
 * the owning plugin by a device the ledger admits, never above the highest version a ledger
 * device runs: a forged `v.999` is left out and named.
 */
import { assert, assertEquals } from "@std/assert";
import {
  believedVersions,
  CrdtDocument,
  markContentVersion,
  migratePlugins,
  type PluginStep,
  pluginVersionKey,
  pluginVersionOf,
  type VersionWitness,
} from "../module.ts";
import { contentVersion, contentVersions } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A step of the tables plugin from `from`, writing nothing but the version.
 */
const step = (from: number): PluginStep => ({
  plugin: "tables",
  from,
  describe: `tables ${from} to ${from + 1}`,
  migrate: () => {},
});

const STEPS = [step(1), step(2)];

/**
 * A witness that admits only `peers` and caps the tables plugin at `highest`.
 */
function witness(peers: readonly string[], highest: number): VersionWitness {
  return { admits: (peer) => peers.includes(peer), highestReported: () => highest };
}

/**
 * The peer a document writes as.
 */
function peerOf(document: CrdtDocument): string {
  return loroOf(document).peerIdStr;
}

Deno.test("version keys: two devices migrating to versions 2 and 3 end at 3 on both", () => {
  const two = CrdtDocument.create();
  two.commit("board");
  const three = CrdtDocument.create();
  three.import(two.exportSince(null));
  const all = new Set(["tables"]);
  migratePlugins(two, all, { steps: STEPS, targets: new Map([["tables", 2]]) });
  migratePlugins(three, all, { steps: STEPS, targets: new Map([["tables", 3]]) });
  two.import(three.exportSince(null));
  three.import(two.exportSince(null));
  // One key overwritten by the last writer was proven to go backward (the review's V2).
  assertEquals(pluginVersionOf(two, "tables"), 3);
  assertEquals(pluginVersionOf(three, "tables"), 3);
});

Deno.test("version keys: a forged v.999 with no step commit is left out and named", () => {
  const document = CrdtDocument.create();
  migratePlugins(document, new Set(["tables"]), {
    steps: STEPS,
    targets: new Map([["tables", 2]]),
  });
  loroOf(document).getMap("meta").set(pluginVersionKey("tables", 999), true);
  document.commit("an ordinary edit");
  assertEquals(pluginVersionOf(document, "tables"), 2);
  const read = believedVersions(
    loroOf(document),
    "meta",
    /^plugin\.tables\.v\.([1-9][0-9]{0,8})$/,
    "tables",
    () => false,
    witness([peerOf(document)], 999),
  );
  assertEquals(
    read.ignored.map((each) => each.why).includes("written by no step commit of its plugin"),
    true,
  );
});

Deno.test("version keys: a stranger's step, and a step above every ledger device, are left out", () => {
  const document = CrdtDocument.create();
  migratePlugins(document, new Set(["tables"]), {
    steps: STEPS,
    targets: new Map([["tables", 3]]),
  });
  assertEquals(pluginVersionOf(document, "tables"), 3);
  assertEquals(pluginVersionOf(document, "tables", witness([], 9)), 1, "no admitted writer");
  assertEquals(pluginVersionOf(document, "tables", witness([peerOf(document)], 2)), 2, "capped");
  assertEquals(pluginVersionOf(document, "tables", witness([peerOf(document)], 9)), 3);
});

Deno.test("version keys: a content document believes only its creation and step commits", () => {
  const document = CrdtDocument.create();
  markContentVersion(document, 1);
  document.commit("content.create:fixtureCards:created-at-1");
  markContentVersion(document, 2);
  document.commit("content.step:fixtureCards:1->2");
  markContentVersion(document, 999);
  document.commit("content.edit:fixtureCards:agent");
  assertEquals(contentVersions(document), [1, 2]);
  assertEquals(contentVersion(document, witness([peerOf(document)], 1), "fixtureCards"), 1);
  assert(contentVersion(document) === 2);
});
