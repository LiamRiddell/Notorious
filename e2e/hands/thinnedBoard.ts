/**
 * @module
 * A board whose old history was thinned (#4389), made as the vault thins one: a real compaction of
 * the board's files, run as this device while no core has the vault open. Only the clock is moved,
 * so the board's changes are past the history setting without a scenario taking months.
 */
import { present } from "#test-kit";
import { coreDevice } from "#vault-devices";
import { compactDocument, openBoard, openVault } from "@notorious/vault";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";

/**
 * How far on the clock is when the board is thinned, in milliseconds: 200 days, past every history
 * setting that ends.
 */
const LATER_MS = 200 * 24 * 60 * 60 * 1000;

/**
 * How many chunks a compaction waits for, as the vault's own does.
 */
const CHUNKS = 32;

/**
 * What time and the vault do to a board nobody touches for months.
 */
export class ThinnedBoard {
  readonly #place: HandsPlace;

  /**
   * Makes the hands of the scenario at `place`.
   */
  constructor(place: HandsPlace) {
    this.#place = place;
  }

  /**
   * Thins the history of the scenario's board, which has a block on it, and opens the vault again.
   * An agent's connection ends with the core. Throws `scenario.invalid` when nothing was cut.
   */
  async thinsHistory(): Promise<void> {
    const { world } = this.#place;
    const core = this.#place.core();
    const folder = present((await core.snapshot()).vault?.path, "the open vault's folder");
    // No core may hold the board's files while they are compacted. The world closes it once more.
    await core.close();
    const now = Date.now;
    Date.now = () => now() + LATER_MS;
    try {
      await this.#compacts(folder);
    } finally {
      Date.now = now;
    }
    await world.restartCore();
  }

  /**
   * Makes one change to the board in `folder`, so there is history to keep, and compacts it under
   * the shortest history setting.
   */
  async #compacts(folder: string): Promise<void> {
    const device = await coreDevice(this.#place.appState, folder);
    const { storage } = await openVault(folder, null, device);
    const { store, board } = await openBoard(storage, this.#place.world.board, device.replica);
    const [block] = board.blocks().values();
    const { id, x, y } = present(block, "a block on the board");
    board.moveBlock(id, x + 1, y);
    board.commit();
    await store.save();
    await compactDocument(store, CHUNKS, "7d");
    const thinned = await openBoard(storage, this.#place.world.board, device.replica);
    if (Object.keys(thinned.store.document.historyStart()).length === 0) {
      throw new ScenarioError("scenario.invalid", "The board's history was not thinned");
    }
  }
}
