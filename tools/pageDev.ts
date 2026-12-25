/**
 * @module
 * The app in an ordinary browser tab (docs/architecture/desktop-shell.md, Debugging and
 * development): `deno task page:dev` starts the real core (workers, vault, collaboration
 * server) and serves the app's page at http://127.0.0.1:47400/, with a small script standing
 * in for the two bound functions by posting to this server. The MCP endpoint runs too, so
 * agents can work on the same boards. The app's state and vaults live in `.dev-data/` unless
 * NOTORIOUS_DEV_DATA names another folder. Each time `deno task bundle` runs again the tab is
 * told the page changed and reloads onto it (ADR-0047). Exchange rates are fetched as in the
 * app, by a rates worker fenced to the one rates host, and kept in the data folder (ADR-0073).
 */
import "../apps/desktop/workers/composedModel.ts";
import { join, resolve } from "@std/path";
import { PAGE_FONTS_BINDING, PAGE_SECOND_SCRIPT_BINDING } from "@notorious/protocol";
import { checkJson, unknownValue } from "@notorious/validation";
import { KvAppState, newId } from "@notorious/vault";
import {
  AppCore,
  composeWorkerEntries,
  defaultVaultLocation,
  type ExchangeRatesSource,
  PageBridge,
  RATES_FILE,
  startAgentEndpoint,
} from "@notorious/core";
import { appPage } from "../apps/desktop/ui/appPage.ts";
import { PageSource } from "../apps/desktop/ui/pageSource.ts";
import { FontFiles } from "../apps/desktop/ui/fontFiles.ts";
import { stopOnSignals } from "../apps/desktop/stopSignals.ts";
import { EmbedPreviewFetcher } from "../apps/desktop/embedPreviewThread.ts";
import { ModelFetcher } from "../apps/desktop/modelThread.ts";
import { RatesFetcher } from "../apps/desktop/ratesThread.ts";
import { ReleaseFetcher } from "../apps/desktop/updateThread.ts";
import { printLine } from "./terminal.ts";
import { TabBridges, tabOf } from "./pageDevTabs.ts";
import { LIVE_CLIENT } from "./devLive/liveClient.ts";
import { LiveChannel } from "./devLive/liveChannel.ts";
import { watchLiveUpdates } from "./devLive/watchUpdates.ts";
import { HOT_ROUTE, HotPatches } from "./devLive/hotChannel.ts";
import { HOT_PATH } from "./devLive/hotPatch.ts";
import { CORE_PLUGIN_PACKAGES } from "../apps/desktop/plugins/core.ts";
import { BOARD_WORKER_URL } from "../apps/desktop/plugins/boardWorkerUrl.ts";
import { UNRELEASED_VARIABLE } from "../apps/desktop/unreleasedSwitch.ts";
import { APP_WORKER_ENTRIES } from "../apps/desktop/workers/workerUrls.ts";

/**
 * The port the page is served on unless NOTORIOUS_PAGE_PORT names another, so two checkouts
 * can each serve the app at once.
 */
export const PAGE_DEV_PORT = 47400;

/**
 * Whether `error` means that a port can't be listened on: another program holds it, or the system
 * keeps it back. Windows reserves ranges for WSL and Docker and answers access denied for them.
 */
export function portIsHeld(error: unknown): boolean {
  return error instanceof Deno.errors.AddrInUse || error instanceof Deno.errors.PermissionDenied;
}

/**
 * The ports another Notorious already listens on: the default page and the desktop app's
 * agent endpoint (DEFAULT_MCP_PORT in @notorious/mcp-gateway).
 */
const TAKEN_PORTS: readonly number[] = [PAGE_DEV_PORT, 47321];

/**
 * The port to serve on: NOTORIOUS_PAGE_PORT when it is a usable port number, else the default.
 * The agent endpoint takes the next port, so the top port is refused, and so is any choice
 * whose page or agent endpoint would land on a port another Notorious already uses.
 */
