import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import * as esbuild from "esbuild";
import { denoPlugin } from "@deno/esbuild-plugin";
import {
  launchBrowser,
  type PlaywrightBrowser,
  type PlaywrightPage,
} from "../../../storybook/scripts/storybookPackages.ts";
import { TimeoutError } from "@notorious/validation/errors";
import { PAGE_BUILD_META } from "@notorious/protocol";
import { LIVE_CLIENT } from "../liveClient.ts";
import { LiveChannel } from "../liveChannel.ts";
import { HotPatches } from "../hotChannel.ts";
import { HOT_NOTE_KEY, MAX_NOTE_CHARACTERS } from "../hotEvents.ts";
import { hotPlugin } from "../hotPlugin.ts";
import { compilePatch, patchEntry } from "../hotPatch.ts";
import { BASELINES } from "../hotSource.ts";
import { printLine } from "../../terminal.ts";
import { assertFasterThan } from "#test-kit";

/**
 * The word `export`, spelled apart so source text kept in a template is not read as this file's own exports.
 */
const EXPORT = "export";

/**
 * Hot apply in a real browser (ADR-0641): a small React app built the way the page is built, with
 * the real runtime and the real React Refresh, and patches made by the real patch builder. The
 * page's Content Security Policy names the patch folder and nothing else, as the development
 * server's does. A swap must keep the component's state and the very same element; a patch that
 * throws as it runs, or whose component throws as it renders, must be refused and leave the page
 * working; and the whole swap must take far less than a second.
 */
const REPOSITORY = fromFileUrl(new URL("../../../", import.meta.url));

async function startBrowser(): Promise<PlaywrightBrowser | null> {
  try {
    return await launchBrowser(true);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return null;
  }
}

const browser = await startBrowser();

const COUNTER = (body: string, hooks = "const [count, setCount] = useState(0);") =>
  `import { useState } from "react";
import { label } from "./label.ts";
${EXPORT} function Counter() {
  ${hooks}
  ${body}
}
`;

const FIRST = COUNTER(
  `return <button id="b" onClick={() => setCount(count + 1)}>{label()} {count}</button>;`,
);

const MAIN = `import { Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Counter } from "./counter.tsx";


class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p id="failed">redrawn</p> : this.props.children; }
}
const host = document.getElementById("app");
if (host !== null) createRoot(host).render(<Boundary><Counter /></Boundary>);
`;

interface Demo {
  readonly root: string;
  readonly counter: string;
  readonly page: PlaywrightPage;
  readonly stop: () => Promise<void>;
  readonly patches: Map<number, string>;
  readonly channel: LiveChannel;
  readonly hot: HotPatches;
  readonly served: { build: string };
  /**
   * Opens another tab on the same page.
   */
  readonly openTab: () => Promise<PlaywrightPage>;
}

/**
 * The part of the development shim the live client needs, and a count of the page's loads.
 */
const SHIM = `const notoriousReport = (error) => console.error("dev page:", error);
const notoriousTab = Promise.resolve("tab");
sessionStorage.setItem("loads", String(Number(sessionStorage.getItem("loads") ?? 0) + 1));
const notoriousInfo = console.info.bind(console);
console.info = (...words) => {
  // React's own first line starts with a style mark; the page's own words do not.
  if (!String(words[0]).startsWith("%c")) sessionStorage.setItem("said", JSON.stringify([...JSON.parse(sessionStorage.getItem("said") ?? "[]"), words.join(" ")]));
  notoriousInfo(...words);
};
${LIVE_CLIENT}`;

/**
 * The base64 SHA-256 of `text`, as a policy names an inline script.
 */
async function hashOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

/**
 * Builds the demo app under a folder of the repository (so its packages resolve), serves it and a
 * patch folder, and opens a page on it.
 */
