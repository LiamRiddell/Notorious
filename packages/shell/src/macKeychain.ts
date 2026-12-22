/**
 * @module
 * The macOS Keychain (#1462, ADR-0352): one secret kept, read back and deleted under a name of
 * Notorious's own (`Notorious/<kind>/<id>`, `@notorious/protocol`'s `secretTarget`) as a generic
 * password, through `SecKeychainAddGenericPassword`, `SecKeychainFindGenericPassword`,
 * `SecKeychainItemModifyAttributesAndData` and `SecKeychainItemDelete` of Security.framework,
 * called from the credential worker only. The name is the item's service and the account is
 * always `Notorious`. macOS keeps the secret encrypted for the person's login keychain.
 *
 * As on Windows, the worker holds addresses as plain numbers, since Deno refuses a raw pointer
 * call to a thread whose FFI grant names libraries (ADR-0034): the secret read back is copied out
 * of the framework's memory with `memcpy` of the system library, and the framework's copy is
 * freed with `SecKeychainItemFreeContent`. The buffers that held a secret are zeroed after use.
 * The calls are the ones the keychain's own `security` tool uses; the longer-named replacements
 * need Core Foundation dictionaries, which a worker that holds numbers cannot build safely.
 *
 * The logic is written over `KeychainSymbols`, the seven calls it needs, so it is tested against
 * a keychain made of a map; `loadKeychainCalls` binds the real libraries. Every failure is one
 * fixed sentence with the status number beside it, never the system's own message and never the
 * name's id or the secret.
 *
 * ```mermaid
 * flowchart LR
 *   WRITE["write: name, secret"] -->|"AddGenericPassword"| STORE[("Keychain")]
 *   WRITE -->|"already kept: Find, ModifyAttributesAndData"| STORE
 *   READ["read: name"] -->|"FindGenericPassword"| STORE
 *   STORE -->|"address and length"| COPY["memcpy out, FreeContent"]
 *   REMOVE["remove: name"] -->|"Find, ItemDelete, CFRelease"| STORE
 * ```
 */
import { IOError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { MAX_SECRET_LENGTH } from "@notorious/protocol";
import { checkedSecret, checkedTarget, type CredentialCalls } from "./win32Credentials.ts";

/**
 * The libraries the credential worker may load on macOS, by full path: the framework that holds
 * the keychain, Core Foundation (to release an item), and the system library's memory copy.
 */
export const KEYCHAIN_LIBRARIES = Object.freeze(
  {
    security: "/System/Library/Frameworks/Security.framework/Security",
    coreFoundation: "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation",
    system: "/usr/lib/libSystem.B.dylib",
  } as const,
);

/**
 * What every failure of the Keychain says. It names no item and no secret.
 */
export const KEYCHAIN_FAILED = "The macOS Keychain could not keep the secret.";

/**
 * The account every item is kept under, which Keychain Access shows beside its name.
 */
export const KEYCHAIN_ACCOUNT = "Notorious";

/**
 * The status of a call that worked.
 */
export const STATUS_SUCCESS = 0;

/**
 * The status of a call that found no item under the name.
 */
export const STATUS_ITEM_NOT_FOUND = -25300;

/**
 * The status of an add under a name that is kept already.
 */
export const STATUS_DUPLICATE_ITEM = -25299;

/**
 * The most bytes read back as a secret: a secret of ours is at most MAX_SECRET_LENGTH characters
 * of at most four bytes each. An item another program put under the name that is larger is a
 * failure, never copied.
 */
export const MAX_KEPT_SECRET_BYTES = MAX_SECRET_LENGTH * 4;

/**
 * The calls the logic needs, each answering the system's status number (0 for success). Addresses
 * are numbers; a buffer a call fills is the bytes it fills; a null buffer is a null pointer.
 */
export interface KeychainSymbols {
  /**
   * Adds a generic password to the default keychain; answers the duplicate status when kept.
   */
  readonly add: (
    service: Uint8Array,
    account: Uint8Array,
    password: Uint8Array,
  ) => number;
  /**
   * Finds the generic password: fills `length` (4 bytes) and `data` (8 bytes, an address) when
   * given, and `item` (8 bytes, an address) when given. The address in `data` is the framework's
   * and is freed with `freeContent`; the one in `item` is released with `release`.
   */
  readonly find: (
    service: Uint8Array,
    account: Uint8Array,
    length: Uint8Array | null,
    data: Uint8Array | null,
    item: Uint8Array | null,
  ) => number;
  /**
   * Replaces the password of the item at `item`.
   */
  readonly modify: (item: bigint, password: Uint8Array) => number;
  /**
   * Deletes the item at `item`.
   */
  readonly remove: (item: bigint) => number;
  /**
   * Frees the password memory the framework made at `data`.
   */
  readonly freeContent: (data: bigint) => number;
  /**
   * Releases the item reference at `item`.
   */
  readonly release: (item: bigint) => void;
  /**
   * Copies `length` bytes from the address `source` into `destination`.
   */
  readonly copyOut: (destination: Uint8Array, source: bigint, length: bigint) => void;
}

/**
 * The failure of a call the Keychain refused, with its status and nothing else.
 */
function refused(call: string, status: number): IOError {
  return new IOError({
    code: "shell.keychain-failed",
    message: KEYCHAIN_FAILED,
    part: "shell",
    context: { call, status },
  });
}

/**
 * The text as the Keychain keeps it: UTF-8, which every well-formed string comes back as.
 */
export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * The secret kept as `bytes`, or null when they are not one: none, more than MAX_KEPT_SECRET_BYTES,
 * more than MAX_SECRET_LENGTH characters, or not well-formed UTF-8, as another program's item
 * under the same name could be.
 */
export function secretFromUtf8(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_KEPT_SECRET_BYTES) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    // Bytes that are not UTF-8 are not a secret of ours; any other failure goes on.
    if (!(error instanceof TypeError)) throw error;
    return null;
  }
  return text.length > MAX_SECRET_LENGTH || !text.isWellFormed() ? null : text;
}