export function pagePort(value: string | undefined): number {
  const port = Number(value);
  const usable = Number.isInteger(port) && port >= 1024 && port <= 65534;
  const clashes = TAKEN_PORTS.includes(port) || TAKEN_PORTS.includes(port + 1);
  return usable && !clashes ? port : PAGE_DEV_PORT;
}

/**
 * Where the development core gets exchange rates and keeps them: the app's own fenced rates
 * worker (or `source`), and the app's rates file in the development data folder, so the
 * Exchange rates switch works here as it does in the app.
 */
export function developmentRates(
  data: string,
  source: ExchangeRatesSource = new RatesFetcher(),
): { readonly source: ExchangeRatesSource; readonly file: string } {
  return { source, file: join(data, RATES_FILE) };
}

/**
 * The script that stands in for the bound functions in a browser tab. Each tab names itself on
 * every bridge call with an id it keeps in its session storage, so a reload keeps its bridge and a
 * second tab has its own (pageDevTabs.ts). A duplicated tab, which copies session storage, hears
 * the first tab holding the id on a broadcast channel and takes a new one.
 */
export const BINDINGS_SHIM =
  `const notoriousReport = (error) => console.error("notorious dev page:", error);
const notoriousTab = new Promise((resolve) => {
  const key = "notorious.devTab";
  let id = null;
  try { id = sessionStorage.getItem(key); } catch (error) { notoriousReport(error); id = null; }
  let mine = id || crypto.randomUUID();
  let settled = false;
  const keep = () => { try { sessionStorage.setItem(key, mine); } catch (error) { notoriousReport(error); } };
  if (typeof BroadcastChannel !== "function") { keep(); resolve(mine); return; }
  const channel = new BroadcastChannel("notorious-dev-tabs");
  channel.onmessage = (event) => {
    const said = event.data || {};
    if (said.claim === mine && settled) channel.postMessage({ taken: mine });
    else if (said.taken === mine && !settled) mine = crypto.randomUUID();
  };
  channel.postMessage({ claim: mine });
  setTimeout(() => { settled = true; keep(); resolve(mine); }, id ? 150 : 0);
});
const notoriousPost = (path, body) => notoriousTab.then((tab) => fetch(path + "?tab=" + tab, { method: "POST", body: JSON.stringify(body) })).then((r) => r.json());
window.bindings = {
  notoriousRequest: (message) => notoriousPost("/bridge/request", message),
  notoriousEvents: (cursor) => notoriousPost("/bridge/events", cursor),
  ${PAGE_SECOND_SCRIPT_BINDING}: () => fetch("/page/second").then((r) => r.text()),
  ${PAGE_FONTS_BINDING}: (id) => fetch("/page/font?id=" + encodeURIComponent(id)).then((r) => r.ok ? r.text() : r.text().then((m) => Promise.reject(new Error(m)))),
};
${LIVE_CLIENT}`;

/**
 * The CJK font files the development server hands out, as the app does.
 */
const DEVELOPMENT_FONTS = new FontFiles();

/**
 * What the development server needs of the page source and the bridge: the page served now,
 * and the two bridge calls the stand-in script posts.
 */
export interface DevelopmentEnds {
  /**
   * The page source, of which only the current page is read.
   */
  readonly source: Pick<PageSource, "html" | "second"> & {
    readonly fonts?: string | null;
    readonly faces?: string | null;
  };
  /**
   * Where the CJK font files are read from; the build's own folder when left out.
   */
  readonly fontFiles?: FontFiles;
  /**
   * The bridge of the tab a bridge call names (pageDevTabs.ts), of which only a request and the
   * wait for events are used.
   */
  readonly bridgeOf: (tab: string) => Pick<PageBridge, "receive" | "next">;
  /**
   * What this server does to the page text before it is sent (`decoratePage`); the page as bundled
   * when left out.
   */
  readonly decorate?: (html: string) => string;
  /**
   * The channel that pushes live updates to the tabs (tools/devLive); `/dev/events` answers 404
   * when left out.
   */
  readonly live?: LiveChannel;
  /**
   * The patches hot apply serves (ADR-0641); `/dev/hot/` answers 404 when left out.
   */
  readonly hot?: Pick<HotPatches, "get">;
}