async function startDemo(): Promise<Demo> {
  // Every demo has the same file keys; the texts the last one recorded are not this one's.
  BASELINES.clear();
  const base = join(REPOSITORY, "tools", "devLive", "tests");
  const root = await Deno.makeTempDir({ dir: base, prefix: ".hotDemo-" });
  const folder = join(root, "packages", "demo", "src");
  await Deno.mkdir(folder, { recursive: true });
  const counter = join(folder, "counter.tsx");
  await Deno.writeTextFile(counter, FIRST);
  await Deno.writeTextFile(join(folder, "label.ts"), `export const label = () => "Count";\n`);
  const entry = join(folder, "main.tsx");
  await Deno.writeTextFile(entry, MAIN);
  const built = await esbuild.build({
    plugins: [hotPlugin(root, entry), denoPlugin({ configPath: join(REPOSITORY, "deno.json") })],
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
    jsx: "automatic",
    jsxImportSource: "react",
    logLevel: "silent",
  });
  const bundle = built.outputFiles[0]?.text ?? "";
  const patches = new Map<number, string>();
  // The build the server serves a page for; a reload message moves it, as a rebuild does.
  const served = { build: "b1" };
  const channel = new LiveChannel("b1");
  const hot = new HotPatches();
  const shimHash = await hashOf(SHIM);
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen() {} }, (request) => {
    const path = new URL(request.url).pathname;
    const origin = new URL(request.url).origin;
    if (path === "/") {
      const policy =
        `default-src 'none'; script-src 'sha256-${shimHash}' ${origin}/app.js ${origin}/dev/hot/; connect-src ${origin}`;
      return new Response(
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">` +
          `<meta name="${PAGE_BUILD_META}" content="${served.build}">` +
          `<body><div id="app"></div><script>${SHIM}</script>` +
          `<script type="module" src="/app.js"></script></body>`,
        { headers: { "content-type": "text/html" } },
      );
    }
    if (path === "/app.js") {
      return new Response(bundle, { headers: { "content-type": "text/javascript" } });
    }
    if (path === "/dev/events") return channel.connect();
    const id = /^\/dev\/hot\/(\d+)\.js$/.exec(path)?.[1];
    const code = id === undefined ? undefined : patches.get(Number(id)) ?? hot.get(Number(id));
    return code === undefined
      ? new Response("not found", { status: 404 })
      : new Response(code, { headers: { "content-type": "text/javascript" } });
  });
  const context = await browser?.newContext({ viewport: { width: 600, height: 400 } });
  const page = await context?.newPage();
  assert(page !== undefined);
  const address = `http://127.0.0.1:${server.addr.port}/`;
  await page.goto(address);
  await page.waitForFunction(`document.getElementById("b") !== null`);
  const openTab = async () => {
    const tab = await context?.newPage();
    assert(tab !== undefined);
    await tab.goto(address);
    await until(tab, `document.getElementById("b") !== null && window.notoriousDevLive === true`);
    return tab;
  };
  const stop = async () => {
    await context?.close();
    channel.close();
    await server.shutdown();
    await esbuild.stop();
    await Deno.remove(root, { recursive: true });
  };
  return { root, counter, page, stop, patches, channel, hot, served, openTab };
}

/**
 * Writes `text` as the file, builds its patch and serves it as patch `id`; answers the outcome of
 * the page applying it and the milliseconds from the save to the page showing it.
 */
async function applyEdit(demo: Demo, text: string, id: number) {
  await Deno.writeTextFile(demo.counter, text);
  const began = performance.now();
  const entry = await patchEntry(demo.root, demo.counter, id);
  assertEquals(entry.covers, true, entry.message);
  demo.patches.set(id, entry.code ?? "");
  const file = entry.file ?? "";
  const outcome = await demo.page.evaluate<{ state: string; reason?: string; damaged?: boolean }>(
    `window.notoriousHot.applyPatch(${JSON.stringify(file)}, "/dev/hot/${id}.js")`,
  );
  return {
    outcome: outcome,
    took: performance.now() - began,
  };
}

/**
 * Clicks the demo button the way a person does and lets React draw the answer.
 */
async function click(page: PlaywrightPage): Promise<void> {
  await page.evaluate<void>(
    `document.getElementById("b").click(); new Promise((done) => setTimeout(done, 30))`,
  );
}

const TEXT = `document.getElementById("b")?.textContent ?? ""`;

/**
 * Everything the page's console was told with `console.info` since the tab opened, one line each.
 */
