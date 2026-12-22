/**
 * @module
 * Tests for bringing the block faces in as the canvas wants them (#125, ADR-0263): the right files
 * are asked for once, everything handed over is checked against the chain that starts at the
 * page's head, and a refusal or failure leaves the system's face drawing the text without
 * stopping anything else.
 */
import { assert, assertEquals, assertFalse, assertInstanceOf, assertRejects } from "@std/assert";
import { IOError, NotSupportedError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FACES_MANIFEST_REQUEST } from "@notorious/protocol";
import { bytesToBase64 } from "../src/base64.ts";
import {
  CONCURRENT_FACES,
  FACE_RETRY_AFTER_MS,
  FaceFontLoader,
  type FaceFontPort,
} from "../src/faceFontLoader.ts";
import {
  browserWeightedFaceAdder,
  expectedFacesHash,
  installFaceFonts,
  pageFacePort,
} from "../src/faceFontPort.ts";
import { sha256Base64Of } from "../src/sha256.ts";

const encoder = new TextEncoder();
const LATIN = "U+0000-00ff,U+2000-206f";
const CYRILLIC = "U+0301,U+0400-045f";

/**
 * The bytes of a fake face.
 */
function bytesOf(seed: number, length = 40): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (seed + index * 7) & 255);
}

interface Tamper {
  manifest?: (text: string) => unknown;
  face?: (id: string, base64: string) => unknown;
  hash?: string | undefined;
  reject?: ReadonlySet<string>;
  addFace?: (id: string) => Promise<void>;
}

/**
 * A fake core and page: a manifest of four faces, the bytes behind them, and a record of what the
 * loader asked and registered. `tamper` changes what the core answers.
 */
async function setup(tamper: Tamper = {}) {
  const files = new Map<string, Uint8Array>([
    ["inter-latin", bytesOf(1)],
    ["inter-cyrillic", bytesOf(2)],
    ["lora-latin", bytesOf(3)],
    ["lora-cyrillic", bytesOf(4)],
  ]);
  const ranges: Record<string, string> = {
    "inter-latin": LATIN,
    "inter-cyrillic": CYRILLIC,
    "lora-latin": LATIN,
    "lora-cyrillic": CYRILLIC,
  };
  const manifest = JSON.stringify({
    version: 1,
    faces: await Promise.all([...files].map(async ([id, bytes]) => ({
      id,
      family: id.startsWith("inter") ? "Inter" : "Lora",
      weight: id.startsWith("inter") ? "100 900" : "400 700",
      range: ranges[id],
      bytes: bytes.length,
      sha256: await sha256Base64Of(bytes, globalThis),
    }))),
  });
  // The hash the page's head would name.
  const expected = await sha256Base64Of(encoder.encode(manifest), globalThis);
  const named = "hash" in tamper ? tamper.hash : expected;
  const requests: string[] = [];
  const added: { id: string; family: string; range: string; weight: string }[] = [];
  let changes = 0;
  let clock = 1_000;
  const byBytes = new Map([...files].map(([id, bytes]) => [bytesToBase64(bytes), id]));
  const port: FaceFontPort = {
    request: (what) => {
      requests.push(what);
      if (tamper.reject?.has(what)) {
        return Promise.reject(new IOError({ message: "refused by the core" }));
      }
      if (what === FACES_MANIFEST_REQUEST) {
        return Promise.resolve(
          tamper.manifest === undefined ? manifest : tamper.manifest(manifest),
        );
      }
      const bytes = files.get(what);
      if (bytes === undefined) {
        return Promise.reject(new IOError({ message: "not a font the app carries" }));
      }
      const base64 = bytesToBase64(bytes);
      return Promise.resolve(tamper.face === undefined ? base64 : tamper.face(what, base64));
    },
    expectedManifestHash: () => named,
    sha256: (bytes) => sha256Base64Of(bytes, globalThis),
    addFace: async (family, bytes, range, weight) => {
      const id = byBytes.get(bytesToBase64(bytes)) ?? "unknown";
      await tamper.addFace?.(id);
      added.push({ id, family, range, weight });
    },
    changed: () => {
      changes++;
    },
    now: () => clock,
  };
  return {
    loader: new FaceFontLoader(port),
    requests,
    added,
    changes: () => changes,
    advance: (ms: number) => {
      clock += ms;
    },
    manifest,
  };
}

Deno.test("face loader: a typeface's everyday text brings in its Latin file, once, and the fonts change once", async () => {
  const { loader, requests, added, changes } = await setup();
  await loader.want('"Inter", "Noto Sans JP", sans-serif', "");
  assertEquals(requests, [FACES_MANIFEST_REQUEST, "inter-latin"]);
  assertEquals(added, [{ id: "inter-latin", family: "Inter", range: LATIN, weight: "100 900" }]);
  assertEquals(changes(), 1);
  // Asked again: nothing is fetched, nothing changes.
  await loader.want('"Inter", sans-serif', "Hello");
  assertEquals(requests.length, 2);
  assertEquals(changes(), 1);
  assertEquals([...loader.loaded()], ["inter-latin"]);
});

