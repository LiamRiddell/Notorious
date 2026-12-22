/**
 * @module
 * Opening a link on macOS (ADR-0676), against fake frameworks: the address becomes one URL, Launch
 * Services is asked once, and the URL is released on every path. The test that loads the real
 * frameworks runs on macOS only and opens nothing: it checks that they load and every symbol the
 * adapter binds resolves, in a child process that holds exactly the two frameworks. Opening a link
 * on a Mac has not been run by the people who wrote this (no Mac was at hand); that is said in
 * ADR-0676.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ArgumentError, UnexpectedError } from "@notorious/validation/errors";
import {
  CF_STRING_ENCODING_UTF8,
  KEYCHAIN_LIBRARIES,
  LINK_REFUSED,
  loadMacLinkCalls,
  LS_NO_ERROR,
  MAC_LINK_LIBRARIES,
  type MacLinkSymbols,
  openOnMac,
} from "../module.ts";

/**
 * The frameworks as a fake: what each call was given, and what each answers.
 */
function fakeFrameworks(
  answers: { readonly url?: bigint; readonly status?: number; readonly throws?: boolean } = {},
) {
  const created: string[] = [];
  const opened: bigint[] = [];
  const released: bigint[] = [];
  const url = answers.url ?? 0x7f00_0000_1000n;
  const symbols: MacLinkSymbols = {
    createUrl: (bytes) => {
      created.push(new TextDecoder().decode(bytes));
      return url;
    },
    open: (made) => {
      opened.push(made);
      if (answers.throws === true) throw new UnexpectedError({ message: "the call failed" });
      return answers.status ?? LS_NO_ERROR;
    },
    release: (made) => released.push(made),
  };
  return { symbols, created, opened, released, url };
}

Deno.test("mac links: an address is made a URL, opened once and the URL released", () => {
  for (const address of ["https://example.com/", "http://example.com/a?b=c", "mailto:a@b.co"]) {
    const frameworks = fakeFrameworks();
    assertEquals(openOnMac(frameworks.symbols, address), true);
    assertEquals(frameworks.created, [address], "the bytes, with no NUL");
    assertEquals(frameworks.opened, [frameworks.url]);
    assertEquals(frameworks.released, [frameworks.url]);
  }
});

Deno.test("mac links: characters a shell would read reach Core Foundation as they are", () => {
  const frameworks = fakeFrameworks();
  const address = "https://example.com/a?x=1&y=2;z=$(touch%20/tmp/pwned)%27q%22`id`";
  assertEquals(openOnMac(frameworks.symbols, address), true);
  assertEquals(frameworks.created, [address]);
});

Deno.test("mac links: Core Foundation making no URL is not opened, and nothing is released", () => {
  const frameworks = fakeFrameworks({ url: 0n });
  assertEquals(openOnMac(frameworks.symbols, "https://example.com/"), false);
  assertEquals(frameworks.opened, []);
  assertEquals(frameworks.released, []);
});

Deno.test("mac links: a status from Launch Services is not opened, and the URL is released", () => {
  // kLSApplicationNotFoundErr, kLSUnknownErr and a positive number nobody documents.
  for (const status of [-10814, -10810, 1]) {
    const frameworks = fakeFrameworks({ status });
    assertEquals(openOnMac(frameworks.symbols, "https://example.com/"), false, String(status));
    assertEquals(frameworks.released, [frameworks.url], "released once");
  }
});

Deno.test("mac links: a call that throws is passed on, and the URL is still released", () => {
  const frameworks = fakeFrameworks({ throws: true });
  assertThrows(() => openOnMac(frameworks.symbols, "https://example.com/"), UnexpectedError);
  assertEquals(frameworks.released, [frameworks.url]);
});

Deno.test("hostile: nothing but a web page or an email address reaches Core Foundation", () => {
  // Each address must be refused before Core Foundation is called, so the fake records nothing.
  for (
    const address of [
      "javascript:alert(1)",
      "file:///Applications/Calculator.app",
      "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n1",
      "x-apple.systempreferences:com.apple.preference.security",
      "https://example.com",
      "https://example.com/\0",
      "https://\u0430pple.com/",
      "https://example.com/ with spaces",
      "",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const frameworks = fakeFrameworks();
    const refused = assertThrows(
      () => openOnMac(frameworks.symbols, address),
      ArgumentError,
      undefined,
      address,
    );
    assertEquals(refused.message, LINK_REFUSED);
    assertEquals(frameworks.created, [], "no URL was made");
    assertEquals(frameworks.opened, []);
  }
});

Deno.test("mac links: the worker may load Core Foundation and Core Services alone, by full path", () => {
  assertEquals(MAC_LINK_LIBRARIES, {
    coreFoundation: "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation",
    coreServices: "/System/Library/Frameworks/CoreServices.framework/CoreServices",
  });
  assert(Object.isFrozen(MAC_LINK_LIBRARIES));
  assertEquals(MAC_LINK_LIBRARIES.coreFoundation, KEYCHAIN_LIBRARIES.coreFoundation);
  assertEquals(CF_STRING_ENCODING_UTF8, 0x08000100, "kCFStringEncodingUTF8");
});

Deno.test("mac links: nothing is loaded off macOS or without the grant", () => {
  // The tests run on another system, or without --allow-ffi.
  assertEquals(loadMacLinkCalls(), null);
});

/**
 * A child process's script: loads the two frameworks and binds every symbol the adapter binds,
 * and prints `resolved`. It calls none of them, so nothing is opened and nothing is made.
 */
const RESOLVE_SCRIPT = `
const foundation = Deno.dlopen(${JSON.stringify(MAC_LINK_LIBRARIES.coreFoundation)}, {
  CFURLCreateWithBytes: { parameters: ["usize", "buffer", "isize", "u32", "usize"], result: "usize" },
  CFRelease: { parameters: ["usize"], result: "void" },
});
const services = Deno.dlopen(${JSON.stringify(MAC_LINK_LIBRARIES.coreServices)}, {
  LSOpenCFURLRef: { parameters: ["usize", "usize"], result: "i32" },
});
for (const symbol of [foundation.symbols.CFURLCreateWithBytes, foundation.symbols.CFRelease, services.symbols.LSOpenCFURLRef]) {
  if (typeof symbol !== "function") throw new Error("a symbol did not resolve");
}
console.log("resolved");
`;

Deno.test({
  name: "mac links: on macOS the two frameworks load and every symbol resolves, opening nothing",
  ignore: Deno.build.os !== "darwin",
  fn: async () => {
    const child = new Deno.Command(Deno.execPath(), {
      args: [
        "eval",
        `--allow-ffi=${Object.values(MAC_LINK_LIBRARIES).join(",")}`,
        RESOLVE_SCRIPT,
      ],
      stdout: "piped",
      stderr: "piped",
    });
    const output = await child.output();
    const said = new TextDecoder().decode(output.stderr).slice(0, 500);
    assertEquals(new TextDecoder().decode(output.stdout).trim(), "resolved", said);
    assertEquals(output.code, 0, said);
  },
});
