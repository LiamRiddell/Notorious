import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { DEFAULT_MCP_PORT } from "@notorious/mcp-gateway";
import { NO_EXCHANGE_RATES_SOURCE, RATES_FILE } from "@notorious/core";
import { join } from "@std/path";
import {
  answer,
  BINDINGS_SHIM,
  type DevelopmentEnds,
  developmentRates,
  PAGE_DEV_PORT,
  pagePort,
  portIsHeld,
} from "../pageDev.ts";
import { RatesFetcher } from "../../apps/desktop/ratesThread.ts";
import { readFacesManifestText, readFontManifestText } from "../../apps/desktop/ui/fontFiles.ts";

Deno.test("page port: a usable port number is served on", () => {
  assertEquals(pagePort("47401"), 47401);
  assertEquals(pagePort("8080"), 8080);
  assertEquals(pagePort("1024"), 1024, "the lowest port that needs no privilege");
  assertEquals(pagePort("65534"), 65534, "the highest that leaves room for the agent endpoint");
  assertEquals(pagePort(String(PAGE_DEV_PORT)), PAGE_DEV_PORT);
  assertEquals(pagePort("47400.0"), 47400, "a whole number written with a point is whole");
});

Deno.test("page port: missing or unusable values fall back to the default", () => {
  assertEquals(PAGE_DEV_PORT, 47400);
  // Text that is no number, ports that need privilege or leave no room above, and fractions.
  const unusable = [
    undefined,
    "",
    " ",
    "abc",
    "47400abc",
    "1023",
    "0",
    "-0",
    "-1",
    "-47400",
    "65535",
    "65536",
    "99999",
    "47400.5",
    "1024.000001",
    "NaN",
    "Infinity",
    "-Infinity",
    "1e309",
    "9007199254740993",
  ];
  for (const value of unusable) assertEquals(pagePort(value), PAGE_DEV_PORT, String(value));
});

Deno.test("page port: hostile text and edge numbers never throw and never pick a bad port", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
      assertEquals(pagePort(value), PAGE_DEV_PORT, value.slice(0, 40));
    }
  });
  for (const value of NUMERIC_EDGES) {
    const port = pagePort(String(value));
    assertEquals(Number.isInteger(port) && port >= 1024 && port <= 65534, true, String(value));
  }
  const odd: unknown[] = [null, 47401, {}, [], Symbol("port")];
  for (const value of odd) {
    let port: unknown;
    try {
      // A caller outside TypeScript can pass anything, so the call goes around the types.
      port = Reflect.apply(pagePort, undefined, [value]);
    } catch (error) {
      port = `refused: ${error instanceof Error ? error.name : typeof error}`;
    }
    const usable = typeof port === "number" && port >= 1024 && port <= 65534;
    assertEquals(usable || String(port).startsWith("refused"), true, String(typeof value));
  }
});

Deno.test("page port: every port accepted leaves the next one free for the agent endpoint", () => {
  for (let port = 0; port <= 70_000; port++) {
    const chosen = pagePort(String(port));
    const clashes = [PAGE_DEV_PORT, 47321].some((taken) => port === taken || port + 1 === taken);
    if (port >= 1024 && port <= 65534 && !clashes) assertEquals(chosen, port);
    else assertEquals(chosen, PAGE_DEV_PORT, String(port));
    assert(chosen + 1 <= 65535, String(port));
  }
});

Deno.test("page port: other ways of writing a number are read as that number", () => {
  // Number() reads these, and each names a usable whole port, so each is served on.
  assertEquals(pagePort(" 47401 "), 47401, "spaces around it, as a shell export may leave");
  assertEquals(pagePort("\t47401\n"), 47401);
  assertEquals(pagePort("+47401"), 47401);
  assertEquals(pagePort("0x1388"), 5000);
  assertEquals(pagePort("5e3"), 5000);
  assertEquals(pagePort("0b1010000000000"), 5120);
  assertEquals(pagePort("0o12000"), 5120);
  // Forms Number() does not read fall back.
  for (
    const value of [
      "47_401",
      "47,401",
      "4 7401",
      "47401px",
      "0x",
      "1e",
      "--47401",
      // 47 in Arabic-Indic digits, which look like a number and are not one to Number().
      String.fromCharCode(0x664, 0x667),
    ]
  ) {
    assertEquals(pagePort(value), PAGE_DEV_PORT, value);
  }
});