/**
 * The address a call wrote into an eight byte buffer.
 */
function addressIn(buffer: Uint8Array): bigint {
  return new BigUint64Array(buffer.buffer, buffer.byteOffset, 1)[0] ?? 0n;
}

/**
 * Keeps the secret; a secret already kept under the name is replaced.
 */
function writeSecret(
  calls: KeychainSymbols,
  service: Uint8Array,
  account: Uint8Array,
  password: Uint8Array,
): void {
  const added = calls.add(service, account, password);
  if (added === STATUS_SUCCESS) return;
  if (added !== STATUS_DUPLICATE_ITEM) throw refused("SecKeychainAddGenericPassword", added);
  // Kept already: the item is found, its password replaced, and the reference released.
  const item = new Uint8Array(8);
  const found = calls.find(service, account, null, null, item);
  if (found !== STATUS_SUCCESS) throw refused("SecKeychainFindGenericPassword", found);
  const reference = addressIn(item);
  try {
    const changed = calls.modify(reference, password);
    if (changed !== STATUS_SUCCESS) {
      throw refused("SecKeychainItemModifyAttributesAndData", changed);
    }
  } finally {
    calls.release(reference);
  }
}

/**
 * The secret kept under the name, copied out of the framework's memory and then freed; null for a
 * name with nothing kept.
 */
function readSecret(
  calls: KeychainSymbols,
  service: Uint8Array,
  account: Uint8Array,
): string | null {
  const length = new Uint32Array(1);
  const data = new Uint8Array(8);
  const found = calls.find(service, account, new Uint8Array(length.buffer), data, null);
  if (found === STATUS_ITEM_NOT_FOUND) return null;
  if (found !== STATUS_SUCCESS) throw refused("SecKeychainFindGenericPassword", found);
  const address = addressIn(data);
  const size = length[0] ?? 0;
  const bytes = new Uint8Array(size > MAX_KEPT_SECRET_BYTES ? 0 : size);
  try {
    if (address !== 0n && bytes.byteLength > 0) {
      calls.copyOut(bytes, address, BigInt(bytes.byteLength));
    }
    const secret = secretFromUtf8(bytes);
    if (secret === null) throw refused("SecKeychainFindGenericPassword", STATUS_SUCCESS);
    return secret;
  } finally {
    bytes.fill(0);
    if (address !== 0n) calls.freeContent(address);
  }
}

/**
 * Deletes what is kept under the name; nothing kept there is not an error.
 */
