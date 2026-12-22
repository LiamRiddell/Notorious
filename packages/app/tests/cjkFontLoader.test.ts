/**
 * @module
 * Tests for bringing the CJK faces in as text needs them (#125, ADR-0261): the right slices are
 * asked for once, everything handed over is checked against the chain that starts at the page's
 * head, and a refusal or failure leaves the system's face drawing the text without stopping
 * anything else.
 */
import { assert, assertEquals, assertFalse, assertInstanceOf, assertRejects } from "@std/assert";
import { IOError, NotSupportedError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FONT_MANIFEST_REQUEST } from "@notorious/protocol";
import { bytesToBase64 } from "../src/base64.ts";
import { CjkFontLoader, type CjkFontPort, RETRY_AFTER_MS } from "../src/cjkFontLoader.ts";
import { expectedFontsHash, installCjkFonts, pageFontPort } from "../src/cjkFontPort.ts";
import { sha256, sha256Base64Of } from "../src/sha256.ts";

const encoder = new TextEncoder();

/**
 * The bytes of a fake slice.
 */
function bytesOf(seed: number, length = 40): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (seed + index * 7) & 255);
}

/**
 * A fake core and page: a manifest of three slices, the bytes behind them, and a record of what
 * the loader asked and registered. `tamper` changes what the core answers.
 */
async function setup(
  tamper: {
    manifest?: (text: string) => unknown;
    slice?: (id: string, base64: string) => unknown;
    hash?: string | undefined;
    reject?: ReadonlySet<string>;
    addFace?: (family: string, range: string) => Promise<void>;
  } = {},
) {
  // Three slices: two of Simplified, one of Japanese that also holds the same Han range.
  const files = new Map<string, Uint8Array>([
    ["sc-001", bytesOf(1)],
    ["sc-002", bytesOf(2)],
    ["jp-001", bytesOf(3)],
  ]);
  const ranges: Record<string, string> = {
    "sc-001": "U+4e00-4e0f",
    "sc-002": "U+4e10-4e1f,U+3000",
    "jp-001": "U+3040-30ff,U+4e00-4e0f",
  };
  const slices = (script: string) =>
    Promise.all(
      [...files].filter(([id]) => id.startsWith(`${script}-`)).map(async ([id, bytes]) => ({
        id,
        range: ranges[id],
        bytes: bytes.length,
        sha256: await sha256Base64Of(bytes, globalThis),
      })),
    );
  const manifest = JSON.stringify({
    version: 1,
    scripts: [{ id: "sc", slices: await slices("sc") }, { id: "jp", slices: await slices("jp") }],
  });
  const asked: string[] = [];
  const added: { family: string; range: string; length: number }[] = [];
  let changed = 0;
  let clock = 1_000;
  let language: unknown = "en-US";
  const port: CjkFontPort = {
    request: (what) => {
      asked.push(what);
      if (tamper.reject?.has(what)) {
        return Promise.reject(new IOError({ message: "the core refused" }));
      }
      if (what === FONT_MANIFEST_REQUEST) {
        return Promise.resolve(
          tamper.manifest === undefined ? manifest : tamper.manifest(manifest),
        );
      }
      const bytes = files.get(what);
      if (bytes === undefined) return Promise.reject(new IOError({ message: "not a font" }));
      const base64 = bytesToBase64(bytes);
      return Promise.resolve(tamper.slice === undefined ? base64 : tamper.slice(what, base64));
    },
    expectedManifestHash: () => undefined,
    sha256: (bytes) => sha256Base64Of(bytes, globalThis),
    addFace: (family, bytes, range) => {
      const refusal = tamper.addFace?.(family, range);
      if (refusal !== undefined) {
        return refusal.then(() => {
          added.push({ family, range, length: bytes.length });
        });
      }
      added.push({ family, range, length: bytes.length });
      return Promise.resolve();
    },
    language: () => language,
    changed: () => changed++,
    now: () => clock,
  };
  const hash = await sha256Base64Of(encoder.encode(manifest), globalThis);
  port.expectedManifestHash = () => ("hash" in tamper ? tamper.hash : hash);
  const loader = new CjkFontLoader(port);
  return {
    loader,
    asked,
    added,
    changed: () => changed,
    manifest,
    hash,
    wait: (ms: number) => {
      clock += ms;
    },
    speak: (tag: unknown) => {
      language = tag;
    },
  };
}

Deno.test("cjk loader: text with CJK characters asks for the slices holding them, once, and the fonts change once", async () => {
  const run = await setup();
  run.loader.want("Hello 一二 and 丁");
  await run.loader.idle();
  assertEquals(run.asked, [FONT_MANIFEST_REQUEST, "sc-001"]);
  assertEquals(run.added, [{ family: "Noto Sans SC", range: "U+4e00-4e0f", length: 40 }]);
  assertEquals(run.changed(), 1);
  assertEquals([...run.loader.loaded()], ["sc-001"]);
  // The same characters again cost nothing.
  run.loader.want("一二三");
  await run.loader.idle();
  assertEquals(run.asked.length, 2);
  assertEquals(run.changed(), 1);
});

