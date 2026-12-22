/**
 * @module
 * Windows Credential Manager (#1439, ADR-0207 addendum): one secret kept, read back and deleted
 * under a name of Notorious's own (`Notorious/<kind>/<id>`, `@notorious/protocol`'s
 * `secretTarget`), through `CredWriteW`, `CredReadW` and `CredDeleteW` of `advapi32.dll`, called
 * from the credential worker only. A secret is kept as a generic credential persisted on this
 * computer (`CRED_PERSIST_LOCAL_MACHINE`), so it never roams to another one with the profile, and
 * Windows keeps it encrypted for the person's account.
 *
 * Deno refuses every raw pointer call to a thread whose FFI grant names libraries (ADR-0034), and
 * a credential is a structure of pointers. So, as the dialog does, the worker holds addresses as
 * plain numbers: the name, the account and the secret are copied into memory from `LocalAlloc`
 * with `RtlMoveMemory`, the `CREDENTIALW` record that points at them is a buffer of numbers, and
 * what `CredReadW` answers is copied out the same way. Both come from `kernel32.dll`, the one
 * other library the worker may load. The memory that held a secret is zeroed before it is freed.
 *
 * Every failure is one fixed sentence with the Windows error number beside it, never a message
 * of the system's own and never the name's id or the secret.
 *
 * ```mermaid
 * flowchart LR
 *   WRITE["write: name, secret"] -->|"LocalAlloc, RtlMoveMemory"| RECORD["CREDENTIALW record"]
 *   RECORD -->|CredWriteW| STORE[("Credential Manager")]
 *   READ["read: name"] -->|CredReadW| STORE
 *   STORE -->|"record address"| COPY["RtlMoveMemory out, CredFree"]
 *   REMOVE["remove: name"] -->|CredDeleteW| STORE
 * ```
 */
import { check } from "@notorious/validation";
import { ArgumentError, IOError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { MAX_SECRET_LENGTH, SECRET_TARGET, SECRET_TEXT } from "@notorious/protocol";
import { DIALOG_LIBRARIES, wideString } from "./win32Dialog.ts";

/**
 * The libraries the credential worker may load, by full path: Credential Manager's calls, and
 * the memory calls that stand in for pointers.
 */
export const CREDENTIAL_LIBRARIES = Object.freeze(
  {
    advapi32: "C:/Windows/System32/advapi32.dll",
    kernel32: DIALOG_LIBRARIES.kernel32,
  } as const,
);

/**
 * What every failure of Credential Manager says. It names no credential and no secret.
 */
export const CREDENTIAL_FAILED = "Windows Credential Manager could not keep the secret.";

/**
 * The account every credential is kept under, which Credential Manager shows beside its name.
 */
export const CREDENTIAL_ACCOUNT = "Notorious";

/**
 * The size of a `CREDENTIALW` record on 64-bit Windows, and where each field it uses lies in it.
 */
export const CREDENTIAL_RECORD = Object.freeze(
  {
    size: 80,
    type: 4,
    targetName: 8,
    blobSize: 32,
    blob: 40,
    persist: 48,
    userName: 72,
  } as const,
);

/**
 * A generic credential, which any program may name as it likes.
 */
const CRED_TYPE_GENERIC = 1;

/**
 * Kept on this computer for this account, across sign-ins, and never roamed to another one.
 */
const CRED_PERSIST_LOCAL_MACHINE = 2;

/**
 * Windows' answer for a name that holds no credential.
 */
export const ERROR_NOT_FOUND = 1168;

/**
 * Fixed memory, zeroed as it is made.
 */
const LPTR = 0x40;

/**
 * The secret as Credential Manager keeps it: its UTF-16 code units, little endian, with no end
 * mark, so every well-formed string comes back exactly as it went in.
 */
export function secretBytes(secret: string): Uint8Array {
  const bytes = new Uint8Array(secret.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < secret.length; index++) {
    view.setUint16(index * 2, secret.charCodeAt(index), true);
  }
  return bytes;
}

/**
 * The secret kept as `bytes`, or null when they are not one: an odd count, more than
 * MAX_SECRET_LENGTH units, or a broken character, as another program's credential under the same
 * name could be.
 */
export function secretFromBytes(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0 || bytes.byteLength % 2 !== 0) return null;
  if (bytes.byteLength > MAX_SECRET_LENGTH * 2) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let secret = "";
  for (let index = 0; index < bytes.byteLength; index += 2) {
    secret += String.fromCharCode(view.getUint16(index, true));
  }
  return secret.isWellFormed() ? secret : null;
}

/**
 * The addresses a `CREDENTIALW` record points at, as numbers.
 */
export interface RecordAddresses {
  readonly targetName: bigint;
  readonly userName: bigint;
  readonly blob: bigint;
  readonly blobSize: number;
}

/**
 * The `CREDENTIALW` record of a generic credential kept on this computer, pointing at the name,
 * the account and the secret.
 */
