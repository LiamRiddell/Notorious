/**
 * @module
 * A vault on disk holding a real dataset, for tests that run through a real core and its workers
 * (#1677, #1674): made as the vault worker makes it, with the device's replica and key in the app
 * state so the core opens it as that device, and its rows filled and compacted.
 */
import "#every-plugin-model";
import { encodeBase64 } from "@std/encoding";
import { present } from "#test-kit";
import { applyContentEdits, contentTypeOf } from "@notorious/model";
import {
  boardFolder,
  compactDocument,
  createContent,
  DocumentStore,
  type MemoryAppState,
  newId,
  VaultService,
} from "@notorious/vault";

/**
 * Makes a vault in `folder` holding a dataset of one field with a row for each of `cells`, as this
 * device's vault worker makes it, and puts the device's replica and key in `appState` so the core
 * opens it as that device. Answers the dataset's id.
 */
export async function vaultWithDataset(
  folder: string,
  appState: MemoryAppState,
  cells: readonly string[],
): Promise<string> {
  const replica = newId();
  const vault = newId();
  const device = { replica, seed: crypto.getRandomValues(new Uint8Array(32)) };
  await appState.setSetting("device.replica", replica);
  await appState.setSetting(`device.key.v${vault}`, encodeBase64(device.seed));
  const service = await VaultService.start(folder, replica, true, null, null, vault, device);
  try {
    const maker = { name: "Leads", addedBy: "person", project: null };
    const assets = await service.assets();
    const { document } = await createContent(service.contents, assets, "dataset", 1, maker);
    const store = await DocumentStore.open(service.storage, boardFolder(document), replica);
    const part = present(contentTypeOf("dataset"), "the dataset type").part;
    // One field, then a row a cell, as a person typing them would.
    applyContentEdits(store.document, part, [
      { operation: "set", root: "columns", key: "c0.name", value: "Note" },
      { operation: "set", root: "columns", key: "c0.order", value: 0 },
      ...cells.flatMap((cell, at) => [
        { operation: "set", root: "rows", key: `${at}-r${at}`, value: {} },
        { operation: "set", root: "cells", key: `${at}-r${at}.c0`, value: cell },
      ]),
    ]);
    store.document.commit("test.dataset");
    await store.save();
    await compactDocument(store, 1);
    store.document.free();
    return document;
  } finally {
    await service.close();
  }
}