Deno.test("cjk loader: a burst of wants is one batch, and text that is not CJK asks for nothing", async () => {
  const run = await setup();
  for (const text of ["", "plain Latin", "Привет мир", "ÉÀ", "\u{1F600}", ...PROTOTYPE_WORDS]) {
    run.loader.want(text);
  }
  await run.loader.idle();
  // Cyrillic and the emoji may need a canvas slice, so the manifest is read; no CJK slice is.
  assertEquals(run.asked.filter((what) => what !== FONT_MANIFEST_REQUEST), [], "no slice");
  run.loader.want("一");
  run.loader.want("丐");
  run.loader.want("、");
  await run.loader.idle();
  assertEquals(run.asked, [FONT_MANIFEST_REQUEST, "sc-001", "sc-002"]);
  assertEquals(run.changed(), 1, "one redraw for the batch");
});

Deno.test("cjk loader: kana choose Japanese, and the person's language chooses for Han", async () => {
  const run = await setup();
  run.loader.want("こんにちは");
  await run.loader.idle();
  assertEquals(run.added.map((face) => face.family), ["Noto Sans JP"]);
  const japanese = await setup();
  japanese.speak("ja-JP");
  japanese.loader.want("一");
  await japanese.loader.idle();
  assertEquals(japanese.added.map((face) => face.family), ["Noto Sans JP"]);
  const unknown = await setup();
  for (const tag of [undefined, null, 4, {}, "", ...PROTOTYPE_WORDS]) {
    unknown.speak(tag);
    unknown.loader.want("一");
    await unknown.loader.idle();
  }
  assertEquals(unknown.added.map((face) => face.family), ["Noto Sans SC"], "Simplified, once");
});