export function credentialRecord(addresses: RecordAddresses): Uint8Array {
  const record = new Uint8Array(CREDENTIAL_RECORD.size);
  const view = new DataView(record.buffer);
  view.setUint32(CREDENTIAL_RECORD.type, CRED_TYPE_GENERIC, true);
  view.setBigUint64(CREDENTIAL_RECORD.targetName, addresses.targetName, true);
  view.setUint32(CREDENTIAL_RECORD.blobSize, addresses.blobSize, true);
  view.setBigUint64(CREDENTIAL_RECORD.blob, addresses.blob, true);
  view.setUint32(CREDENTIAL_RECORD.persist, CRED_PERSIST_LOCAL_MACHINE, true);
  view.setBigUint64(CREDENTIAL_RECORD.userName, addresses.userName, true);
  return record;
}

/**
 * Where a record read back keeps its secret and how many bytes it is, or null for a record that
 * is not a whole one or says it holds more than a secret can be.
 */
export function readCredentialRecord(
  record: Uint8Array,
): { readonly blob: bigint; readonly size: number } | null {
  if (record.byteLength !== CREDENTIAL_RECORD.size) return null;
  const view = new DataView(record.buffer, record.byteOffset, record.byteLength);
  const size = view.getUint32(CREDENTIAL_RECORD.blobSize, true);
  const blob = view.getBigUint64(CREDENTIAL_RECORD.blob, true);
  if (size > MAX_SECRET_LENGTH * 2 || (size > 0 && blob === 0n)) return null;
  return { blob, size };
}

/**
 * What the credential worker does with the computer's credential store: Windows Credential
 * Manager, the macOS Keychain or the Linux Secret Service (#1462). Each call throws an IOError with
 * the store's one fixed sentence when it refuses, and an ArgumentError, before the store is asked,
 * for a name or a secret that is not one. A store that is reached through a program (the Secret
 * Service) answers a promise.
 */
export interface CredentialCalls {
  /**
   * Keeps `secret` under `target`, replacing what was kept there.
   */
  readonly write: (target: string, secret: string) => void | Promise<void>;
  /**
   * The secret kept under `target`, or null when none is.
   */
  readonly read: (target: string) => string | null | Promise<string | null>;
  /**
   * Deletes what is kept under `target`; a name with nothing kept is not an error.
   */
  readonly remove: (target: string) => void | Promise<void>;
}

const ADVAPI32 = {
  CredWriteW: { parameters: ["buffer", "u32"], result: "i32" },
  CredReadW: { parameters: ["buffer", "u32", "u32", "buffer"], result: "i32" },
  CredDeleteW: { parameters: ["buffer", "u32", "u32"], result: "i32" },
  CredFree: { parameters: ["usize"], result: "void" },
} as const;

const KERNEL32 = {
  LocalAlloc: { parameters: ["u32", "usize"], result: "usize" },
  LocalFree: { parameters: ["usize"], result: "usize" },
  copyIn: { name: "RtlMoveMemory", parameters: ["usize", "buffer", "usize"], result: "void" },
  copyOut: { name: "RtlMoveMemory", parameters: ["buffer", "usize", "usize"], result: "void" },
  GetLastError: { parameters: [], result: "u32" },
} as const;

/**
 * The two libraries' calls.
 */
interface CredentialLibraries {
  readonly advapi32: Deno.DynamicLibrary<typeof ADVAPI32>["symbols"];
  readonly kernel32: Deno.DynamicLibrary<typeof KERNEL32>["symbols"];
}

/**
 * The libraries, loaded on first use; null off Windows or without the grant.
 */
let libraries: CredentialLibraries | null | undefined;

/**
 * Loads the libraries, or answers null when Credential Manager cannot be reached from here.
 */
function load(): CredentialLibraries | null {
  if (libraries !== undefined) return libraries;
  libraries = null;
  if (Deno.build.os !== "windows") return null;
  try {
    libraries = {
      advapi32: Deno.dlopen(CREDENTIAL_LIBRARIES.advapi32, ADVAPI32).symbols,
      kernel32: Deno.dlopen(CREDENTIAL_LIBRARIES.kernel32, KERNEL32).symbols,
    };
  } catch (error) {
    // A thread without the FFI grant cannot reach Credential Manager, and that is all it means
    // here; any other failure to load a system library is logged, and none is offered either way.
    if (!(error instanceof Deno.errors.NotCapable)) logError(UnexpectedError.from(error, "shell"));
    libraries = null;
  }
  return libraries;
}

/**
 * Credential Manager's calls, or null where this thread cannot reach it: not Windows, or no
 * FFI grant for its libraries.
 */
export function loadCredentialCalls(): CredentialCalls | null {
  const loaded = load();
  if (loaded === null) return null;
  return {
    write: (target, secret) =>
      writeCredential(loaded, checkedTarget(target), checkedSecret(secret)),
    read: (target) => readCredential(loaded, checkedTarget(target)),
    remove: (target) => removeCredential(loaded, checkedTarget(target)),
  };
}

/**
 * `target` when it is a name Notorious keeps secrets under; otherwise an ArgumentError, so no
 * other program's credential can be named.
 */