const SAID = `JSON.parse(sessionStorage.getItem("said") ?? "[]").join("\\n")`;

/**
 * How many lines the page's console was told.
 */
const SAID_COUNT = `JSON.parse(sessionStorage.getItem("said") ?? "[]").length`;

/**
 * The reason kept across a reload; the live client clears it once it has said it.
 */
const KEPT_NOTE = `sessionStorage.getItem("${HOT_NOTE_KEY}")`;

Deno.test("hot apply: a swap keeps the state and the element, and takes far under a second", {
  ignore: browser === null,
}, async () => {
  const demo = await startDemo();
  try {
    const { page } = demo;
    await click(page);
    await click(page);
    assertEquals(await page.evaluate<unknown>(TEXT), "Count 2");
    await page.evaluate<unknown>(`window.kept = document.getElementById("b")`);
    await page.evaluate<unknown>(`window.swaps = []; for (const name of ["before", "after"]) {
        window.addEventListener("notorious-dev:style-swap-" + name, () => window.swaps.push(name));
      }`);
    const edit = COUNTER(
      `return <button id="b" onClick={() => setCount(count + 1)}>{label()} is {count}</button>;`,
    );
    const { outcome, took } = await applyEdit(demo, edit, 1);
    assertEquals(outcome.state, "applied", outcome.reason);
    assertEquals(await page.evaluate<unknown>(TEXT), "Count is 2");
    assertEquals(
      await page.evaluate<unknown>(`window.kept === document.getElementById("b")`),
      true,
    );
    // The swap is announced to nothing on the page: no event goes out around it.
    assertEquals(await page.evaluate<unknown>(`window.swaps`), []);
    // The new handler works on the kept state.
    await click(page);
    assertEquals(await page.evaluate<unknown>(TEXT), "Count is 3");
    assertFasterThan(took, 1_000, `edit to pixels took ${Math.round(took)} ms`);
    printLine(`hot apply: patch built and shown in ${Math.round(took)} ms`);
  } finally {
    await demo.stop();
  }
});

Deno.test("hot apply: a changed hook list resets the component's state, as React Refresh does", {
  ignore: browser === null,
}, async () => {
  const demo = await startDemo();
  try {
    await click(demo.page);
    const edit = COUNTER(
      `return <button id="b" onClick={() => setCount(count + 1)}>{label()} {count} {other}</button>;`,
      `const [count, setCount] = useState(0); const [other] = useState("x");`,
    );
    const { outcome } = await applyEdit(demo, edit, 2);
    assertEquals(outcome.state, "applied", outcome.reason);
    assertEquals(await demo.page.evaluate<unknown>(TEXT), "Count 0 x");
  } finally {
    await demo.stop();
  }
});

Deno.test("hot apply: fault injection, a module that throws as it runs leaves the page working", {
  ignore: browser === null,
}, async () => {
  const demo = await startDemo();
  try {
    const { page } = demo;
    await click(page);
    // A name that is not defined: a plain alias the allowlist lets through, which throws as it runs.
    const broken = `const boom = nameThatIsNotDefined;\n${FIRST}`;
    const { outcome } = await applyEdit(demo, broken, 3);
    assertEquals(outcome.state, "refused");
    assertStringIncludes(outcome.reason ?? "", "failed when it ran");
    assertStringIncludes(outcome.reason ?? "", "nameThatIsNotDefined");
    // The page is as it was and still answers a click.
    assertEquals(await page.evaluate<unknown>(TEXT), "Count 1");
    await click(page);
    assertEquals(await page.evaluate<unknown>(TEXT), "Count 2");
  } finally {
    await demo.stop();
  }
});

Deno.test(
  "hot apply: fault injection, a component that throws as it renders is refused and undone",
  { ignore: browser === null },
  async () => {
    const demo = await startDemo();
    try {
      const { page } = demo;
      await click(page);
      const crashing = COUNTER(`throw new Error("render boom");`);
      const { outcome } = await applyEdit(demo, crashing, 4);
      assertEquals(outcome.state, "refused");
      assertStringIncludes(outcome.reason ?? "", "render");
      // The app's own boundary caught the failure and a boundary stays failed, which an undo
      // cannot take back: the outcome says so, so the live client reloads at once (below). The
      // swap itself is undone, and the page is not blank.
      assertEquals(outcome.damaged, true);
      assertEquals(await page.evaluate<unknown>(`document.body.children.length > 0`), true);
    } finally {
      await demo.stop();
    }
  },
);