function removeSecret(calls: KeychainSymbols, service: Uint8Array, account: Uint8Array): void {
  const item = new Uint8Array(8);
  const found = calls.find(service, account, null, null, item);
  if (found === STATUS_ITEM_NOT_FOUND) return;
  if (found !== STATUS_SUCCESS) throw refused("SecKeychainFindGenericPassword", found);
  const reference = addressIn(item);
  try {
    const deleted = calls.remove(reference);
    if (deleted !== STATUS_SUCCESS && deleted !== STATUS_ITEM_NOT_FOUND) {
      throw refused("SecKeychainItemDelete", deleted);
    }
  } finally {
    calls.release(reference);
  }
}

/**
 * The credential worker's calls over `symbols`: each name and secret is checked before the
 * Keychain is asked, and a secret's bytes are zeroed after.
 */
export function keychainCalls(symbols: KeychainSymbols): CredentialCalls {
  const account = utf8Bytes(KEYCHAIN_ACCOUNT);
  return {
    write: (target, secret) => {
      const service = utf8Bytes(checkedTarget(target));
      const password = utf8Bytes(checkedSecret(secret));
      try {
        writeSecret(symbols, service, account, password);
      } finally {
        password.fill(0);
      }
    },
    read: (target) => readSecret(symbols, utf8Bytes(checkedTarget(target)), account),
    remove: (target) => removeSecret(symbols, utf8Bytes(checkedTarget(target)), account),
  };
}

const SECURITY = {
  SecKeychainAddGenericPassword: {
    parameters: ["usize", "u32", "buffer", "u32", "buffer", "u32", "buffer", "usize"],
    result: "i32",
  },
  SecKeychainFindGenericPassword: {
    parameters: ["usize", "u32", "buffer", "u32", "buffer", "buffer", "buffer", "buffer"],
    result: "i32",
  },
  SecKeychainItemModifyAttributesAndData: {
    parameters: ["usize", "usize", "u32", "buffer"],
    result: "i32",
  },
  SecKeychainItemDelete: { parameters: ["usize"], result: "i32" },
  SecKeychainItemFreeContent: { parameters: ["usize", "usize"], result: "i32" },
} as const;

const CORE_FOUNDATION = {
  CFRelease: { parameters: ["usize"], result: "void" },
} as const;

const SYSTEM = {
  copyOut: { name: "memcpy", parameters: ["buffer", "usize", "usize"], result: "void" },
} as const;

/**
 * The real calls, bound once; null off macOS and without the grant.
 */
let bound: KeychainSymbols | null | undefined;

/**
 * Binds the three libraries, or answers null where the Keychain cannot be reached from here.
 */
function bind(): KeychainSymbols | null {
  if (bound !== undefined) return bound;
  bound = null;
  if (Deno.build.os !== "darwin") return null;
  try {
    const security = Deno.dlopen(KEYCHAIN_LIBRARIES.security, SECURITY).symbols;
    const foundation = Deno.dlopen(KEYCHAIN_LIBRARIES.coreFoundation, CORE_FOUNDATION).symbols;
    const system = Deno.dlopen(KEYCHAIN_LIBRARIES.system, SYSTEM).symbols;
    bound = {
      add: (service, account, password) =>
        security.SecKeychainAddGenericPassword(
          0n,
          service.byteLength,
          service,
          account.byteLength,
          account,
          password.byteLength,
          password,
          0n,
        ),
      find: (service, account, length, data, item) =>
        security.SecKeychainFindGenericPassword(
          0n,
          service.byteLength,
          service,
          account.byteLength,
          account,
          length,
          data,
          item,
        ),
      modify: (item, password) =>
        security.SecKeychainItemModifyAttributesAndData(item, 0n, password.byteLength, password),
      remove: (item) => security.SecKeychainItemDelete(item),
      freeContent: (data) => security.SecKeychainItemFreeContent(0n, data),
      release: (item) => foundation.CFRelease(item),
      copyOut: (destination, source, length) => system.copyOut(destination, source, length),
    };
  } catch (error) {
    // A thread without the FFI grant cannot reach the Keychain, and that is all it means here;
    // any other failure to load a system library is logged, and none is offered either way.
    if (!(error instanceof Deno.errors.NotCapable)) logError(UnexpectedError.from(error, "shell"));
    bound = null;
  }
  return bound;
}

/**
 * The Keychain's calls, or null where this thread cannot reach it: not macOS, or no FFI grant for
 * its libraries.
 */
export function loadKeychainCalls(): CredentialCalls | null {
  const symbols = bind();
  return symbols === null ? null : keychainCalls(symbols);
}
