/**
 * @module
 * Which library opens a link on each system and what the dialog worker is granted to open one
 * (ADR-0676): one answer for the host that starts the worker, the build that grants the app its
 * permissions and the worker that loads the library.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { NotSupportedError } from "@notorious/validation/errors";
import {
  DIALOG_LIBRARIES,
  GIO_LIBRARIES,
  linkLibraries,
  linkLibrariesGranted,
  linkPlatform,
  MAC_LINK_LIBRARIES,
  openLinkOnThisSystem,
} from "../module.ts";

Deno.test("link platform: each Deno build target names its system, and others name none", () => {
  assertEquals(linkPlatform("windows"), "windows");
  assertEquals(linkPlatform("darwin"), "macos");
  assertEquals(linkPlatform("linux"), "linux");
  for (const os of ["freebsd", "android", "", "__proto__", "Windows", "LINUX"]) {
    assertEquals(linkPlatform(os), null, os);
  }
});

Deno.test("link platform: the worker may load only its own system's libraries", () => {
  assertEquals(linkLibraries("windows"), Object.values(DIALOG_LIBRARIES));
  assertEquals(linkLibraries("macos"), Object.values(MAC_LINK_LIBRARIES));
  assertEquals(linkLibraries("linux"), GIO_LIBRARIES);
  assertEquals(linkLibraries(null), []);
  // None of them is a bare name or a folder, which a grant would read against the working folder.
  for (const platform of ["windows", "macos", "linux"] as const) {
    for (const path of linkLibraries(platform)) {
      assert(/^(?:[A-Za-z]:)?\//.test(path), path);
      assert(!path.endsWith("/"), path);
    }
  }
});

Deno.test("link platform: links are opened without the folder dialog, so macOS and Linux need no more", () => {
  // The folder dialog is Windows' four libraries; the other systems' lists share none of them.
  const dialog = new Set<string>(Object.values(DIALOG_LIBRARIES));
  for (const platform of ["macos", "linux"] as const) {
    assertEquals(linkLibraries(platform).some((path) => dialog.has(path)), false, platform);
  }
});

Deno.test("link platform: Windows and macOS need every library granted, Linux any one place", () => {
  const only = (paths: readonly string[]) => (path: string) => paths.includes(path);
  const windows = Object.values(DIALOG_LIBRARIES);
  assertEquals(linkLibrariesGranted("windows", only(windows)), true);
  assertEquals(linkLibrariesGranted("windows", only(windows.slice(1))), false);
  const mac = Object.values(MAC_LINK_LIBRARIES);
  assertEquals(linkLibrariesGranted("macos", only(mac)), true);
  assertEquals(linkLibrariesGranted("macos", only(mac.slice(0, 1))), false);
  assertEquals(linkLibrariesGranted("linux", only(GIO_LIBRARIES.slice(1, 2))), true);
  assertEquals(linkLibrariesGranted("linux", only([])), false);
  assertEquals(linkLibrariesGranted(null, () => true), false);
  assertEquals(linkLibrariesGranted("linux", only(["/usr/lib/libglib-2.0.so.0"])), false);
});

Deno.test("link platform: where nothing is granted, opening refuses by name", () => {
  // The tests run without --allow-ffi, so the real check says the same.
  assertEquals(linkLibrariesGranted(), false);
  for (const platform of ["macos", "linux", null] as const) {
    assertThrows(
      () => openLinkOnThisSystem("https://example.com/", platform),
      NotSupportedError,
      "can't be opened",
    );
  }
});