Deno.test(
  "hot apply: data exports may be re-made, a changed one, an unknown file and a missing import are refused",
  { ignore: browser === null },
  async () => {
    const demo = await startDemo();
    try {
      const { page } = demo;
      const withTable = `${FIRST}export const table = { a: 1 };\n`;
      // A new export is fine: nothing imported it.
      const added = await applyEdit(demo, withTable, 5);
      assertEquals(added.outcome.state, "applied", added.outcome.reason);
      // The same data in a fresh object is the same export.
      const same = await applyEdit(demo, withTable.replace("{label()}", "{label()} again"), 6);
      assertEquals(same.outcome.state, "applied", same.outcome.reason);
      // The server would not make this patch; the page refuses it on its own as well.
      const changedText = `${FIRST}export const table = { a: 2 };\n`;
      demo.patches.set(7, await compilePatch("packages/demo/src/counter.tsx", changedText));
      const changed = await page.evaluate<{ state: string; reason?: string; damaged?: boolean }>(
        `window.notoriousHot.applyPatch("packages/demo/src/counter.tsx", "/dev/hot/7.js")`,
      );
      assertEquals(changed.state, "refused");
      assertStringIncludes(changed.reason ?? "", "table");
      const unknown = await page.evaluate<{ state: string; reason?: string; damaged?: boolean }>(
        `window.notoriousHot.applyPatch("packages/demo/src/never.tsx", "/dev/hot/5.js")`,
      );
      assertEquals(unknown.state, "refused");
      const addsImport = `${
        COUNTER(`return <b id="b">{other()}</b>;`)
      }export const table = { a: 1 };\n`.replace(
        `import { label }`,
        `import { other } from "./other.ts";\nimport { label }`,
      );
      const missing = await applyEdit(demo, addsImport, 8);
      assertEquals(missing.outcome.state, "refused");
      assertStringIncludes(missing.outcome.reason ?? "", "other.ts");
      assertEquals(await page.evaluate(`document.getElementById("b") !== null`), true);
    } finally {
      await demo.stop();
    }
  },
);

/**
 * Waits until `condition`, a script, is true in the page.
 */
async function until(page: PlaywrightPage, condition: string): Promise<void> {
  // The page's policy forbids evaluating strings, which `waitForFunction` does; `evaluate` is not.
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate<boolean>(condition)) return;
    } catch (error) {
      // A reload is what some of these tests wait for; asking mid-navigation is expected.
      if (!(error instanceof Error) || !error.message.includes("Execution context was destroyed")) {
        throw error;
      }
    }
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new TimeoutError({ message: `the page never reached: ${condition}` });
}

/**
 * Saves `text` as the component and tells the page as the server does: the patch, then the
 * reload the build would cause.
 */
async function saveAndPush(demo: Demo, text: string, id: number): Promise<void> {
  await Deno.writeTextFile(demo.counter, text);
  const entry = await patchEntry(demo.root, demo.counter, id);
  demo.channel.publish(demo.hot.accept(entry));
}

const EDITED = COUNTER(
  `return <button id="b" onClick={() => setCount(count + 1)}>{label()} now {count}</button>;`,
);

Deno.test(
  "live client: a patch is swapped in, state kept, and the covered reload does not reload",
  { ignore: browser === null },
  async () => {
    const demo = await startDemo();
    try {
      const { page } = demo;
      await click(page);
      await page.evaluate<unknown>(`window.kept = document.getElementById("b")`);
      await until(page, `window.notoriousDevLive === true`);
      await saveAndPush(demo, EDITED, 11);
      await until(page, `document.getElementById("b").textContent === "Count now 1"`);
      demo.served.build = "b2";
      demo.channel.publish({ kind: "reload", build: "b2", covered: true });
      await page.evaluate<void>(`new Promise((done) => setTimeout(done, 300))`);
      assertEquals(await page.evaluate<string>(`sessionStorage.getItem("loads")`), "1");
      assertEquals(
        await page.evaluate<boolean>(`window.kept === document.getElementById("b")`),
        true,
      );
    } finally {
      await demo.stop();
    }
  },
);