export function checkedTarget(target: string): string {
  if (!check(SECRET_TARGET, target).ok) {
    throw new ArgumentError({
      message: "that is not a name Notorious keeps a secret under",
      part: "shell",
      context: { argument: "target" },
    });
  }
  return target;
}

/**
 * `secret` when it can be kept; otherwise an ArgumentError that does not repeat it.
 */
export function checkedSecret(secret: string): string {
  if (!check(SECRET_TEXT, secret).ok) {
    throw new ArgumentError({
      message: `a secret is 1 to ${MAX_SECRET_LENGTH} well-formed characters`,
      part: "shell",
      context: { argument: "secret" },
    });
  }
  return secret;
}

/**
 * The failure of a call Windows refused, with its error number and nothing else.
 */
function refused(calls: CredentialLibraries, call: string): IOError {
  return new IOError({
    code: "shell.windows-failed",
    message: CREDENTIAL_FAILED,
    part: "shell",
    context: { call, error: calls.kernel32.GetLastError() },
  });
}

/**
 * Keeps the secret: the name, the account and the secret are copied into one block of fixed
 * memory, the record points into it, and the block is zeroed and freed whatever Windows answers.
 */
function writeCredential(calls: CredentialLibraries, target: string, secret: string): void {
  const name = new Uint8Array(wideString(target).buffer);
  const account = new Uint8Array(wideString(CREDENTIAL_ACCOUNT).buffer);
  const blob = secretBytes(secret);
  const total = name.byteLength + account.byteLength + blob.byteLength;
  const block = BigInt(calls.kernel32.LocalAlloc(LPTR, BigInt(total)));
  if (block === 0n) throw refused(calls, "LocalAlloc");
  try {
    const accountAt = block + BigInt(name.byteLength);
    const blobAt = accountAt + BigInt(account.byteLength);
    calls.kernel32.copyIn(block, name, BigInt(name.byteLength));
    calls.kernel32.copyIn(accountAt, account, BigInt(account.byteLength));
    calls.kernel32.copyIn(blobAt, blob, BigInt(blob.byteLength));
    const record = credentialRecord({
      targetName: block,
      userName: accountAt,
      blob: blobAt,
      blobSize: blob.byteLength,
    });
    if (calls.advapi32.CredWriteW(record, 0) === 0) throw refused(calls, "CredWriteW");
  } finally {
    // The secret leaves no copy behind in this thread's memory or in the block.
    calls.kernel32.copyIn(block, new Uint8Array(total), BigInt(total));
    calls.kernel32.LocalFree(block);
    blob.fill(0);
  }
}

/**
 * Reads the secret back: the record Windows answers is copied out, then the secret it points at,
 * and the record is freed with CredFree. A name with nothing kept answers null.
 */
function readCredential(calls: CredentialLibraries, target: string): string | null {
  // CredReadW writes the address of the record it made into these eight bytes.
  const answer = new BigUint64Array(1);
  const found = calls.advapi32.CredReadW(
    wideString(target),
    CRED_TYPE_GENERIC,
    0,
    new Uint8Array(answer.buffer),
  );
  if (found === 0) {
    const error = calls.kernel32.GetLastError();
    if (error === ERROR_NOT_FOUND) return null;
    throw new IOError({
      code: "shell.windows-failed",
      message: CREDENTIAL_FAILED,
      part: "shell",
      context: { call: "CredReadW", error },
    });
  }
  const address = answer[0] ?? 0n;
  if (address === 0n) throw refused(calls, "CredReadW");
  try {
    return copiedSecret(calls, address);
  } finally {
    calls.advapi32.CredFree(address);
  }
}

/**
 * The secret of the record at `address`. A record that does not read as a secret of ours (one
 * another program wrote under the name) is a failure, never a secret.
 */
function copiedSecret(calls: CredentialLibraries, address: bigint): string {
  const record = new Uint8Array(CREDENTIAL_RECORD.size);
  calls.kernel32.copyOut(record, address, BigInt(record.byteLength));
  const read = readCredentialRecord(record);
  const bytes = new Uint8Array(read?.size ?? 0);
  if (read !== null && read.size > 0) calls.kernel32.copyOut(bytes, read.blob, BigInt(read.size));
  const secret = read === null ? null : secretFromBytes(bytes);
  bytes.fill(0);
  if (secret === null) {
    throw new IOError({
      code: "shell.windows-failed",
      message: CREDENTIAL_FAILED,
      part: "shell",
      context: { call: "CredReadW", error: "unreadable" },
    });
  }
  return secret;
}

/**
 * Deletes what is kept under the name; nothing kept there is not an error.
 */
function removeCredential(calls: CredentialLibraries, target: string): void {
  if (calls.advapi32.CredDeleteW(wideString(target), CRED_TYPE_GENERIC, 0) !== 0) return;
  const error = calls.kernel32.GetLastError();
  if (error === ERROR_NOT_FOUND) return;
  throw new IOError({
    code: "shell.windows-failed",
    message: CREDENTIAL_FAILED,
    part: "shell",
    context: { call: "CredDeleteW", error },
  });
}