/**
 * Answers a request for a font file: a manifest, a listed CJK slice or a listed block face as
 * text, or 404 with the reason it was refused.
 */
async function fontResponse(ends: DevelopmentEnds, id: string | null): Promise<Response> {
  try {
    const files = ends.fontFiles ?? DEVELOPMENT_FONTS;
    const text = await files.handle({ cjk: ends.source.fonts, faces: ends.source.faces }, id);
    return new Response(text, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "refused", { status: 404 });
  }
}

/**
 * A Content Security Policy with `source` added to the sources of the directive called `name`. A
 * policy without that directive is left alone, since the page then falls back to its default,
 * which the policy does not name.
 */
function widenPolicy(policy: string, source: string, name: string): string {
  return policy.split(";").map((part) => {
    const directive = part.trim().split(/\s+/)[0] ?? "";
    return directive === name ? `${part.trimEnd()} ${source}` : part;
  }).join(";");
}

/**
 * The dev page text with the policy widened by the one path patches are served from (the path, not
 * the origin: a patch is a script the page loads from this server's hot folder and from nowhere
 * else, ADR-0641). Nothing else is changed and nothing is added to the page.
 */
export function decoratePage(html: string, port: number): string {
  return html.replace(
    /(<meta http-equiv="Content-Security-Policy" content=")([^"]*)(")/,
    (_whole, before: string, policy: string, after: string) =>
      `${before}${
        widenPolicy(policy, `http://127.0.0.1:${port}${HOT_ROUTE}`, "script-src")
      }${after}`,
  );
}

/**
 * Answers one request to the development server: the page served now, or a bridge call. A
 * body that is not JSON is refused with 400 before the bridge sees it, so a broken or hostile
 * post gets an answer that says so instead of a server error.
 */
export async function answer(request: Request, ends: DevelopmentEnds): Promise<Response> {
  const { source, bridgeOf } = ends;
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/") {
    return new Response(ends.decorate === undefined ? source.html : ends.decorate(source.html), {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }
  if (request.method === "GET" && path === "/dev/events") {
    if (ends.live === undefined) return new Response("not found", { status: 404 });
    if (tabOf(new URL(request.url)) === null) {
      return new Response("the tab is not named", { status: 400 });
    }
    return ends.live.connect();
  }
  if (request.method === "GET" && path.startsWith(HOT_ROUTE)) {
    const id = /^\/dev\/hot\/([0-9]{1,16})\.js$/.exec(path)?.[1];
    const code = id === undefined ? undefined : ends.hot?.get(Number(id));
    if (code === undefined) return new Response("not found", { status: 404 });
    return new Response(code, {
      headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" },
    });
  }
  if (request.method === "GET" && path === "/page/second") {
    return new Response(source.second, {
      headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" },
    });
  }
  if (request.method === "GET" && path === "/page/font") {
    return await fontResponse(ends, new URL(request.url).searchParams.get("id"));
  }
  if (request.method !== "POST") return new Response("not found", { status: 404 });
  const body = checkJson(unknownValue(), await request.text(), "body");
  if (!body.ok) return new Response("the body is not JSON", { status: 400 });
  if (path !== "/bridge/request" && path !== "/bridge/events") {
    return new Response("not found", { status: 404 });
  }
  // Every tab has a bridge of its own: one shared bridge let a hidden tab stop the changes of
  // the tab in use (parity_08).
  const tab = tabOf(new URL(request.url));
  if (tab === null) return new Response("the tab is not named", { status: 400 });
  const bridge = bridgeOf(tab);
  if (path === "/bridge/request") return Response.json(await bridge.receive(body.value));
  return Response.json(await bridge.next(body.value));
}

if (import.meta.main) {
  // The other board-reading workers, composed with the plugins' model parts as the app's core
  // worker composes them (ADR-0368).
  composeWorkerEntries(APP_WORKER_ENTRIES);
  const data = resolve(Deno.env.get("NOTORIOUS_DEV_DATA") ?? ".dev-data");
  await Deno.mkdir(data, { recursive: true });
  const core = await AppCore.start(
    {
      appState: await KvAppState.open(data),
      person: "Sam",
      defaultLocation: defaultVaultLocation(data),
      journalFolder: resolve(data, "journal"),
      searchFolder: resolve(data, "search"),
      exchangeRates: developmentRates(data),
      // Questions to the models the person added go through the app's own fenced workers.
      models: new ModelFetcher(),
      // The titles and thumbnails of video links go through the app's own fenced workers (#182).
      embedPreviews: { source: new EmbedPreviewFetcher(), folder: resolve(data, "embedPreviews") },
      // The update check asks GitHub through the app's own fenced worker (#1203).
      releases: new ReleaseFetcher(),
      // Stopped and restarted at any moment while the page is worked on: never a crash.
      development: true,
      // The developer switch that opens the unreleased plugins (ADR-0403): this server is never
      // shipped, so `NOTORIOUS_UNRELEASED=on` is enough.
      ...(Deno.env.get(UNRELEASED_VARIABLE) === "on" ? { unreleasedPlugins: true } : {}),
      // The plugin packages' commands and board worker, as the app's core worker composes them
      // (ADR-0364).
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  // The page shows the launch screen while the last vault reopens.
  void core.reopenLast();
  const port = pagePort(Deno.env.get("NOTORIOUS_PAGE_PORT"));
  const source = await PageSource.open({
    make: (assets) => appPage(assets, { shim: BINDINGS_SHIM, connect: `http://127.0.0.1:${port}` }),
  });
  const tabs = new TabBridges(() => new PageBridge(core, { build: () => source.build }));
  // Every tab holds one push connection (tools/devLive): a new bundle reloads the tabs onto it
  // (each keeps its bridge id), a style change swaps the styles in place, and a failed build is
  // drawn over the page as a calm panel.
  const live = new LiveChannel(source.build);
  const hot = new HotPatches();
  const stopLive = watchLiveUpdates(source, live, undefined, { path: HOT_PATH, patches: hot });
  source.watch(undefined, Deno.env.get("NOTORIOUS_PAGE_LIVE") === "on" ? 40 : undefined);
  // This server is never shipped, so the page text it sends is decorated here and nowhere else.
  Deno.serve(
    { hostname: "127.0.0.1", port, onListen: () => {} },
    (request) =>
      answer(request, {
        source,
        live,
        hot,
        bridgeOf: (tab) => tabs.of(tab),
        decorate: (html: string) => decoratePage(html, port),
      }),
  );
  // The agent endpoint's port may already be taken by the app itself running beside this page, or
  // kept back by the system; the page still runs, without agents.
  let agents: string | null = null;
  try {
    const endpoint = startAgentEndpoint({
      // On another page port the agent endpoint moves too, next to it.
      ...(port === PAGE_DEV_PORT ? {} : { port: port + 1 }),
      connect: (board, vault) => core.connectAgent(board, vault),
      boards: { list: (vault) => core.agentBoards(vault) },
      vault: core.agentVaultRunner,
      access: core.agentAccess,
      requestAccess: core.agentWiden,
    });
    agents = endpoint.url;
    // Revoke in Settings disconnects the agent here too.
    core.setAgentSessions(endpoint);
  } catch (error) {
    if (!portIsHeld(error)) throw error;
  }
  core.setAgentEndpoint(agents);
  // Ctrl+C saves and stops the core, so the next start reports no crash.
  stopOnSignals(async () => {
    stopLive();
    live.close();
    await source.close();
    tabs.close();
    await core.close();
  });
  printLine(
    `The app is at http://127.0.0.1:${port}/ and agents at ${
      agents ?? "nowhere (their port is taken)"
    }; data in ${join(data)}.`,
  );
}