Deno.test(
  "live client: a refused patch reloads on the build, and says its reason in the console",
  { ignore: browser === null },
  async () => {
    const demo = await startDemo();
    try {
      const { page } = demo;
      await until(page, `window.notoriousDevLive === true`);
      const broken = `const boom = nameThatIsNotDefined;\n${EDITED}`;
      await saveAndPush(demo, broken, 12);
      demo.served.build = "b2";
      demo.channel.publish({ kind: "reload", build: "b2", covered: true });
      await until(page, `sessionStorage.getItem("loads") === "2"`);
      const note = await page.evaluate<string>(SAID);
      assertStringIncludes(note, "could not be applied in place");
      assertStringIncludes(note, "nameThatIsNotDefined");
    } finally {
      await demo.stop();
    }
  },
);

Deno.test("live client: a change that cannot be patched says so in plain words and reloads", {
  ignore: browser === null,
}, async () => {
  const demo = await startDemo();
  try {
    const { page } = demo;
    await until(page, `window.notoriousDevLive === true`);
    await saveAndPush(demo, `const Ctx = createContext(null);\n${EDITED}`, 13);
    demo.served.build = "b2";
    demo.channel.publish({ kind: "reload", build: "b2" });
    await until(page, `sessionStorage.getItem("loads") === "2"`);
    const note = await page.evaluate<string>(SAID);
    assertStringIncludes(note, "React context");
    // A plain reload with no hot message before it leaves no note.
    // The reason was said once and cleared, so the next reload says nothing more.
    assertEquals(await page.evaluate<number>(SAID_COUNT), 1);
    assertEquals(await page.evaluate<string | null>(KEPT_NOTE), null);
    demo.served.build = "b3";
    demo.channel.publish({ kind: "reload", build: "b3" });
    await until(page, `sessionStorage.getItem("loads") === "3"`);
    assertEquals(await page.evaluate<number>(SAID_COUNT), 1);
    assertEquals(await page.evaluate<string | null>(KEPT_NOTE), null);
  } finally {
    await demo.stop();
  }
});

Deno.test(
  "live client: a component renamed is refused and the page keeps working until the reload",
  {
    ignore: browser === null,
  },
  async () => {
    const demo = await startDemo();
    try {
      const { page } = demo;
      await click(page);
      const renamed = FIRST.replace("function Counter", "function Tally");
      const { outcome } = await applyEdit(demo, renamed, 31);
      assertEquals(outcome.state, "refused");
      assertStringIncludes(outcome.reason ?? "", "Counter was removed");
      assertEquals(await page.evaluate<unknown>(TEXT), "Count 1");
      await click(page);
      assertEquals(await page.evaluate<unknown>(TEXT), "Count 2");
    } finally {
      await demo.stop();
    }
  },
);

Deno.test("live client: two saves while the first is being swapped in are both applied, in order", {
  ignore: browser === null,
}, async () => {
  const demo = await startDemo();
  try {
    const { page } = demo;
    await click(page);
    await until(page, `window.notoriousDevLive === true`);
    const second = COUNTER(
      `return <button id="b" onClick={() => setCount(count + 1)}>{label()} twice {count}</button>;`,
    );
    // The second patch arrives before the first has finished.
    await Deno.writeTextFile(demo.counter, EDITED);
    const firstEntry = await patchEntry(demo.root, demo.counter, 41);
    await Deno.writeTextFile(demo.counter, second);
    const secondEntry = await patchEntry(demo.root, demo.counter, 42);
    demo.channel.publish(demo.hot.accept(firstEntry));
    demo.channel.publish(demo.hot.accept(secondEntry));
    await until(page, `document.getElementById("b").textContent === "Count twice 1"`);
    // The build that follows holds both, so the page does not reload.
    demo.served.build = "b2";
    demo.channel.publish({ kind: "reload", build: "b2", covered: demo.hot.takeCovered() });
    await page.evaluate<void>(`new Promise((done) => setTimeout(done, 300))`);
    assertEquals(await page.evaluate<string>(`sessionStorage.getItem("loads")`), "1");
  } finally {
    await demo.stop();
  }
});