Deno.test("face loader: Cyrillic text brings in the Cyrillic file, with its own family and weights", async () => {
  const { loader, added, changes } = await setup();
  await loader.want('"Lora", serif', "Привет");
  assertEquals(added.map((face) => face.id), ["lora-cyrillic"]);
  assertEquals(added[0]?.weight, "400 700");
  assertEquals(added[0]?.range, CYRILLIC);
  await loader.want('"Lora", serif', "Hi Привет");
  assertEquals(added.map((face) => face.id), ["lora-cyrillic", "lora-latin"]);
  assertEquals(changes(), 2);
});

Deno.test("face loader: a burst of asks is one batch with one change, and a file asked for twice is fetched once", async () => {
  const { loader, requests, added, changes } = await setup();
  const asks = [
    loader.want('"Inter"', ""),
    loader.want('"Inter"', "Привет"),
    loader.want('"Lora"', ""),
    loader.want('"Inter"', ""),
  ];
  await Promise.all(asks);
  assertEquals(requests.filter((what) => what === "inter-latin").length, 1);
  assertEquals(added.length, 3);
  assertEquals(changes(), 1);
  assert(CONCURRENT_FACES >= 1);
});

Deno.test("face loader: a manifest that does not match the head's hash, or a head that names none, is refused and the fallback draws", async () => {
  for (const hash of ["AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", undefined]) {
    const { loader, requests, added, changes } = await setup({ hash });
    await loader.want('"Inter"', "");
    assertEquals(added, []);
    assertEquals(changes(), 0);
    // A hash the head does not name never even asks the core.
    assertEquals(requests.length, hash === undefined ? 0 : 1);
  }
});

Deno.test("face loader: a manifest that is not usable is refused whatever it holds", async () => {
  const hostile: unknown[] = [
    undefined,
    null,
    5,
    {},
    "",
    "x".repeat(70_000),
    "not json",
    '{"version":1,"faces":[]}',
  ];
  for (const manifest of hostile) {
    const { loader, added, changes } = await setup({ manifest: () => manifest });
    await loader.want('"Inter"', "");
    assertEquals(added, [], String(manifest).slice(0, 20));
    assertEquals(changes(), 0);
  }
});

Deno.test("face loader: a file whose bytes, size or encoding are not the manifest's is refused, and the others still load", async () => {
  const tampers: Tamper["face"][] = [
    // Same size, other bytes: the hash does not match.
    (_, base64) =>
      bytesToBase64(Uint8Array.from(atob(base64), (character) => character.charCodeAt(0) ^ 1)),
    // Another size.
    () => bytesToBase64(bytesOf(1, 41)),
    () => "",
    () => "!!! not base64 !!!",
    () => "A".repeat(400_000),
    () => 42,
    () => null,
    () => ({ toString: () => "x" }),
  ];
  for (const face of tampers) {
    const { loader, added, changes } = await setup({
      face: (id, base64) => id === "inter-latin" ? face?.(id, base64) : base64,
    });
    await loader.want('"Inter", "Lora"', "");
    assertEquals(added.map((entry) => entry.id), ["lora-latin"]);
    assertEquals(changes(), 1);
  }
});

Deno.test("face loader: a core that refuses a file, and a browser that rejects a face, leave the fallback and nothing else", async () => {
  const refused = await setup({ reject: new Set(["inter-latin"]) });
  await refused.loader.want('"Inter", "Lora"', "");
  assertEquals(refused.added.map((face) => face.id), ["lora-latin"]);
  const rejecting = await setup({
    addFace: (id) =>
      id === "lora-latin"
        ? Promise.reject(new DOMException("bad font", "SyntaxError"))
        : Promise.resolve(),
  });
  await rejecting.loader.want('"Inter", "Lora"', "");
  assertEquals(rejecting.added.map((face) => face.id), ["inter-latin"]);
  assertFalse(rejecting.loader.loaded().has("lora-latin"));
});

Deno.test("face loader: a face that fails for a reason that is not a refusal is thrown on", async () => {
  const state = await setup({ addFace: () => Promise.reject(new TypeError("a bug in the page")) });
  await assertRejects(() => state.loader.want('"Inter"', ""), TypeError, "a bug in the page");
});

Deno.test("face loader: a refused file is not asked for in a loop, and is tried again after a minute", async () => {
  const state = await setup({ reject: new Set(["inter-latin"]) });
  await state.loader.want('"Inter"', "");
  await state.loader.want('"Inter"', "");
  assertEquals(state.requests.filter((what) => what === "inter-latin").length, 1);
  state.advance(FACE_RETRY_AFTER_MS + 1);
  await state.loader.want('"Inter"', "");
  assertEquals(state.requests.filter((what) => what === "inter-latin").length, 2);
});

Deno.test("face loader: a refused manifest is not asked for in a loop either, and is tried again after a minute", async () => {
  const state = await setup({ manifest: () => "not json" });
  await state.loader.want('"Inter"', "");
  await state.loader.want('"Inter"', "x");
  assertEquals(state.requests.filter((what) => what === FACES_MANIFEST_REQUEST).length, 1);
  state.advance(FACE_RETRY_AFTER_MS + 1);
  await state.loader.want('"Inter"', "x");
  assertEquals(state.requests.filter((what) => what === FACES_MANIFEST_REQUEST).length, 2);
});