Deno.test({
  name: "page port: a port is never one the default page or agent endpoint already takes",
  // Regression, now fixed: pagePort (tools/pageDev.ts:26-28) accepts any port from 1024 to 65534, and the agent
  // endpoint then listens on the next one (tools/pageDev.ts:78). NOTORIOUS_PAGE_PORT=47320
  // puts the agent endpoint on 47321, DEFAULT_MCP_PORT, where the desktop app and a checkout
  // on the default port already listen; 47321 puts the page there itself; 47399 puts the
  // agent endpoint on 47400, the default page port. In each case the second server fails to
  // start with an address in use, though the setting exists so two checkouts run at once.

  fn: () => {
    const taken = [PAGE_DEV_PORT, DEFAULT_MCP_PORT];
    for (const value of [DEFAULT_MCP_PORT - 1, DEFAULT_MCP_PORT, PAGE_DEV_PORT - 1]) {
      const port = pagePort(String(value));
      if (port === PAGE_DEV_PORT) continue;
      assert(!taken.includes(port) && !taken.includes(port + 1), String(value));
    }
  },
});

/**
 * A page and a bridge that record what reached them, standing in for the core.
 */
function recordingEnds(): { ends: DevelopmentEnds; received: unknown[]; waited: unknown[] } {
  const received: unknown[] = [];
  const waited: unknown[] = [];
  const ends: DevelopmentEnds = {
    source: { html: "<!doctype html><title>page</title>", second: "globalThis.second = 1;" },
    bridgeOf: () => ({
      receive: (raw) => {
        received.push(raw);
        return Promise.resolve({ type: "reply", id: 1, ok: true, value: null });
      },
      next: (cursor) => {
        waited.push(cursor);
        return Promise.resolve({ cursor: 0, events: [], restart: true });
      },
    }),
  };
  return { ends, received, waited };
}

/**
 * A request to the development server at `path`.
 */
function post(path: string, body: string, tab = "tab-00000001"): Request {
  const url = `http://127.0.0.1:${PAGE_DEV_PORT}${path}?tab=${encodeURIComponent(tab)}`;
  return new Request(url, { method: "POST", body });
}

Deno.test("answer: the page, a bridge request and a wait for events each reach their end", async () => {
  const { ends, received, waited } = recordingEnds();
  const page = await answer(new Request(`http://127.0.0.1:${PAGE_DEV_PORT}/`), ends);
  assertEquals([page.status, await page.text()], [200, "<!doctype html><title>page</title>"]);
  const request = { type: "request", id: 1, method: "app.state", params: {} };
  const replied = await answer(post("/bridge/request", JSON.stringify(request)), ends);
  assertEquals([replied.status, received], [200, [request]]);
  await replied.body?.cancel();
  const events = await answer(post("/bridge/events", "7"), ends);
  assertEquals([events.status, waited], [200, [7]]);
  await events.body?.cancel();
  for (const path of ["/elsewhere", "/bridge"]) {
    const missing = await answer(post(path, "{}"), ends);
    assertEquals(missing.status, 404, path);
    await missing.body?.cancel();
  }
});

Deno.test("answer: hostile: a body that is not JSON is refused before the bridge sees it", async () => {
  const { ends, received, waited } = recordingEnds();
  await expectPrototypeUntouched(async () => {
    const broken = [
      "",
      "{",
      "not json",
      "{'a': 1}",
      "[1,]",
      "<script>alert(1)</script>",
      "\u202e{}",
    ];
    for (const body of [...broken, "x".repeat(100_000)]) {
      for (const path of ["/bridge/request", "/bridge/events"]) {
        const reply = await answer(post(path, body), ends);
        assertEquals(reply.status, 400, `${JSON.stringify(body.slice(0, 20))} at ${path}`);
        await reply.body?.cancel();
      }
    }
    assertEquals([received, waited], [[], []], "nothing malformed reached the bridge");
    // A prototype-shaped body is plain data to the bridge, which reads it through its schema.
    const smuggled = await answer(post("/bridge/request", '{"__proto__": {"x": 1}}'), ends);
    assertEquals(smuggled.status, 200);
    await smuggled.body?.cancel();
  });
});

Deno.test("development rates: kept in the app's rates file in the data folder, from the source given", () => {
  const rates = developmentRates("/data/dev", NO_EXCHANGE_RATES_SOURCE);
  assertEquals(rates.file, join("/data/dev", RATES_FILE));
  assertEquals(rates.source, NO_EXCHANGE_RATES_SOURCE);
});

Deno.test("development rates: by default the app's own fenced rates worker fetches them", () => {
  const rates = developmentRates(".dev-data");
  assert(rates.source instanceof RatesFetcher);
  assertEquals(rates.file, join(".dev-data", RATES_FILE));
});

Deno.test("development rates: hostile folder names stay inside the folder and touch no prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const rates = developmentRates(word, NO_EXCHANGE_RATES_SOURCE);
      assertEquals(rates.file, join(word, RATES_FILE), word);
    }
  });
});

