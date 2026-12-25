/**
 * @module
 * What a folder's vault file says before its worker starts, and what this device remembers of
 * each vault it has opened (ADR-0404 §1, the security review's S14). The vault worker reads the
 * manifest again in full and checks an encrypted one's MAC once the key is in hand; what the core
 * adds is memory: a vault this device knew as encrypted whose manifest now names no encryption,
 * or whose format went down, is refused by name before its worker starts, so nothing plain is
 * ever written beside its sealed files.
 *
 * ```mermaid
 * flowchart LR
 *   FILE["notorious.json"] --> FACTS["id, encrypted, format"]
 *   FACTS --> RECORD{"this device's record of the id"}
 *   RECORD -->|"was encrypted, now plain"| REFUSED["manifest_changed"]
 *   RECORD -->|"format went down"| REFUSED
 *   RECORD -->|"agrees, or none"| WORKER["the vault worker opens it"]
 * ```
 */
import { join } from "@std/path";
import { logFailure } from "@notorious/validation/errorReports";
import { checkJson, ownField, unknownValue } from "@notorious/validation";
import {
  type AppState,
  MANIFEST_FILE,
  VAULT_FORMAT_VERSION,
  type VaultRecord,
} from "@notorious/vault";
import type { EncryptionState } from "./vaultThread.ts";
import { VaultRefusal } from "./vaultRefusals.ts";

/**
 * What a folder's vault file says before the vault is opened: its id, whether its files are
 * sealed (#1483) and its format, or null for a format that is not a whole number. Only the id is
 * taken, and only when it is a vault id, so it can name the journal folder and the key safely; the
 * vault worker reads the file again, in full, through its schema.
 */
export interface VaultFileFacts {
  readonly id: string;
  readonly encrypted: boolean;
  readonly format: number | null;
}

/**
 * The manifest a conversion to an encrypted vault stages (vault/convertibleStorage.ts), whose
 * presence says the vault is half way through being encrypted and its key is needed to open it.
 */
const STAGED_MANIFEST_PATH = ["sealing", MANIFEST_FILE] as const;

/**
 * The facts in one manifest file, or null when it is not there, is too large or names no vault.
 */
async function manifestFacts(file: string): Promise<VaultFileFacts | null> {
  let text: string;
  try {
    text = await Deno.readTextFile(file);
  } catch (error) {
    // A folder with no vault file holds no vault; one that cannot be read is logged as well.
    if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
    return null;
  }
  if (text.length > 10_000) return null;
  const read = checkJson(unknownValue(), text);
  if (!read.ok) return null;
  const id = ownField(read.value, "id");
  if (typeof id !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return null;
  // Any `encryption` field at all means the key is asked for; the worker checks its shape.
  const encryption = ownField(read.value, "encryption");
  const format = ownField(read.value, "format");
  return {
    id,
    encrypted: encryption !== undefined && encryption !== null,
    format: typeof format === "number" && Number.isSafeInteger(format) && format >= 1
      ? format
      : null,
  };
}

/**
 * The facts in a folder's vault file, or null when there is none to read or it names no vault. A
 * vault found half way through being encrypted counts as encrypted, since its key is needed to read
 * the files already sealed; one cut off between the two steps of the manifest swap has only the
 * staged manifest, which names it.
 */
export async function vaultFileIn(folder: string): Promise<VaultFileFacts | null> {
  const root = await manifestFacts(join(folder, MANIFEST_FILE));
  if (root?.encrypted === true) return root;
  const staged = await manifestFacts(join(folder, ...STAGED_MANIFEST_PATH));
  if (staged === null) return root;
  return root !== null && root.id !== staged.id ? root : { ...staged, encrypted: true };
}

/**
 * The id in a folder's vault file, or null when there is none to read.
 */
export async function vaultIdIn(folder: string): Promise<string | null> {
  return (await vaultFileIn(folder))?.id ?? null;
}

/**
 * True when a newer Notorious wrote the vault file (ADR-0408): its worker opens it read-only, and
 * the core starts no crash journal and no sync for it.
 */
export function isNewerVault(found: VaultFileFacts | null): boolean {
  return found !== null && found.format !== null && found.format > VAULT_FORMAT_VERSION;
}

/**
 * Refuses, by name and before the vault's worker starts, a vault file that is not what this device
 * remembers of the vault with its id: one this device opened encrypted that now names no
 * encryption, or one whose format is lower than the one it was opened at. A changed id makes it
 * another vault, which no record here speaks for; a plain manifest over sealed files is refused by
 * the vault worker whatever its id.
 */
export async function checkRemembered(
  appState: AppState,
  found: VaultFileFacts | null,
): Promise<void> {
  if (found === null) return;
  const record = await appState.getVault(found.id);
  if (record === undefined) return;
  if (record.encrypted === true && !found.encrypted) {
    throw new VaultRefusal(
      "manifest_changed",
      "this vault was encrypted when this device last opened it, and its vault file now names no encryption",
    );
  }
  if (record.format !== undefined && found.format !== null && found.format < record.format) {
    throw new VaultRefusal(
      "manifest_changed",
      `this vault was at format ${record.format} when this device last opened it, and its vault file now says ${found.format}`,
    );
  }
}

/**
 * Remembers that the vault `id` is encrypted, once a conversion turned it so, so a manifest that
 * later loses its `encryption` is refused even if the vault is never shown again first.
 */
export async function rememberEncrypted(appState: AppState, id: string): Promise<void> {
  const record = await appState.getVault(id);
  if (record === undefined || record.encrypted === true) return;
  await appState.putVault({ ...record, encrypted: true });
}

/**
 * `record` as it is kept each time its vault is shown: opened now, with the format and encryption
 * its manifest said, so a manifest stripped later is refused (S14). Once encrypted, a record stays
 * so.
 */
export function rememberedRecord(
  record: VaultRecord,
  thread: { readonly format: number; readonly encryption: EncryptionState },
): VaultRecord {
  return {
    ...record,
    lastOpened: new Date().toISOString(),
    format: thread.format,
    encrypted: record.encrypted === true || thread.encryption !== "plain",
  };
}

/**
 * The fields of `record` the page is shown: what this device remembers of the manifest stays in
 * the core.
 */
export function shownRecord(record: VaultRecord): VaultRecord {
  const { id, path, name, lastOpened } = record;
  return { id, path, name, lastOpened };
}