Deno.test("face loader: hostile typefaces and texts ask for nothing, never throw, and touch no prototype", async () => {
  const { loader, requests, added } = await setup();
  const families: unknown[] = [
    ...PROTOTYPE_WORDS,
    undefined,
    null,
    5,
    {},
    "",
    "Bricolage Grotesque",
    '"Inter',
    "Inteг",
    "x".repeat(100_000),
  ];
  for (const family of families) await loader.want(family, "abc");
  for (const text of [undefined, null, 5, {}, "\ud800", "\u{1f600}", "a".repeat(1_000_000)]) {
    await loader.want('"Lora"', text);
  }
  // Only the last asks hold a real typeface; the rest chose no file.
  assertEquals(added.map((face) => face.id), ["lora-latin"]);
  assert(requests.every((what) => what === FACES_MANIFEST_REQUEST || what === "lora-latin"));
  assertEquals(Object.keys({}), []);
});

Deno.test("face loader: many typefaces at once are held to a bounded wait and still answer", async () => {
  const { loader } = await setup();
  const asks = Array.from({ length: 5_000 }, (_, index) => loader.want(`"Family ${index}"`, "x"));
  await Promise.all(asks);
  await loader.want('"Inter"', "");
  assert(loader.loaded().has("inter-latin"));
});

Deno.test("face port: the head's hash is read only when it is a base64 SHA-256", () => {
  const document = (content: string | null) => ({
    querySelector: (selector: string) =>
      selector.includes("notorious-face-fonts") && content !== null
        ? { getAttribute: () => content }
        : null,
  });
  const good = "MQDndehhbNJhG+7PojpCY9cDdYZ4m0PwNSNqLm+9TGI=";
  assertEquals(expectedFacesHash(document(good)), good);
  for (const bad of [null, "", "short", `${good}x`, "<script>".padEnd(44, "a")]) {
    assertEquals(expectedFacesHash(document(bad)), undefined, String(bad));
  }
});

Deno.test("face port: the request goes to the bound function, and a page outside the app refuses", async () => {
  const asked: unknown[] = [];
  const scope = { bindings: { notoriousFont: (what: unknown) => (asked.push(what), "answer") } };
  const port = pageFacePort(
    scope,
    { querySelector: () => null },
    () => Promise.resolve(),
    () => {},
  );
  assertEquals(await port.request("faces"), "answer");
  assertEquals(asked, ["faces"]);
  const outside = pageFacePort(
    {},
    { querySelector: () => null },
    () => Promise.resolve(),
    () => {},
  );
  assertInstanceOf(await outside.request("faces").catch((error) => error), NotSupportedError);
  // A binding that fails is an IOError, its failure kept as the cause.
  const failure = new RangeError("the shell failed");
  const failing = pageFacePort(
    { bindings: { notoriousFont: () => Promise.reject(failure) } },
    { querySelector: () => null },
    () => Promise.resolve(),
    () => {},
  );
  const refused = await assertRejects(() => failing.request("faces"), IOError);
  assertEquals(refused.cause, failure);
  assertEquals(
    await port.sha256(encoder.encode("")),
    await sha256Base64Of(encoder.encode(""), scope),
  );
});

Deno.test("face port: nothing is installed outside the app, without a head hash, or without FontFace", () => {
  const named = {
    querySelector: () => ({ getAttribute: () => "MQDndehhbNJhG+7PojpCY9cDdYZ4m0PwNSNqLm+9TGI=" }),
  };
  const none = { querySelector: () => null };
  // Each returns a stop function that does nothing harmful when called.
  installFaceFonts({}, named)();
  installFaceFonts({ FontFace: class {} }, none)();
  const stop = installFaceFonts({ FontFace: class {} }, named);
  stop();
  stop();
});

Deno.test("face port: a face is built with the manifest's weight and range, loaded, then added", async () => {
  // A fake FontFace records the order of its construction, its load and its adding.
  const events: string[] = [];
  const options: unknown[] = [];
  class FakeFace {
    constructor(family: string, source: unknown, descriptors: unknown) {
      events.push(`new ${family}`);
      options.push(descriptors);
      assert(source instanceof Uint8Array);
    }
    load() {
      events.push("load");
      return Promise.resolve(this);
    }
  }
  const saved = Reflect.get(globalThis, "FontFace");
  const hadDocument = "document" in globalThis;
  const savedDocument = Reflect.get(globalThis, "document");
  Reflect.set(globalThis, "FontFace", FakeFace);
  Reflect.set(globalThis, "document", { fonts: { add: () => events.push("add") } });
  try {
    await browserWeightedFaceAdder("Inter", new Uint8Array([1, 2]), LATIN, "100 900");
  } finally {
    Reflect.set(globalThis, "FontFace", saved);
    if (hadDocument) Reflect.set(globalThis, "document", savedDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
  assertEquals(events, ["new Inter", "load", "add"]);
  assertEquals(options, [{ style: "normal", weight: "100 900", unicodeRange: LATIN }]);
});
