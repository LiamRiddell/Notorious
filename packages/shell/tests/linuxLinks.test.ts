/**
 * @module
 * Opening a link on Linux (ADR-0676), against a fake GIO: the address is one NUL-ended argument of
 * one call, the launch context is left to GIO, and a `GError` it sets is freed on every path. The
 * last test runs on Linux where GIO is installed and loads the real library in a child process
 * that holds the grant for GIO's places and nothing else, under a throwaway home folder whose only
 * handler for web and email addresses is a stand-in script that writes its argument to a file; it
 * checks that the address arrived exactly, with nothing run by a shell.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { ArgumentError, UnexpectedError } from "@notorious/validation/errors";
import {
  GIO_LIBRARIES,
  LINK_REFUSED,
  type LinuxLinkSymbols,
  loadLinuxLinkCalls,
  openOnLinux,
} from "../module.ts";

/**
 * GIO as a fake: what each call was given, what it answers, and the `GError` it sets, if any.
 */
function fakeGio(
  answers: { readonly launched?: number; readonly error?: bigint; readonly throws?: boolean } = {},
) {
  const addresses: string[] = [];
  const freed: bigint[] = [];
  const symbols: LinuxLinkSymbols = {
    launch: (address, failure) => {
      addresses.push(new TextDecoder().decode(address));
      if (answers.error !== undefined) failure[0] = answers.error;
      if (answers.throws === true) throw new UnexpectedError({ message: "the call failed" });
      return answers.launched ?? 1;
    },
    freeError: (error) => freed.push(error),
  };
  return { symbols, addresses, freed };
}

Deno.test("linux links: an address is one NUL-ended argument, and nothing is freed when it opens", () => {
  for (const address of ["https://example.com/", "http://example.com/a?b=c", "mailto:a@b.co"]) {
    const gio = fakeGio();
    assertEquals(openOnLinux(gio.symbols, address), true);
    assertEquals(gio.addresses, [`${address}\0`]);
    assertEquals(gio.freed, []);
  }
});

Deno.test("linux links: characters a shell would read reach GIO as they are", () => {
  const gio = fakeGio();
  const address = "https://example.com/a?x=1&y=2;z=$(touch%20/tmp/pwned)%27q%22`id`";
  assertEquals(openOnLinux(gio.symbols, address), true);
  assertEquals(gio.addresses, [`${address}\0`]);
});

Deno.test("linux links: GIO answering FALSE with an error is not opened, and the error is freed", () => {
  const gio = fakeGio({ launched: 0, error: 0x5555_0000_1230n });
  assertEquals(openOnLinux(gio.symbols, "https://example.com/"), false);
  assertEquals(gio.freed, [0x5555_0000_1230n]);
});

Deno.test("linux links: GIO answering FALSE with no error is not opened and frees nothing", () => {
  const gio = fakeGio({ launched: 0 });
  assertEquals(openOnLinux(gio.symbols, "https://example.com/"), false);
  assertEquals(gio.freed, []);
});

Deno.test("linux links: an answer that disagrees with its own error is no success, and is freed", () => {
  const gio = fakeGio({ launched: 1, error: 0x77n });
  assertEquals(openOnLinux(gio.symbols, "https://example.com/"), false);
  assertEquals(gio.freed, [0x77n]);
});

Deno.test("linux links: a call that throws is passed on, and a set error is still freed", () => {
  const gio = fakeGio({ throws: true, error: 0x99n });
  assertThrows(() => openOnLinux(gio.symbols, "https://example.com/"), UnexpectedError);
  assertEquals(gio.freed, [0x99n]);
  const quiet = fakeGio({ throws: true });
  assertThrows(() => openOnLinux(quiet.symbols, "https://example.com/"), UnexpectedError);
  assertEquals(quiet.freed, []);
});

Deno.test("hostile: nothing but a web page or an email address reaches GIO", () => {
  // Each address must be refused before GIO is called, so the fake library records nothing.
  for (
    const address of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n1",
      "x-scheme-handler/https",
      "-f https://example.com/",
      "https://example.com",
      "https://example.com/\0",
      "https://\u0430pple.com/",
      "https://example.com/ with spaces",
      "/usr/bin/xdg-open",
      "",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const gio = fakeGio();
    const refused = assertThrows(
      () => openOnLinux(gio.symbols, address),
      ArgumentError,
      undefined,
      address,
    );
    assertEquals(refused.message, LINK_REFUSED);
    assertEquals(gio.addresses, [], "GIO was never called");
  }
});

Deno.test("linux links: the worker may load GIO by full path only, in each place it is kept", () => {
  assertEquals(GIO_LIBRARIES, [
    "/usr/lib/x86_64-linux-gnu/libgio-2.0.so.0",
    "/usr/lib64/libgio-2.0.so.0",
    "/usr/lib/libgio-2.0.so.0",
    "/lib/x86_64-linux-gnu/libgio-2.0.so.0",
  ]);
  assert(Object.isFrozen(GIO_LIBRARIES));
  for (const path of GIO_LIBRARIES) {
    assert(path.startsWith("/") && path.endsWith("/libgio-2.0.so.0"), path);
  }
});

Deno.test("linux links: nothing is loaded off Linux or without the grant", () => {
  // The tests run on another system, or without --allow-ffi.
  assertEquals(loadLinuxLinkCalls(), null);
});

