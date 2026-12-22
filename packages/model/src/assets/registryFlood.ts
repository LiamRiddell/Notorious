/**
 * @module
 * The change a hostile replica would write to flood one registry entry, for the tests and the
 * benchmarks that hold the registry to it (#1664). Nothing in the app calls it: the registry's own
 * code writes named keys only, and a change like this is what its gate refuses
 * (`registryAdmission.ts`).
 */
import { CrdtDocument, loroOf } from "../crdt.ts";
import { assetMap } from "./assetRegistry.ts";

/**
 * How one registry entry is flooded: the writer, the asset, how many keys it adds, and the length
 * of the one long value it adds under a key no reader asks for.
 */
export interface RegistryFlood {
  readonly writer: string;
  readonly asset: string;
  readonly keys: number;
  readonly valueLength: number;
}

/**
 * The update, over what `base` holds, in which `flood.writer` adds `flood.keys` keys named
 * `ref.<n>` and one text value of `flood.valueLength` characters to the entry of `flood.asset`, as
 * one change. `base` is left as it was.
 */
export function forgeRegistryFlood(base: CrdtDocument, flood: RegistryFlood): Uint8Array {
  const hostile = CrdtDocument.create(flood.writer);
  try {
    hostile.import(base.exportSince(null));
    const entry = loroOf(hostile).getMap(assetMap(flood.asset));
    for (let index = 0; index < flood.keys; index++) entry.set(`ref.${index}`, index);
    if (flood.valueLength > 0) entry.set("note", "x".repeat(flood.valueLength));
    hostile.commit("flood");
    return hostile.exportSince(base.version());
  } finally {
    hostile.free();
  }
}