Deno.test("answer: the second script is served as JavaScript text, and only to a GET", async () => {
  const { ends } = recordingEnds();
  const served = await answer(
    new Request(`http://127.0.0.1:${PAGE_DEV_PORT}/page/second`),
    ends,
  );
  assertEquals(served.status, 200);
  assertEquals(served.headers.get("content-type"), "text/javascript; charset=utf-8");
  assertEquals(served.headers.get("cache-control"), "no-store");
  assertEquals(await served.text(), "globalThis.second = 1;");
  const posted = await answer(post("/page/second", "{}"), ends);
  assertEquals(posted.status, 404, "a post to the script's address is not a bridge call");
  await posted.body?.cancel();
});

Deno.test("shim: the stand-in binds the second script's function, fetching it from the page's server", () => {
  assert(BINDINGS_SHIM.includes("notoriousSecondScript"));
  assert(BINDINGS_SHIM.includes('fetch("/page/second")'));
});

Deno.test("answer: a CJK font file is served by id from the build's folder, only to a GET, and a bad id is a 404 (ADR-0261)", async () => {
  const text = await readFontManifestText();
  assert(text !== undefined);
  const { ends } = recordingEnds();
  const withFonts: DevelopmentEnds = { ...ends, source: { ...ends.source, fonts: text } };
  const asked = (id: string) =>
    answer(
      new Request(`http://127.0.0.1:${PAGE_DEV_PORT}/page/font?id=${encodeURIComponent(id)}`),
      withFonts,
    );
  const manifest = await asked("manifest");
  assertEquals(manifest.status, 200);
  assertEquals(manifest.headers.get("cache-control"), "no-store");
  assertEquals(await manifest.text(), text);
  const slice = await asked("sc-004");
  assertEquals(slice.status, 200);
  assert((await slice.text()).length > 1_000);
  for (const id of ["../manifest.json", "sc/004", "sc-9999", "", ...PROTOTYPE_WORDS]) {
    const refused = await asked(id);
    assertEquals(refused.status, 404, id);
    await refused.body?.cancel();
  }
  const noId = await answer(new Request(`http://127.0.0.1:${PAGE_DEV_PORT}/page/font`), withFonts);
  assertEquals(noId.status, 404);
  await noId.body?.cancel();
  // A page with no manifest hands nothing over.
  const none = await answer(
    new Request(`http://127.0.0.1:${PAGE_DEV_PORT}/page/font?id=sc-004`),
    ends,
  );
  assertEquals(none.status, 404);
  await none.body?.cancel();
  const posted = await answer(post("/page/font", "{}"), withFonts);
  assertEquals(posted.status, 404);
  await posted.body?.cancel();
  assert(BINDINGS_SHIM.includes("notoriousFont"));
  assert(BINDINGS_SHIM.includes('"/page/font?id="'));
});

Deno.test("answer: a block face is served by id from the build's folder, only to a GET, and a bad id is a 404 (ADR-0263)", async () => {
  const text = await readFacesManifestText();
  assert(text !== undefined);
  const { ends } = recordingEnds();
  const withFaces: DevelopmentEnds = { ...ends, source: { ...ends.source, faces: text } };
  const asked = (id: string) =>
    answer(
      new Request(`http://127.0.0.1:${PAGE_DEV_PORT}/page/font?id=${encodeURIComponent(id)}`),
      withFaces,
    );
  const manifest = await asked("faces");
  assertEquals(manifest.status, 200);
  assertEquals(await manifest.text(), text);
  const face = await asked("inter-latin");
  assertEquals(face.status, 200);
  assert((await face.text()).length > 10_000);
  for (
    const id of ["../faces", "../inter-latin", "inter-latin.woff2", "x-latin", ...PROTOTYPE_WORDS]
  ) {
    const refused = await asked(id);
    assertEquals(refused.status, 404, id);
    await refused.body?.cancel();
  }
  // A page with no faces manifest hands nothing over, whatever the id.
  const none = await answer(
    new Request(`http://127.0.0.1:${PAGE_DEV_PORT}/page/font?id=inter-latin`),
    ends,
  );
  assertEquals(none.status, 404);
  await none.body?.cancel();
});

Deno.test("agent port: one another program holds or the system keeps back leaves the page running", () => {
  assert(portIsHeld(new Deno.errors.AddrInUse("held")));
  assert(
    portIsHeld(new Deno.errors.PermissionDenied("os error 10013")),
    "a range Windows reserves",
  );
  for (const other of [new Deno.errors.NotFound("no"), new Error("no"), null, undefined, "no"]) {
    assert(!portIsHeld(other), String(other));
  }
});