Deno.test("live client: a component the page's first script never held reloads with the reason", {
  ignore: browser === null,
}, async () => {
  const demo = await startDemo();
  try {
    const { page } = demo;
    await until(page, `window.notoriousDevLive === true`);
    // A component of the second script (or any file the first script does not run) has no
    // registration in the page, so a patch of it cannot be swapped in.
    const folder = join(demo.root, "packages", "demo", "src");
    const lone = join(folder, "lone.tsx");
    await Deno.writeTextFile(lone, `${EXPORT} function Lone() { return <i />; }\n`);
    const entry = await patchEntry(demo.root, lone, 51);
    assertEquals(entry.covers, true, entry.message);
    demo.channel.publish(demo.hot.accept(entry));
    demo.served.build = "b2";
    demo.channel.publish({ kind: "reload", build: "b2", covered: demo.hot.takeCovered() });
    await until(page, `sessionStorage.getItem("loads") === "2"`);
    const note = await page.evaluate<string>(SAID);
    assertStringIncludes(note, "does not know this file");
  } finally {
    await demo.stop();
  }
});

Deno.test(
  "live client: with two tabs open, the one that refuses reloads and the other keeps its page",
  {
    ignore: browser === null,
  },
  async () => {
    const demo = await startDemo();
    // Two tabs get the same patch; the second one is made to refuse it, as a tab in a bad state would.
    try {
      const first = demo.page;
      const second = await demo.openTab();
      await until(first, `window.notoriousDevLive === true`);
      await click(first);
      await click(second);
      await first.evaluate<unknown>(`window.kept = document.getElementById("b")`);
      await second.evaluate<unknown>(
        `window.notoriousHot.applyPatch = () => Promise.resolve({ state: "refused", reason: "tab two says no" })`,
      );
      await saveAndPush(demo, EDITED, 61);
      await until(first, `document.getElementById("b").textContent === "Count now 1"`);
      demo.served.build = "b2";
      demo.channel.publish({ kind: "reload", build: "b2", covered: demo.hot.takeCovered() });
      await until(second, `sessionStorage.getItem("loads") === "2"`);
      assertStringIncludes(
        await second.evaluate<string>(SAID),
        "tab two says no",
      );
      await first.evaluate<void>(`new Promise((done) => setTimeout(done, 300))`);
      assertEquals(await first.evaluate<string>(`sessionStorage.getItem("loads")`), "1");
      assertEquals(
        await first.evaluate<boolean>(`window.kept === document.getElementById("b")`),
        true,
      );
    } finally {
      await demo.stop();
    }
  },
);

Deno.test("live client: a refusal ends with its build, so the next patch applies again", {
  ignore: browser === null,
}, async () => {
  const demo = await startDemo();
  try {
    const { page } = demo;
    await until(page, `window.notoriousDevLive === true`);
    // A change the server could not patch, and a rebuild that is the build the tab already runs.
    demo.channel.publish(demo.hot.accept({ version: 1, id: 71, covers: false, message: "no" }));
    demo.channel.publish({ kind: "reload", build: "b1" });
    await page.evaluate<void>(`new Promise((done) => setTimeout(done, 100))`);
    await saveAndPush(demo, EDITED, 72);
    await until(page, `document.getElementById("b").textContent === "Count now 0"`);
    assertEquals(await page.evaluate<string>(`sessionStorage.getItem("loads")`), "1");
  } finally {
    await demo.stop();
  }
});

