/**
 * @module
 * Which of the computer's credential stores the credential worker reaches, and what it may do to
 * reach it (#1462, ADR-0352): Windows Credential Manager through two libraries, the macOS Keychain
 * through three, and the Linux Secret Service through one program, `secret-tool`. Each is the same
 * three calls behind `CredentialCalls`; this is the one place that says which belongs to which
 * system and what the worker is granted for it, so the host that starts the worker, the build that
 * grants the app its permissions and the worker that loads the store all read the same answer.
 *
 * ```mermaid
 * flowchart LR
 *   OS["Deno.build.os"] -->|"windows"| WIN["advapi32 + kernel32, ffi"]
 *   OS -->|"darwin"| MAC["Security + Core Foundation + libSystem, ffi"]
 *   OS -->|"linux"| LIN["secret-tool, run"]
 *   WIN & MAC & LIN --> CALLS["CredentialCalls: write, read, remove"]
 * ```
 */
import type { KeyStoreKind } from "@notorious/protocol";
import { KEYCHAIN_LIBRARIES, loadKeychainCalls } from "./macKeychain.ts";
import { loadSecretServiceCalls, SECRET_TOOL } from "./secretService.ts";
import {
  CREDENTIAL_LIBRARIES,
  type CredentialCalls,
  loadCredentialCalls,
} from "./win32Credentials.ts";

/**
 * A system that has a credential store the worker can reach.
 */
export type CredentialPlatform = "windows" | "macos" | "linux";

/**
 * What the credential worker may load or run on a platform, and nothing else.
 */
export interface CredentialAccess {
  /**
   * System libraries it may load through FFI, by full path.
   */
  readonly ffi: readonly string[];
  /**
   * Programs it may run, by name.
   */
  readonly run: readonly string[];
}

/**
 * The platform of a Deno build target, or null for a system with no credential store of ours.
 */
export function credentialPlatform(os: string = Deno.build.os): CredentialPlatform | null {
  if (os === "windows") return "windows";
  if (os === "darwin") return "macos";
  if (os === "linux") return "linux";
  return null;
}

/**
 * What the credential worker is granted on `platform`.
 */
export function credentialAccess(platform: CredentialPlatform | null): CredentialAccess {
  if (platform === "windows") return { ffi: Object.values(CREDENTIAL_LIBRARIES), run: [] };
  if (platform === "macos") return { ffi: Object.values(KEYCHAIN_LIBRARIES), run: [] };
  if (platform === "linux") return { ffi: [], run: [SECRET_TOOL] };
  return { ffi: [], run: [] };
}

/**
 * What holds the keys on `platform`, as the key store names it.
 */
export function credentialStoreKind(platform: CredentialPlatform | null): KeyStoreKind | null {
  if (platform === "windows") return "credentialManager";
  if (platform === "macos") return "keychain";
  if (platform === "linux") return "secretService";
  return null;
}

/**
 * The credential store's calls on this system, or null where this thread cannot reach one: no
 * store of ours here, or not granted what it takes.
 */
export function loadPlatformCredentialCalls(
  platform: CredentialPlatform | null = credentialPlatform(),
): CredentialCalls | null {
  if (platform === "windows") return loadCredentialCalls();
  if (platform === "macos") return loadKeychainCalls();
  if (platform === "linux") return loadSecretServiceCalls();
  return null;
}