Deno.test("cjk loader: a manifest that does not hash to what the head names is refused and nothing is asked for", async () => {
  const wrong = await setup({ hash: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" });
  wrong.loader.want("一");
  await wrong.loader.idle();
  assertEquals(wrong.asked, [FONT_MANIFEST_REQUEST]);
  assertEquals(wrong.added, []);
  assertEquals(wrong.changed(), 0);
  const unnamed = await setup({ hash: undefined });
  unnamed.loader.want("一");
  await unnamed.loader.idle();
  assertEquals(unnamed.asked, [], "a page that names no manifest asks the core for nothing");
  const swapped = await setup({
    manifest: (text) => text.replace("U+4e00-4e0f", "U+0000-4e0f"),
  });
  swapped.loader.want("一");
  await swapped.loader.idle();
  assertEquals(swapped.added, [], "a manifest the core changed is not trusted");
});

Deno.test("cjk loader: whatever the core sends instead of a manifest is a refusal, never a crash", async () => {
  for (const answer of [undefined, null, 7, {}, [], "", "{}", "not json", "x".repeat(2_000_000)]) {
    const run = await setup({ manifest: () => answer });
    run.loader.want("一");
    await run.loader.idle();
    assertEquals(run.added, [], String(answer).slice(0, 20));
    assertEquals(run.changed(), 0);
  }
});

Deno.test("cjk loader: a slice that is changed, the wrong size, not base64 or not text is refused alone", async () => {
  const bad: [string, (id: string, base64: string) => unknown][] = [
    ["flipped", (_id, base64) => bytesToBase64(bytesOf(99)) + base64.slice(0, 0)],
    ["short", () => bytesToBase64(bytesOf(1, 10))],
    ["not base64", () => "!!!!"],
    ["empty", () => ""],
    ["a number", () => 7],
    ["null", () => null],
    ["an object", () => ({ length: 4 })],
    ["huge", () => "A".repeat(2_000_000)],
  ];
  for (const [name, tamper] of bad) {
    const run = await setup({
      slice: (id, base64) => id === "sc-001" ? tamper(id, base64) : base64,
    });
    run.loader.want("一丐");
    await run.loader.idle();
    assertEquals(run.added.map((face) => face.range), ["U+4e10-4e1f,U+3000"], name);
    assertFalse(run.loader.loaded().has("sc-001"), name);
    assertEquals(run.changed(), 1, `${name}: the slice that was good still arrived`);
  }
});

Deno.test("cjk loader: a slice or manifest the core cannot give falls back, and is asked again only after a while", async () => {
  // The core refuses the slice: the text stays in the system's face.
  const run = await setup({ reject: new Set(["sc-001"]) });
  run.loader.want("一");
  await run.loader.idle();
  assertEquals(run.added, []);
  run.loader.want("一");
  await run.loader.idle();
  assertEquals(run.asked.filter((id) => id === "sc-001").length, 1, "not at once again");
  run.wait(RETRY_AFTER_MS + 1);
  run.loader.want("一");
  await run.loader.idle();
  assertEquals(run.asked.filter((id) => id === "sc-001").length, 2, "after a while, once more");
  const noManifest = await setup({ reject: new Set([FONT_MANIFEST_REQUEST]) });
  noManifest.loader.want("一");
  await noManifest.loader.idle();
  noManifest.loader.want("丐");
  await noManifest.loader.idle();
  assertEquals(
    noManifest.asked,
    [FONT_MANIFEST_REQUEST],
    "the manifest is not asked for in a loop",
  );
  noManifest.wait(RETRY_AFTER_MS + 1);
  noManifest.loader.want("丐");
  await noManifest.loader.idle();
  assertEquals(noManifest.asked.length, 2);
});

Deno.test("cjk loader: a face the browser refuses is a failure of that slice only", async () => {
  const run = await setup({
    addFace: (_family, range) =>
      range.startsWith("U+4e00")
        ? Promise.reject(new DOMException("bad font data", "SyntaxError"))
        : Promise.resolve(),
  });
  run.loader.want("一丐");
  await run.loader.idle();
  assertEquals(run.added.map((face) => face.range), ["U+4e10-4e1f,U+3000"]);
  assertFalse(run.loader.loaded().has("sc-001"));
  assert(run.loader.loaded().has("sc-002"));
  assertEquals(run.changed(), 1);
});

Deno.test("cjk loader: a face that fails for a reason that is not a refusal is thrown on", async () => {
  const run = await setup({
    addFace: () => Promise.reject(new TypeError("a bug in the page")),
  });
  run.loader.want("一");
  await assertRejects(() => run.loader.idle(), TypeError, "a bug in the page");
});

Deno.test("cjk port: a binding that fails is an IOError with its failure as the cause", async () => {
  const head = { querySelector: () => null };
  const failure = new RangeError("the shell failed");
  const scope = { bindings: { notoriousFont: () => Promise.reject(failure) } };
  const port = pageFontPort(scope, head, () => Promise.resolve(), () => {});
  const refused = await assertRejects(() => port.request("manifest"), IOError);
  assertEquals(refused.cause, failure);
  // A hostile binding that throws at once, or rejects with what is not an Error, is the same.
  const sudden = new TypeError("thrown at once");
  const throwing = {
    bindings: {
      notoriousFont: () => {
        throw sudden;
      },
    },
  };
  const atOnce = await assertRejects(
    () => pageFontPort(throwing, head, () => Promise.resolve(), () => {}).request("sc-001"),
    IOError,
  );
  assertEquals(atOnce.cause, sudden);
  const hostile = { bindings: { notoriousFont: () => Promise.reject("not an error") } };
  const thrown = await assertRejects(
    () => pageFontPort(hostile, head, () => Promise.resolve(), () => {}).request("sc-001"),
    IOError,
  );
  assertEquals(thrown.cause, "not an error");
  const outside = pageFontPort({}, head, () => Promise.resolve(), () => {});
  assertInstanceOf(await outside.request("manifest").catch((error) => error), NotSupportedError);
});

Deno.test("sha256: the digests of the standard test vectors, across the block edges", async () => {
  const hex = (bytes: Uint8Array) =>
    [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  assertEquals(
    hex(sha256(new Uint8Array())),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  assertEquals(
    hex(sha256(encoder.encode("abc"))),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  assertEquals(
    hex(sha256(encoder.encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))),
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  );
  for (const length of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1_000, 70_001]) {
    const bytes = bytesOf(length, length);
    const expected = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
    assertEquals(sha256(bytes), expected, `${length} bytes`);
  }
});

Deno.test("sha256: a page with no crypto.subtle (not a secure context) hashes with its own, and agrees", async () => {
  const bytes = bytesOf(5, 300);
  const withSubtle = await sha256Base64Of(bytes, globalThis);
  for (const scope of [{}, { crypto: {} }, { crypto: { subtle: null } }, { crypto: null }]) {
    assertEquals(await sha256Base64Of(bytes, scope), withSubtle);
  }
});

Deno.test("cjk port: the head's hash is read only when it is a SHA-256, and the binding is found late", async () => {
  // A head with one meta element holding `content`, or none.
  const head = (content: string | null) => ({
    querySelector: () => content === null ? null : { getAttribute: () => content },
  });
  const hash = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  assertEquals(expectedFontsHash(head(hash)), hash);
  for (const content of [null, "", "short", hash + "x", "<script>", ...PROTOTYPE_WORDS]) {
    assertEquals(expectedFontsHash(head(content)), undefined, String(content));
  }
  const scope: Record<string, unknown> = { navigator: { language: "ko-KR" } };
  const port = pageFontPort(scope, head(hash), () => Promise.resolve(), () => {});
  let refused: unknown;
  try {
    await port.request("manifest");
  } catch (error) {
    refused = error;
  }
  assert(refused instanceof Error, "outside the app there is no binding");
  scope["bindings"] = { notoriousFont: (what: string) => Promise.resolve(`text for ${what}`) };
  assertEquals(await port.request("sc-004"), "text for sc-004");
  assertEquals(port.language(), "ko-KR");
  assertEquals(
    pageFontPort({}, head(hash), () => Promise.resolve(), () => {}).language(),
    undefined,
  );
  assertEquals(typeof port.now(), "number");
});

Deno.test("cjk port: a page with no FontFace installs nothing and stops at once", () => {
  const stop = installCjkFonts({}, { querySelector: () => null });
  assertEquals(typeof stop, "function");
  stop();
});
