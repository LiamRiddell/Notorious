/**
 * @module
 * A vault's floor for each plugin and the window while older shapes may still arrive (ADR-0408,
 * #1717). The first device that writes a plugin's data at a newer version first writes a signed
 * floor decision `{ plugin, version, at }`; the vault's floor for the plugin is the highest valid
 * floor, and floors only rise. A floor is valid only when an admitted, unrevoked device of the
 * ledger signed it and that device's own ledger record runs the plugin at that version or higher.
 * Any other floor (an unknown key, a revoked device, a member whose record does not run that
 * version, a floor of 999) is ignored and named for the vault's health, and the plugin stays
 * writable. A device whose installed plugin is below the floor must update first.
 *
 * Every device that reads a floor writes a signed acknowledgment naming its last chunk pushed
 * before it. Until every admitted, unrevoked device has acknowledged, the plugin's steps expand
 * only and newer devices write both shapes, the old key the source of truth; then the contract
 * runs. Pure functions of what the ledger and the decisions say: the signatures are checked by the
 * vault worker that reads them (#1750), which hands in `verified`.
 *
 * ```mermaid
 * flowchart LR
 *   RECORDS["Floor decisions"] --> VALID{"signed by an admitted device<br/>that runs the version?"}
 *   VALID -->|"no"| IGNORED["Ignored, named in health"]
 *   VALID -->|"yes"| FLOOR["The vault's floor: the highest"]
 *   FLOOR --> ACKS{"every admitted device acknowledged?"}
 *   ACKS -->|"no"| EXPAND["Window open: expand, write both shapes"]
 *   ACKS -->|"yes"| CONTRACT["Window closed: contract, shapes change freely"]
 * ```
 */

/**
 * One device of the vault's ledger, as the vault worker read it (ADR-0404 §4).
 */
export interface LedgerDevice {
  readonly replica: string;
  readonly admitted: boolean;
  readonly revoked: boolean;
  /**
   * The data version of each plugin its ledger record says it runs.
   */
  readonly runs: (plugin: string) => number;
}

/**
 * The vault's device ledger, as the floor's checks read it.
 */
export interface FloorLedger {
  device(replica: string): LedgerDevice | undefined;
  devices(): readonly LedgerDevice[];
}

/**
 * A floor decision, its signature already checked by the vault worker.
 */
export interface FloorRecord {
  readonly plugin: string;
  readonly version: number;
  readonly signer: string;
  readonly verified: boolean;
}

/**
 * A device's acknowledgment of a floor, its signature already checked.
 */
export interface FloorAcknowledgment {
  readonly plugin: string;
  readonly version: number;
  readonly signer: string;
  readonly verified: boolean;
}

/**
 * A plugin's floor as the vault holds it, and the records ignored with why.
 */
export interface VaultFloor {
  readonly plugin: string;
  readonly floor: number;
  readonly ignored: readonly { readonly signer: string; readonly why: string }[];
}

/**
 * Why a floor record is not believed, or null when it is.
 */
function floorProblem(record: FloorRecord, ledger: FloorLedger): string | null {
  if (record.verified !== true) return "its signature does not verify";
  if (!Number.isSafeInteger(record.version) || record.version < 1) return "names no version";
  const signer = ledger.device(record.signer);
  if (signer === undefined) return "is signed by a key the ledger does not hold";
  if (!signer.admitted || signer.revoked) return "is signed by a device the ledger does not admit";
  if (signer.runs(record.plugin) < record.version) {
    return `is signed by a device whose ledger record does not run version ${record.version}`;
  }
  return null;
}

/**
 * The vault's floor for `plugin`: the highest valid floor among `records`, 0 for none, and every
 * record of the plugin ignored with why.
 */
export function vaultFloor(
  plugin: string,
  records: readonly FloorRecord[],
  ledger: FloorLedger,
): VaultFloor {
  let floor = 0;
  const ignored: { signer: string; why: string }[] = [];
  for (const record of records) {
    if (record.plugin !== plugin) continue;
    const why = floorProblem(record, ledger);
    if (why === null) floor = Math.max(floor, record.version);
    else ignored.push({ signer: String(record.signer).slice(0, 64), why });
  }
  return { plugin, floor, ignored };
}

/**
 * Whether a device whose installed plugin runs `installed` must update before it writes or opens
 * that plugin's content for editing.
 */
export function mustUpdate(installed: number, floor: number): boolean {
  return floor > installed;
}

/**
 * The window of a floor: open while an admitted, unrevoked device has not acknowledged it, with
 * the devices still waited for, by replica.
 */
export function floorWindow(
  plugin: string,
  floor: number,
  acknowledgments: readonly FloorAcknowledgment[],
  ledger: FloorLedger,
): { readonly open: boolean; readonly waiting: readonly string[] } {
  if (floor === 0) return { open: false, waiting: [] };
  const acknowledged = new Set(
    acknowledgments
      .filter((each) => each.plugin === plugin && each.verified === true && each.version >= floor)
      .map((each) => each.signer),
  );
  const waiting = ledger.devices()
    .filter((device) => device.admitted && !device.revoked && !acknowledged.has(device.replica))
    .map((device) => device.replica);
  return { open: waiting.length > 0, waiting };
}