/**
 * True on a Linux system with GIO in one of its places.
 */
function gioInstalled(): boolean {
  if (Deno.build.os !== "linux") return false;
  return GIO_LIBRARIES.some((path) => {
    try {
      return Deno.statSync(path).isFile;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false;
      throw error;
    }
  });
}

/**
 * The stand-in handler: writes its one argument and a newline to the file named by its own first
 * line of the desktop entry's `Exec`, never through a shell, and nothing else.
 */
const HANDLER = (received: string) => `#!/bin/sh\nprintf '%s\\n' "$1" >> '${received}'\n`;

/**
 * The desktop entry that makes the stand-in the handler of web and email addresses.
 */
const DESKTOP_ENTRY = (handler: string) =>
  `[Desktop Entry]\nType=Application\nName=Stand-in\nExec=${handler} %u\nNoDisplay=true\n` +
  "MimeType=x-scheme-handler/https;x-scheme-handler/http;x-scheme-handler/mailto;\n";

/**
 * The defaults that name the stand-in for each scheme.
 */
const MIME_APPS = "[Default Applications]\n" +
  ["https", "http", "mailto"].map((scheme) =>
    `x-scheme-handler/${scheme}=notorious-stand-in.desktop\n`
  ).join("");

/**
 * Waits until `file` holds `count` lines or about ten seconds pass, and answers its lines.
 */
async function linesOf(file: string, count: number): Promise<string[]> {
  for (let tries = 0; tries < 100; tries++) {
    try {
      const lines = (await Deno.readTextFile(file)).split("\n").filter((line) => line !== "");
      if (lines.length >= count) return lines;
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return [];
}

Deno.test({
  name: "linux links: the real GIO hands each address, whole, to the stand-in handler",
  ignore: !gioInstalled(),
  fn: async () => {
    const home = await Deno.makeTempDir({ prefix: "notorious-links-" });
    try {
      const applications = join(home, "share", "applications");
      const config = join(home, "config");
      const received = join(home, "received.txt");
      const handler = join(home, "handler.sh");
      await Deno.mkdir(applications, { recursive: true });
      await Deno.mkdir(config, { recursive: true });
      await Deno.writeTextFile(handler, HANDLER(received), { mode: 0o755 });
      await Deno.writeTextFile(
        join(applications, "notorious-stand-in.desktop"),
        DESKTOP_ENTRY(handler),
      );
      await Deno.writeTextFile(join(config, "mimeapps.list"), MIME_APPS);
      const addresses = [
        "https://example.com/",
        "mailto:sam@example.com?subject=Hello%20there",
        "https://example.com/a?x=1&y=2;z=$(touch%20" + join(home, "pwned") + ")%27q%22`id`|cat%3Ex",
        "http://example.com/%22quoted%22%20and%20spaced?a=%20b&c=d",
      ];
      const output = await new Deno.Command(Deno.execPath(), {
        args: [
          "run",
          "--node-modules-dir=manual",
          `--allow-ffi=${GIO_LIBRARIES.join(",")}`,
          "--allow-read",
          new URL("./fixtures/linuxLinkChild.ts", import.meta.url).href,
          ...addresses,
        ],
        // Only the stand-in is a handler; no system folder is searched for another.
        env: standInEnvironment(home, config),
        stdout: "piped",
        stderr: "piped",
      }).output();
      const said = new TextDecoder().decode(output.stderr).slice(0, 500);
      const report = JSON.parse(new TextDecoder().decode(output.stdout).trim());
      assertEquals(report, { loaded: true, results: [true, true, true, true] }, said);
      // The handlers run side by side, so they may write in any order: the same lines are enough.
      assertEquals((await linesOf(received, addresses.length)).sort(), [...addresses].sort());
      // The address was an argument of the handler, never a command: nothing was made by it.
      for (const name of ["pwned", "x"]) {
        assertEquals(await exists(join(home, name)), false, name);
      }
    } finally {
      await removeWithRetry(home);
    }
  },
});

/**
 * The folder Deno keeps its cache in, which the child would otherwise look for under its
 * throwaway home folder.
 */
function denoDirectory(): string {
  const given = Deno.env.get("DENO_DIR");
  if (given !== undefined) return given;
  const cache = Deno.env.get("XDG_CACHE_HOME") ?? join(Deno.env.get("HOME") ?? "/", ".cache");
  return join(cache, "deno");
}

/**
 * The environment of a child that must find only the stand-in handler: the throwaway home holds
 * every folder GIO searches, and the others point at a folder that does not exist. The names are
 * the ones the XDG base directory specification and Deno give, so they are written as text.
 */
function standInEnvironment(home: string, config: string): Record<string, string> {
  const nowhere = join(home, "nowhere");
  return Object.fromEntries([
    ["DENO_DIR", denoDirectory()],
    ["HOME", home],
    ["XDG_DATA_HOME", join(home, "share")],
    ["XDG_DATA_DIRS", nowhere],
    ["XDG_CONFIG_HOME", config],
    ["XDG_CONFIG_DIRS", nowhere],
    ["XDG_CACHE_HOME", join(home, "cache")],
  ]);
}

/**
 * Whether `path` exists.
 */
async function exists(path: string): Promise<boolean> {
  try {
    await Deno.lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}
