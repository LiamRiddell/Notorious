/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The credential worker (#1439, ADR-0207 addendum): started for one request and fenced to the
 * libraries (or the one program) of the computer's credential store with no folder access, it
 * keeps, reads or deletes one secret in Windows Credential Manager (win32Credentials.ts), the
 * macOS Keychain (macKeychain.ts) or the Linux Secret Service (secretService.ts; #1462) and
 * answers the core's pings. The core worker loads no library; the shell host starts this worker
 * when the core asks for a secret.
 */
import { serveWorker } from "@notorious/protocol";
import { handleCredentialMessage } from "./credentialMessages.ts";
import { loadPlatformCredentialCalls } from "./credentialPlatform.ts";

serveWorker(
  "credential",
  self,
  (data) =>
    handleCredentialMessage(
      data,
      (reply) => self.postMessage(reply),
      loadPlatformCredentialCalls(),
    ),
);