Deno.test(
  "live client: a component that fails as it renders reloads the page at once, with the reason",
  {
    ignore: browser === null,
  },
  async () => {
    const demo = await startDemo();
    try {
      const { page } = demo;
      await click(page);
      await until(page, `window.notoriousDevLive === true`);
      // The old UI and state cannot come back in place (the boundary stays failed), so the page
      // reloads and shows the last build's page again, with the reason said in its console.
      await saveAndPush(demo, COUNTER(`throw new Error("render boom");`), 81);
      await until(page, `sessionStorage.getItem("loads") === "2"`);
      await until(page, `document.getElementById("b") !== null`);
      const note = await page.evaluate<string>(SAID);
      assertStringIncludes(note, "failed as it rendered");
    } finally {
      await demo.stop();
    }
  },
);

/**
 * Every element under the body that the demo did not draw and the test page did not hold.
 */
const STRANGERS = `[...document.body.querySelectorAll("*")]
  .filter((element) => element.id !== "app" && element.id !== "b" && element.tagName !== "SCRIPT")
  .map((element) => element.tagName)`;

/**
 * How many elements carry an attribute naming where in the source they were written.
 */
const PLACED = `[...document.querySelectorAll("*")]
  .filter((element) => element.getAttributeNames().some((name) => /src$|source/.test(name) && name !== "src"))
  .length`;

/**
 * Saves a change to the part the page shows and waits for the page to show it.
 */
async function saveAPart(demo: Demo): Promise<void> {
  await until(demo.page, `window.notoriousDevLive === true`);
  await saveAndPush(demo, EDITED, 91);
  await until(demo.page, `document.getElementById("b").textContent === "Count now 0"`);
}

Deno.test(
  "live client: a patch that is swapped in adds no element to the page",
  { ignore: browser === null },
  async () => {
    const demo = await startDemo();
    try {
      await saveAPart(demo);
      assertEquals(await demo.page.evaluate<string[]>(STRANGERS), []);
    } finally {
      await demo.stop();
    }
  },
);

Deno.test(
  "live client: a patch and the build that covers it reload nothing, mark no element and say nothing",
  { ignore: browser === null },
  async () => {
    const demo = await startDemo();
    try {
      await saveAPart(demo);
      demo.served.build = "b2";
      demo.channel.publish({ kind: "reload", build: "b2", covered: demo.hot.takeCovered() });
      await demo.page.evaluate<void>(`new Promise((done) => setTimeout(done, 300))`);
      assertEquals(await demo.page.evaluate<string>(`sessionStorage.getItem("loads")`), "1");
      assertEquals(await demo.page.evaluate<string[]>(STRANGERS), []);
      assertEquals(await demo.page.evaluate<number>(PLACED), 0);
      assertEquals(await demo.page.evaluate<number>(SAID_COUNT), 0);
    } finally {
      await demo.stop();
    }
  },
);

Deno.test(
  "live client: a hostile reason for a reload is cut, said once in the console and never put on the page",
  { ignore: browser === null },
  async () => {
    const demo = await startDemo();
    try {
      const { page } = demo;
      await until(page, `window.notoriousDevLive === true`);
      // A hostile reason: longer than the console is given, and shaped like a script.
      const reason = `<script>alert(1)</script>${"x".repeat(3_000)}`;
      demo.channel.publish(demo.hot.accept({ version: 1, id: 92, covers: false, message: reason }));
      demo.served.build = "b2";
      demo.channel.publish({ kind: "reload", build: "b2" });
      await until(page, `sessionStorage.getItem("loads") === "2"`);
      await until(page, `document.getElementById("b") !== null`);
      const said = await page.evaluate<string>(SAID);
      assertStringIncludes(said, "could not be applied in place");
      assertEquals(said.length, MAX_NOTE_CHARACTERS);
      assertEquals(await page.evaluate<number>(SAID_COUNT), 1);
      assertEquals(await page.evaluate<string | null>(KEPT_NOTE), null);
      assertEquals(
        await page.evaluate<number>(`document.querySelectorAll("body script").length`),
        2,
      );
      // A second reload has nothing more to say.
      demo.served.build = "b3";
      demo.channel.publish({ kind: "reload", build: "b3" });
      await until(page, `sessionStorage.getItem("loads") === "3"`);
      assertEquals(await page.evaluate<number>(SAID_COUNT), 1);
    } finally {
      await demo.stop();
    }
  },
);
