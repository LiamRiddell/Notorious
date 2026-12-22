/**
 * Which credential store the worker reaches on each system, and what it is granted for it
 * (#1462, ADR-0352): Windows Credential Manager through two libraries, the macOS Keychain through
 * three, the Linux Secret Service through one program, and nothing on another system.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  CREDENTIAL_LIBRARIES,
  credentialAccess,
  credentialPlatform,
  credentialStoreKind,
  KEYCHAIN_LIBRARIES,
  loadPlatformCredentialCalls,
  SECRET_TOOL,
} from "../module.ts";

Deno.test("credential platform: each Deno target maps to its store, and others to none", () => {
  assertEquals(credentialPlatform("windows"), "windows");
  assertEquals(credentialPlatform("darwin"), "macos");
  assertEquals(credentialPlatform("linux"), "linux");
  for (const other of ["freebsd", "solaris", "", "Windows", "LINUX", ...PROTOTYPE_WORDS]) {
    assertEquals(credentialPlatform(other), null, other);
  }
});

Deno.test("credential platform: the worker is granted its store's libraries or program, and nothing else", () => {
  assertEquals(credentialAccess("windows"), {
    ffi: Object.values(CREDENTIAL_LIBRARIES),
    run: [],
  });
  assertEquals(credentialAccess("macos"), { ffi: Object.values(KEYCHAIN_LIBRARIES), run: [] });
  assertEquals(credentialAccess("linux"), { ffi: [], run: [SECRET_TOOL] });
  assertEquals(credentialAccess(null), { ffi: [], run: [] });
  // Libraries are named by full path, and the one program by name alone.
  for (
    const path of [...Object.values(CREDENTIAL_LIBRARIES), ...Object.values(KEYCHAIN_LIBRARIES)]
  ) {
    assert(/^([A-Z]:)?\//.test(path), path);
  }
  assert(!SECRET_TOOL.includes("/"));
});

Deno.test("credential platform: each store has its own kind", () => {
  assertEquals(credentialStoreKind("windows"), "credentialManager");
  assertEquals(credentialStoreKind("macos"), "keychain");
  assertEquals(credentialStoreKind("linux"), "secretService");
  assertEquals(credentialStoreKind(null), null);
});

Deno.test("credential platform: no store is loaded without its grant, on any system", () => {
  // The tests run without --allow-ffi. Only the Secret Service needs a different grant, to run
  // `secret-tool`, and the run's blanket --allow-run holds it, so on Linux it loads.
  const programGranted = Deno.build.os === "linux" &&
    Deno.permissions.querySync({ name: "run", command: SECRET_TOOL }).state === "granted";
  for (const platform of ["windows", "macos", "linux", null] as const) {
    const loaded = loadPlatformCredentialCalls(platform);
    assertEquals(loaded !== null, platform === "linux" && programGranted, String(platform));
  }
});
